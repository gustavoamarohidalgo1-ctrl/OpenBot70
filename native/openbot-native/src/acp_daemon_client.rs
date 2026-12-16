use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::ffi::CStr;
use std::ffi::c_char;

fn ad_value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn ad_op_observe_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let held_present = flag("heldPresent");
    let reset_held = flag("isTurnStarted") && flag("turnIdValid") && held_present;
    let item_activity = held_present && flag("isItemActivity");
    let emit_retry_recovered = item_activity && flag("heldRetrying");
    let mark_plan = item_activity && flag("itemIsPlan");
    let mark_reasoned = item_activity && flag("itemIsReasoning");
    let tool_name = if item_activity {
        record
            .get("itemToolName")
            .and_then(Value::as_str)
            .map(|text| text.to_string())
    } else {
        None
    };
    let clear_turn_id = flag("isTurnCompleted") && held_present;
    let failed_cleanup = flag("isTurnCompleted") && flag("turnFailed");
    let compacted = flag("isThreadCompacted");
    let ignore = !reset_held && !item_activity && !clear_turn_id && !failed_cleanup && !compacted;
    let turn_id = if reset_held {
        record
            .get("turnId")
            .and_then(Value::as_str)
            .map(|text| text.to_string())
    } else {
        None
    };
    let mut out = Map::new();
    out.insert("ignore".to_string(), Value::Bool(ignore));
    out.insert("resetHeld".to_string(), Value::Bool(reset_held));
    out.insert(
        "turnId".to_string(),
        turn_id.map(Value::String).unwrap_or(Value::Null),
    );
    out.insert("itemActivity".to_string(), Value::Bool(item_activity));
    out.insert(
        "emitRetryRecovered".to_string(),
        Value::Bool(emit_retry_recovered),
    );
    out.insert("markReceived".to_string(), Value::Bool(item_activity));
    out.insert("markPlan".to_string(), Value::Bool(mark_plan));
    out.insert("markReasoned".to_string(), Value::Bool(mark_reasoned));
    out.insert(
        "toolName".to_string(),
        tool_name.map(Value::String).unwrap_or(Value::Null),
    );
    out.insert("clearTurnId".to_string(), Value::Bool(clear_turn_id));
    out.insert("failedCleanup".to_string(), Value::Bool(failed_cleanup));
    out.insert("compacted".to_string(), Value::Bool(compacted));
    ad_value_result(Value::Object(out))
}

fn ad_op_daemon_line_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let event_type = record.get("eventType").and_then(Value::as_str);
    let code = if !flag("parseOk") {
        "parseError"
    } else if !flag("isRecord") {
        "ignore"
    } else if let Some(event_name) = event_type {
        match event_name {
            "started" if flag("paramsIsRecord") && flag("pidIsNumber") => "started",
            "output" => "output",
            "callback" if flag("callbackShapeOk") => "callback",
            "stdout" if flag("stdoutShapeOk") => "stdout",
            "diagnostic" if flag("diagnosticShapeOk") => "diagnostic",
            "lineTooLong" => "lineTooLong",
            "spawnError" if flag("spawnErrorShapeOk") => "spawnError",
            "exit" if flag("paramsIsRecord") => "exit",
            _ => "other",
        }
    } else {
        "other"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    ad_value_result(Value::Object(out))
}

fn ad_op_history_item_action(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let text = |key: &str| record.get(key).and_then(Value::as_str).unwrap_or("");
    let leading = flag("leadingTagged")
        && text("redactedType") == "agentMessage"
        && text("redactedPhase") == "final_answer"
        && flag("textPresent");
    let action = if leading && flag("splitFound") {
        match (flag("splitThoughtPresent"), flag("splitAnswerPresent")) {
            (true, true) => "pushThoughtAnswer",
            (true, false) => "pushThought",
            (false, true) => "pushAnswer",
            (false, false) => "skipItem",
        }
    } else {
        "pushRedacted"
    };
    let mut out = Map::new();
    out.insert("action".to_string(), Value::String(action.to_string()));
    ad_value_result(Value::Object(out))
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum ReplyKind {
    Delta,
    Completed,
}

#[derive(Deserialize)]
struct ReplyEvent {
    reply: String,
    failure: Option<String>,
}

#[derive(Deserialize)]
struct Replies {
    kind: ReplyKind,
    text: String,
    events: Vec<ReplyEvent>,
    retries: u64,
    retrying: bool,
}

fn fold_replies(request: Value) -> Result<Value, String> {
    let Replies {
        kind,
        mut text,
        events,
        mut retries,
        mut retrying,
    } = serde_json::from_value(request).map_err(|_| "invalidRequest")?;
    let completed = kind == ReplyKind::Completed;
    let original_len = text.len();
    let mut actions = Vec::new();
    let mut recovered = false;
    for (index, event) in events.into_iter().enumerate() {
        let start = if completed {
            let Some(start) = text.find(&event.reply) else {
                continue;
            };
            start
        } else if text == event.reply {
            0
        } else {
            continue;
        };
        let end = start + event.reply.len();
        if event.failure.is_none() {
            retries = retries.checked_add(1).ok_or("invalidRequest")?;
            if completed {
                text.replace_range(start..end, "");
                recovered = true;
            } else {
                retrying = true;
            }
            actions.push(json!({"action":"retry","index":index,"attempt":retries}));
        } else if end == text.len() {
            if completed {
                text.truncate(start);
            }
            actions.push(json!({"action":"failure","index":index}));
        } else {
            actions.push(json!({"action":"inline","index":index}));
        }
        if !completed {
            break;
        }
    }
    if !completed && actions.is_empty() && retrying {
        recovered = true;
        retrying = false;
    }
    Ok(json!({
        "actions":actions,
        "recovered":recovered,
        "retrying":retrying,
        "text":(text.len() != original_len).then_some(text)
    }))
}

fn ad_flag(record: &Map<String, Value>, key: &str) -> bool {
    record.get(key) == Some(&Value::Bool(true))
}

fn ad_resolve_posix_path(cwd: &str, path: &str) -> String {
    let joined = if path.starts_with('/') {
        path.to_string()
    } else if cwd.ends_with('/') {
        format!("{cwd}{path}")
    } else {
        format!("{cwd}/{path}")
    };
    let absolute = joined.starts_with('/');
    let mut parts: Vec<&str> = Vec::new();
    for segment in joined.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    let joined_parts = parts.join("/");
    if absolute {
        format!("/{joined_parts}")
    } else {
        joined_parts
    }
}

fn ad_op_approval_request(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let cancelled = || Ok(json!({"cancelled": true}));
    let Some(params) = record.get("params").and_then(Value::as_object) else {
        return cancelled();
    };
    let held_present = ad_flag(&record, "heldPresent");
    let held_id = record.get("heldId").and_then(Value::as_str);
    let held_turn_id = record.get("heldTurnId").and_then(Value::as_str);
    let held_interrupted = ad_flag(&record, "heldInterrupted");
    let cwd = record.get("cwd").and_then(Value::as_str);
    let confine = ad_flag(&record, "confine");
    let session_id = params.get("sessionId").and_then(Value::as_str);
    let tool = params.get("toolCall").and_then(Value::as_object);
    let tool_call_id = tool
        .and_then(|call| call.get("toolCallId"))
        .and_then(Value::as_str);
    if !held_present || held_interrupted {
        return cancelled();
    }
    let (Some(held_id), Some(held_turn_id), Some(session_id), Some(tool), Some(tool_call_id)) =
        (held_id, held_turn_id, session_id, tool, tool_call_id)
    else {
        return cancelled();
    };
    if held_id.is_empty() || held_turn_id.is_empty() || tool_call_id.is_empty() {
        return cancelled();
    }
    let options = params
        .get("options")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut kinds: Vec<String> = Vec::new();
    let mut ids: Vec<String> = Vec::new();
    for option in options {
        let Some(option) = option.as_object() else {
            return cancelled();
        };
        let (Some(id), Some(kind)) = (
            option.get("optionId").and_then(Value::as_str),
            option.get("kind").and_then(Value::as_str),
        ) else {
            return cancelled();
        };
        if id.is_empty() || kind.is_empty() || ids.iter().any(|existing| existing == id) {
            return cancelled();
        }
        ids.push(id.to_string());
        kinds.push(kind.to_string());
    }
    if ids.is_empty() {
        return cancelled();
    }
    let tool_kind = tool.get("kind").and_then(Value::as_str);
    let kind = match tool_kind {
        Some("execute") => "commandExecution",
        Some("edit" | "delete" | "move") => "fileChange",
        _ => "permissions",
    };
    let file_paths: Vec<String> = if kind == "fileChange" {
        let mut raw_paths: Vec<String> = Vec::new();
        if let Some(locations) = tool.get("locations").and_then(Value::as_array) {
            for location in locations {
                if let Some(path) = location.get("path").and_then(Value::as_str) {
                    raw_paths.push(path.to_string());
                }
            }
        }
        if let Some(content) = tool.get("content").and_then(Value::as_array) {
            for entry in content {
                if entry.get("type").and_then(Value::as_str) == Some("diff")
                    && let Some(path) = entry.get("path").and_then(Value::as_str)
                {
                    raw_paths.push(path.to_string());
                }
            }
        }
        let mut resolved: Vec<String> = Vec::new();
        for path in raw_paths {
            let value = match cwd {
                Some(cwd) => ad_resolve_posix_path(cwd, &path),
                None => path,
            };
            if !resolved.contains(&value) {
                resolved.push(value);
            }
        }
        resolved
    } else {
        Vec::new()
    };
    let raw_input = tool.get("rawInput");
    let command = if kind != "commandExecution"
        || raw_input.is_none()
        || matches!(raw_input, Some(Value::Null))
    {
        None
    } else {
        match raw_input {
            Some(Value::String(text)) => Some(text.clone()),
            Some(value) => serde_json::to_string(value).ok(),
            None => None,
        }
    };
    let mut approval = Map::new();
    approval.insert("threadId".to_string(), Value::String(held_id.to_string()));
    approval.insert(
        "turnId".to_string(),
        Value::String(held_turn_id.to_string()),
    );
    approval.insert(
        "command".to_string(),
        command.map_or(Value::Null, Value::String),
    );
    approval.insert(
        "reason".to_string(),
        tool.get("title")
            .and_then(Value::as_str)
            .map_or(Value::Null, |text| Value::String(text.to_string())),
    );
    let permissions = if kind == "permissions" {
        let mut permissions = Map::new();
        permissions.insert(
            tool_kind.unwrap_or("file-system").to_string(),
            Value::Bool(true),
        );
        Value::Object(permissions)
    } else {
        Value::Null
    };
    approval.insert("permissions".to_string(), permissions);
    approval.insert(
        "grantRoot".to_string(),
        if file_paths.len() == 1 {
            Value::String(file_paths[0].clone())
        } else {
            Value::Null
        },
    );
    if !file_paths.is_empty() {
        approval.insert(
            "filePaths".to_string(),
            Value::Array(file_paths.iter().cloned().map(Value::String).collect()),
        );
    }
    if confine && tool_kind != Some("move") {
        approval.insert(
            "confinedWritePaths".to_string(),
            Value::Array(file_paths.iter().cloned().map(Value::String).collect()),
        );
    }
    let method = format!("item/{kind}/requestApproval");
    let pair = json!([held_id, held_turn_id]);
    let key = format!(
        "approval:{}:{}",
        serde_json::to_string(&pair).map_err(|_| "invalidRequest")?,
        tool_call_id
    );
    Ok(json!({
        "cancelled": false,
        "heldId": held_id,
        "sessionId": session_id,
        "turnId": held_turn_id,
        "method": method,
        "request": Value::Object(approval),
        "kinds": kinds,
        "ids": ids,
        "key": key
    }))
}

fn ad_op_approval_option_id(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let kinds: Vec<String> = record
        .get("kinds")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let ids: Vec<String> = record
        .get("ids")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let accepted = record
        .get("result")
        .and_then(Value::as_object)
        .is_some_and(|result| {
            matches!(
                result.get("decision").and_then(Value::as_str),
                Some("accept" | "approved")
            ) || result
                .get("permissions")
                .and_then(Value::as_object)
                .is_some_and(|permissions| !permissions.is_empty())
        });
    let wanted: &[&str] = if accepted {
        &["allow_once", "allow_always"]
    } else {
        &["reject_once", "reject_always"]
    };
    let mut option_id: Option<String> = None;
    for kind in wanted {
        if let Some(position) = kinds.iter().position(|candidate| candidate == kind) {
            option_id = ids.get(position).cloned();
            break;
        }
    }
    Ok(json!({"optionId": option_id}))
}

fn ad_op_auth_method(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut advertised: Vec<String> = Vec::new();
    if let Some(methods) = record.get("authMethods").and_then(Value::as_array) {
        for method in methods {
            if let Some(id) = method
                .as_object()
                .and_then(|method| method.get("id"))
                .and_then(Value::as_str)
            {
                advertised.push(id.to_string());
            }
        }
    }
    let preferred = if ad_flag(&record, "xaiKeyEmpty") || ad_flag(&record, "signInExists") {
        "cached_token"
    } else {
        "xai.api_key"
    };
    let method = if advertised.iter().any(|id| id == preferred) {
        Some(preferred.to_string())
    } else if advertised.iter().any(|id| id == "cached_token") {
        Some("cached_token".to_string())
    } else {
        None
    };
    Ok(json!({"method": method}))
}

fn ad_op_elicitation_questions(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let fields = record
        .get("fields")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let required: HashSet<String> = record
        .get("requestedSchema")
        .and_then(Value::as_object)
        .and_then(|schema| schema.get("required"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let mut choices: HashSet<String> = HashSet::new();
    for field in &fields {
        if let Some(options) = field.get("options").and_then(Value::as_array)
            && !options.is_empty()
            && let Some(id) = field.get("id").and_then(Value::as_str)
        {
            choices.insert(id.to_string());
        }
    }
    let mut questions: Vec<Value> = Vec::new();
    for field in fields {
        let id = field.get("id").and_then(Value::as_str).unwrap_or("");
        let generated = id.ends_with("_custom")
            && id
                .get(..id.len() - 7)
                .is_some_and(|base| choices.contains(base));
        if required.contains(id) || !generated {
            questions.push(field);
        }
    }
    if questions.is_empty() {
        let message = record
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("ACP needs confirmation.");
        questions.push(json!({
            "id": "response",
            "header": "ACP",
            "question": message,
            "isSecret": false,
            "options": null
        }));
    }
    Ok(json!({"questions": questions}))
}

fn ad_value_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|value| value != 0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

struct AdTurn {
    id: String,
    status: Option<Value>,
    started_at: Option<Value>,
    items: Vec<Value>,
    seen: Vec<Value>,
}

fn ad_op_thread_read_result(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let thread_id = record
        .get("threadId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let fragments = record
        .get("fragments")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut turns: Vec<AdTurn> = Vec::new();
    for fragment in fragments {
        let Some(fragment) = fragment.as_object() else {
            continue;
        };
        let turn_id = fragment
            .get("turnId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let index = if let Some(index) = turns.iter().position(|turn| turn.id == turn_id) {
            index
        } else {
            turns.push(AdTurn {
                id: turn_id,
                status: None,
                started_at: None,
                items: Vec::new(),
                seen: Vec::new(),
            });
            turns.len() - 1
        };
        let turn = &mut turns[index];
        if let Some(status) = fragment.get("status") {
            turn.status = Some(status.clone());
        }
        if let Some(started) = fragment.get("startedAt").filter(|value| value.is_number()) {
            turn.started_at = Some(started.clone());
        }
        if let Some(items) = fragment.get("items").and_then(Value::as_array) {
            for item in items {
                if let Some(id) = item
                    .as_object()
                    .and_then(|item| item.get("id"))
                    .filter(|id| ad_value_truthy(id))
                {
                    if turn.seen.iter().any(|seen| seen == id) {
                        continue;
                    }
                    turn.seen.push(id.clone());
                }
                turn.items.push(item.clone());
            }
        }
    }
    let mut result_turns: Vec<Value> = Vec::new();
    for turn in turns.into_iter().rev() {
        let mut item = Map::new();
        item.insert("id".to_string(), Value::String(turn.id));
        item.insert("items".to_string(), Value::Array(turn.items));
        if let Some(status) = turn.status {
            item.insert("status".to_string(), status);
        }
        if let Some(started) = turn.started_at {
            item.insert("startedAt".to_string(), started);
        }
        result_turns.push(Value::Object(item));
    }
    Ok(json!({"thread": {"id": thread_id, "turns": result_turns}}))
}

fn ad_op_steer_ext_request(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let steer_method = record
        .get("steerMethod")
        .and_then(Value::as_str)
        .unwrap_or("");
    let thread_id = record.get("threadId").and_then(Value::as_str).unwrap_or("");
    let params = record.get("params").and_then(Value::as_object);
    let input = params
        .and_then(|params| params.get("input"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut texts: Vec<&str> = Vec::new();
    for entry in &input {
        if let Some(entry) = entry.as_object()
            && entry.get("type").and_then(Value::as_str) == Some("text")
            && let Some(text) = entry.get("text").and_then(Value::as_str)
        {
            texts.push(text);
        }
    }
    let text = texts.join("\n\n");
    let images: Vec<Value> = input
        .into_iter()
        .filter(|entry| {
            entry
                .as_object()
                .and_then(|entry| entry.get("type"))
                .and_then(Value::as_str)
                == Some("image")
        })
        .collect();
    let message_id = params
        .and_then(|params| params.get("clientUserMessageId"))
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty());
    let mut inner = Map::new();
    inner.insert(
        "sessionId".to_string(),
        Value::String(thread_id.to_string()),
    );
    inner.insert("text".to_string(), Value::String(text.clone()));
    if let Some(message_id) = message_id {
        inner.insert(
            "interjectionId".to_string(),
            Value::String(message_id.to_string()),
        );
    }
    let mut content: Vec<Value> = vec![json!({"type": "text", "text": text})];
    content.extend(images);
    inner.insert("content".to_string(), Value::Array(content));
    let mut payload = Map::new();
    payload.insert(
        "method".to_string(),
        Value::String(steer_method.to_string()),
    );
    payload.insert("params".to_string(), Value::Object(inner));
    Ok(json!({"payload": Value::Object(payload)}))
}

fn ad_op_lost_turn_failure(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let message = record.get("message").and_then(Value::as_str).unwrap_or("");
    let detail = record
        .get("data")
        .and_then(Value::as_object)
        .and_then(|data| data.get("details"))
        .and_then(Value::as_str);
    let has_code = record.get("code").is_some_and(|value| !value.is_null());
    let failure = if has_code {
        match detail {
            Some(detail) if !message.contains(detail) => {
                format!("RequestError: {message}: {detail}")
            }
            _ => format!("RequestError: {message}"),
        }
    } else {
        message.to_string()
    };
    Ok(json!({"message": failure}))
}

fn ad_code_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(flag)) => flag.to_string(),
        _ => "unknown".to_string(),
    }
}

fn ad_op_exit_plan(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let code = ad_code_text(record.get("code"));
    let signal = record
        .get("signal")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty());
    let (ending, suffix) = match signal {
        Some(signal) => (format!("signal {signal}"), format!("signal {signal}")),
        None => (format!("exit code {code}"), format!("code {code}")),
    };
    let detail = ["crash", "cause", "last"]
        .iter()
        .find_map(|key| record.get(*key).and_then(Value::as_str))
        .map_or(Value::Null, |text| Value::String(text.to_string()));
    Ok(json!({
        "ending": ending,
        "detail": detail,
        "message": format!("ACP process exited with {suffix}."),
        "daemonMessage": format!("ACP daemon exited with {suffix}.")
    }))
}

fn ad_op_recovery_plan(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let active = ad_flag(&record, "active") && !ad_flag(&record, "interrupted");
    Ok(json!({
        "stale": active && ad_flag(&record, "stale") && !ad_flag(&record, "staleRecovered")
            && ad_flag(&record, "close") && ad_flag(&record, "resume")
            && !ad_flag(&record, "loadInstead") && ad_flag(&record, "hasCode"),
        "lost": active && ad_flag(&record, "lost") && !ad_flag(&record, "lostRecovered"),
        "dead": active && ad_flag(&record, "sessionProcess") && !ad_flag(&record, "deadRecovered")
            && ad_flag(&record, "processClosed")
    }))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "foldReplies" => fold_replies(request),
        "daemonLineDecision" => ad_op_daemon_line_decision(&request),
        "historyItemAction" => ad_op_history_item_action(&request),
        "observeDecision" => ad_op_observe_decision(&request),
        "approvalRequest" => ad_op_approval_request(&request),
        "approvalOptionId" => ad_op_approval_option_id(&request),
        "authMethod" => ad_op_auth_method(&request),
        "elicitationQuestions" => ad_op_elicitation_questions(&request),
        "threadReadResult" => ad_op_thread_read_result(&request),
        "steerExtRequest" => ad_op_steer_ext_request(&request),
        "lostTurnFailure" => ad_op_lost_turn_failure(&request),
        "exitPlan" => ad_op_exit_plan(&request),
        "recoveryPlan" => ad_op_recovery_plan(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_acp_daemon_client_v1(
    request: *const c_char,
) -> *mut c_char {
    if request.is_null() {
        return std::ptr::null_mut();
    }
    let caught = std::panic::catch_unwind(|| -> Result<String, String> {
        let text = unsafe { CStr::from_ptr(request) }
            .to_str()
            .map_err(|_| "invalidRequest".to_string())?;
        let value: Value = serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?;
        match run(value) {
            Ok(result) => Ok(serde_json::json!({ "ok": true, "result": result }).to_string()),
            Err(code) => Ok(serde_json::json!({ "ok": false, "code": code }).to_string()),
        }
    });
    let answer = match caught {
        Ok(Ok(text)) => text,
        Ok(Err(code)) => serde_json::json!({ "ok": false, "code": code }).to_string(),
        Err(_) => serde_json::json!({ "ok": false, "code": "internal" }).to_string(),
    };
    std::ffi::CString::new(answer)
        .map(std::ffi::CString::into_raw)
        .unwrap_or_else(|_| std::ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::run;
    use serde_json::json;

    #[test]
    fn rejects_unknown_op_with_utf8() {
        assert!(run(json!({ "op": "__desconocido_ñ__" })).is_err());
    }
}
