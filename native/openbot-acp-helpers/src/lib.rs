mod client;
mod replay;

use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};


fn field_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}


fn field_bool(value: &Value, key: &str) -> Option<bool> {
    value.get(key).and_then(Value::as_bool)
}


fn field_number(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64)
}


fn field_opt_str<'a>(value: &'a Value, key: &str) -> Option<Option<&'a str>> {
    match value.get(key) {
        Some(Value::Null) => Some(None),
        Some(other) => other.as_str().map(Some),
        None => None,
    }
}


fn field_str_array(value: &Value, key: &str) -> Option<Vec<String>> {
    let items = value.get(key)?.as_array()?;
    let mut result = Vec::with_capacity(items.len());
    for item in items {
        result.push(item.as_str()?.to_string());
    }
    Some(result)
}


fn tool_call_key(session_id: &str, tool_call_id: &str) -> String {
    Value::Array(vec![
        Value::String(session_id.to_string()),
        Value::String(tool_call_id.to_string()),
    ])
    .to_string()
}


fn readable_tool_name(tool: &str, server: &str) -> String {
    let words = replace_runs(tool).trim().to_string();
    let server_words = replace_runs(server);
    let prefix = format!("{} ", server_words.trim());
    let shown = if words.to_lowercase().starts_with(&prefix.to_lowercase()) {
        let skip = prefix.chars().count();
        words.chars().skip(skip).collect::<String>()
    } else {
        words.clone()
    };
    let trimmed = shown.trim().to_string();
    if trimmed.is_empty() {
        tool.to_string()
    } else {
        shown
    }
}


fn replace_runs(text: &str) -> String {
    let mut result = String::new();
    let mut last_was_separator = false;
    for character in text.chars() {
        if character == '-' || character == '_' {
            if !last_was_separator {
                result.push(' ');
                last_was_separator = true;
            }
        } else {
            result.push(character);
            last_was_separator = false;
        }
    }
    result
}


fn best_permission_index(kinds: &[String], accepted: bool) -> i64 {
    let wanted: &[&str] = if accepted {
        &["allow_once", "allow_always"]
    } else {
        &["reject_once", "reject_always"]
    };
    for kind in wanted {
        if let Some(index) = kinds.iter().position(|candidate| candidate == kind) {
            return index as i64;
        }
    }
    -1
}


fn names_bridge_tool(title: &str, namespace: &str, tool: &str) -> bool {
    title == format!("{namespace}__{tool}")
        || title == format!("Run mcp_{namespace}_{tool}")
        || title == format!("mcp__{namespace}__{tool}")
        || title == format!("mcp_{namespace}.{tool}")
}


fn tool_namespace_tools(namespace: &Value) -> Vec<String> {
    namespace
        .get("tools")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.as_str()
                        .map(str::to_string)
                        .or_else(|| item.get("name").and_then(Value::as_str).map(str::to_string))
                })
                .collect()
        })
        .unwrap_or_default()
}


struct BridgeToolInput<'a> {
    kind: &'a str,
    input_names_server: bool,
    has_server_name: bool,
    has_command_line: bool,
    server_name: &'a str,
    tool_name: &'a str,
    title: &'a str,
}


fn calls_bridge_decision(input: &BridgeToolInput<'_>, dynamic_tools: &[Value]) -> bool {
    if input.kind == "file-change" || input.has_command_line {
        return false;
    }
    if input.input_names_server && input.has_server_name {
        return dynamic_tools.iter().any(|namespace| {
            namespace.as_object().is_some_and(|entry| {
                entry.get("name").and_then(Value::as_str).unwrap_or("") == input.server_name
                    && tool_namespace_tools(namespace).iter().any(|tool| tool == input.tool_name)
            })
        });
    }
    if input.kind != "permissions" {
        return false;
    }
    let trimmed = input.title.trim().trim_end_matches('?');
    dynamic_tools.iter().any(|namespace| {
        namespace.as_object().is_some_and(|entry| {
            let namespace_name = entry.get("name").and_then(Value::as_str).unwrap_or("");
            tool_namespace_tools(namespace).iter().any(|tool| {
                trimmed == format!("{namespace_name}__{tool}")
                    || trimmed == format!("Run mcp_{namespace_name}_{tool}")
                    || trimmed == format!("mcp__{namespace_name}__{tool}")
                    || trimmed == format!("mcp_{namespace_name}.{tool}")
            })
        })
    })
}


fn runs_titled_decision(title: &str, restore_has_unbridged: bool, dynamic_tools: &[Value]) -> bool {
    if title.is_empty() || restore_has_unbridged {
        return false;
    }
    let name = title.split(": ").next().unwrap_or("");
    if name == "Shell" {
        return true;
    }
    dynamic_tools
        .iter()
        .any(|namespace| tool_namespace_tools(namespace).iter().any(|tool| tool == name))
}


fn is_js_whitespace(character: char) -> bool {
    matches!(
        character,
        '\t' | '\n'
            | '\u{b}'
            | '\u{c}'
            | '\r'
            | ' '
            | '\u{a0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200a}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202f}'
            | '\u{205f}'
            | '\u{3000}'
            | '\u{feff}'
    )
}


fn compact_text(text: &str) -> String {
    text.chars().filter(|character| !is_js_whitespace(*character)).collect()
}


fn tool_output_text(raw_text: Option<&str>, record_output: Option<&str>) -> String {
    if let Some(text) = raw_text {
        return text.to_string();
    }
    record_output.unwrap_or("").to_string()
}


fn data_http_status(candidates: &[Option<f64>], texts: &[Option<String>]) -> f64 {
    for candidate in candidates.iter().zip(texts.iter()) {
        if let Some(value) = candidate.0
            && value.fract() == 0.0 {
                return *value;
            }
        if let Some(text) = candidate.1 {
            let trimmed = text.trim();
            if !trimmed.is_empty()
                && trimmed.len() <= 3
                && trimmed.chars().all(|character| character.is_ascii_digit())
                && let Ok(value) = trimmed.parse::<f64>() {
                    return value;
                }
        }
    }
    -1.0
}


fn waits_or_polls(name: &str, command: &str) -> bool {
    fn compiled(pattern: &str) -> fancy_regex::Regex {
        fancy_regex::Regex::new(pattern).expect("valid pattern")
    }
    let identifier = compiled("^[\\w-]+$");
    let waiting_tool = compiled("(?:^|[^a-z])(?:sleep|wait|waiting|poll|polling|status)(?:[^a-z]|$)");
    let waiting_command = compiled("(?:^|[^a-z])(?:sleep|wait|poll)(?:[^a-z]|$)");
    (identifier.is_match(name).unwrap_or(false) && waiting_tool.is_match(name).unwrap_or(false))
        || waiting_command.is_match(command).unwrap_or(false)
}


fn mcp_target(
    server_name_input: Option<&str>,
    tool_name_input: Option<&str>,
    title: &str,
    server_names: &[String],
) -> String {
    if let (Some(given_server), Some(tool)) = (server_name_input, tool_name_input) {
        let lowered = given_server.to_lowercase();
        let matched = server_names
            .iter()
            .find(|candidate| candidate.to_lowercase() == lowered)
            .cloned()
            .unwrap_or_else(|| given_server.to_string());
        return format!("named\u{0}{matched}\u{0}{tool}");
    }
    let trimmed_title = title.trim();
    let Some(rest) = trimmed_title.strip_prefix("Run mcp_") else {
        return String::new();
    };
    let named = rest.strip_suffix('?').unwrap_or(rest);
    if named.is_empty() {
        return String::new();
    }
    let lowered = named.to_lowercase();
    let mut candidates: Vec<&String> = server_names
        .iter()
        .filter(|candidate| {
            lowered.starts_with(&format!("{}_", candidate.to_lowercase()))
                && named.encode_utf16().count() > candidate.encode_utf16().count() + 1
        })
        .collect();
    candidates.sort_by_key(|item| std::cmp::Reverse(item.encode_utf16().count()));
    match candidates.first() {
        Some(server) => {
            let skip = server.encode_utf16().count() + 1;
            let tool = String::from_utf16_lossy(&named.encode_utf16().skip(skip).collect::<Vec<u16>>()).to_string();
            format!("title\u{0}{server}\u{0}{tool}")
        }
        None => String::new(),
    }
}


fn string_result(value: String) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(value));
    Ok(Value::Object(result))
}


fn bool_result(value: bool) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(value));
    Ok(Value::Object(result))
}


fn number_result(value: f64) -> Result<Value, String> {
    let number = serde_json::Number::from_f64(value).ok_or_else(|| "invalidRequest".to_string())?;
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Number(number));
    Ok(Value::Object(result))
}


fn array_result(value: Vec<String>) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert(
        "value".to_string(),
        Value::Array(value.into_iter().map(Value::String).collect()),
    );
    Ok(Value::Object(result))
}


fn nullable_string_result(value: Option<String>) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert(
        "value".to_string(),
        value.map_or(Value::Null, Value::String),
    );
    Ok(Value::Object(result))
}


fn nullable_number_result(value: Option<f64>) -> Result<Value, String> {
    let number = match value {
        Some(number) => Value::Number(serde_json::Number::from_f64(number).ok_or_else(|| "invalidRequest".to_string())?),
        None => Value::Null,
    };
    let mut result = Map::new();
    result.insert("value".to_string(), number);
    Ok(Value::Object(result))
}


fn normalized_tool_call_paths(paths: Vec<String>) -> Vec<String> {
    let mut result: Vec<String> = Vec::new();
    for path in paths {
        let normalized = path.replace('\\', "/").to_lowercase();
        if !result.contains(&normalized) {
            result.push(normalized);
        }
    }
    result
}


fn failure_detail_from_data(data: Option<&Value>) -> Option<String> {
    match data {
        Some(Value::String(text)) => (!text.is_empty()).then(|| text.clone()),
        Some(Value::Object(record)) => {
            for key in ["details", "detail", "message", "error"] {
                if let Some(Value::String(text)) = record.get(key) {
                    return (!text.is_empty()).then(|| text.clone());
                }
            }
            None
        }
        _ => None,
    }
}


fn resolve_posix_path(cwd: &str, path: &str) -> String {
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


fn dynamic_tool_result(value: &Value) -> bool {
    let Some(record) = value.as_object() else {
        return false;
    };
    if record.get("success").and_then(Value::as_bool).is_none() {
        return false;
    }
    let Some(items) = record.get("contentItems").and_then(Value::as_array) else {
        return false;
    };
    items.iter().all(|item| {
        let Some(item_record) = item.as_object() else {
            return false;
        };
        let item_type = item_record.get("type").and_then(Value::as_str).unwrap_or("");
        (item_type == "inputText" && item_record.get("text").and_then(Value::as_str).is_some())
            || (item_type == "inputImage" && item_record.get("imageUrl").and_then(Value::as_str).is_some())
    })
}


fn ac2_string_result(text: String) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(text));
    Ok(Value::Object(result))
}


fn ac2_text(record: &Map<String, Value>, key: &str) -> String {
    record.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}


fn ac2_op_prompt_image(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    if let Some(fitted) = record.get("fittedDataUrl").and_then(Value::as_str)
        && let Some(rest) = fitted.strip_prefix("data:")
            && let Some((mime, data)) = rest.split_once(";base64,")
                && !mime.is_empty() && !data.is_empty() {
                    // split_once on ';base64,' keeps rest intact; TS regex ^data:([^;,]+);base64,(.*)$
                    if !mime.contains(';') && !mime.contains(',') {
                        let mut out = Map::new();
                        out.insert("data".to_string(), Value::String(data.to_string()));
                        out.insert("mimeType".to_string(), Value::String(mime.to_string()));
                        return ac2_string_result(Value::Object(out).to_string());
                    }
                }
    let mut out = Map::new();
    out.insert(
        "data".to_string(),
        Value::String(record.get("bytesBase64").and_then(Value::as_str).unwrap_or("").to_string()),
    );
    out.insert(
        "mimeType".to_string(),
        Value::String(record.get("fallbackMime").and_then(Value::as_str).unwrap_or("").to_string()),
    );
    ac2_string_result(Value::Object(out).to_string())
}


fn ac2_op_calls_bridge_tool(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let kind = ac2_text(&record, "kind");
    let has_command_line = record.get("hasCommandLine") == Some(&Value::Bool(true));
    let tools = record.get("dynamicTools").and_then(Value::as_array).cloned().unwrap_or_default();
    let found = calls_bridge_decision(
        &BridgeToolInput {
            kind: &kind,
            input_names_server: record.get("inputNamesServer") == Some(&Value::Bool(true)),
            has_server_name: record.get("hasServerName") == Some(&Value::Bool(true)),
            has_command_line,
            server_name: record.get("serverName").and_then(Value::as_str).unwrap_or(""),
            tool_name: record.get("toolName").and_then(Value::as_str).unwrap_or(""),
            title: record.get("title").and_then(Value::as_str).unwrap_or(""),
        },
        &tools,
    );
    ac2_string_result(if found { "true".to_string() } else { "false".to_string() })
}


fn ac2_op_runs_titled_tool(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let tools = record.get("dynamicTools").and_then(Value::as_array).cloned().unwrap_or_default();
    let found = runs_titled_decision(
        record.get("title").and_then(Value::as_str).unwrap_or(""),
        record.get("restoreHasUnbridged") == Some(&Value::Bool(true)),
        &tools,
    );
    ac2_string_result(if found { "true".to_string() } else { "false".to_string() })
}


fn ac2_op_after_shown_tail(request: &Value) -> Result<Value, String> {
    let start = request["start"].as_i64().unwrap_or_default();
    let updates = request["updates"].as_array().into_iter().flatten().map(|entry| {
        let kind = field_str(entry, "sessionUpdate").unwrap_or_default();
        let text = if entry["contentType"] == "text" { field_str(entry, "text") } else { None };
        (kind, text)
    });
    let offset = replay::after_tail(
        field_str(request, "shownText").unwrap_or_default(),
        field_str(request, "shownThought").unwrap_or_default(),
        false,
        updates,
    );
    number_result((start + offset as i64) as f64)
}


fn ac2_op_replayed_text(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let message_id = ac2_text(&record, "messageId");
    let mut out = String::new();
    if let Some(Value::Array(items)) = record.get("updates") {
        for item in items {
            let Some(entry) = item.as_object() else {
                continue;
            };
            if entry.get("isChunk") == Some(&Value::Bool(true))
                && entry.get("isText") == Some(&Value::Bool(true))
                && entry.get("contentMessageId").and_then(Value::as_str).unwrap_or("") == message_id
            {
                out.push_str(entry.get("text").and_then(Value::as_str).unwrap_or(""));
            }
        }
    }
    ac2_string_result(out)
}


fn ac2_op_is_unloadable_session(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    if record.get("isRequestError") != Some(&Value::Bool(true)) {
        return ac2_string_result("false".to_string());
    }
    let code = record.get("code").and_then(Value::as_i64);
    let method = ac2_text(&record, "method");
    let matched = if code == Some(-32603) {
        record.get("damagedMatches") == Some(&Value::Bool(true))
    } else {
        method == "load" && code == Some(-31002) && record.get("unreadableMatches") == Some(&Value::Bool(true))
    };
    ac2_string_result(if matched { "true".to_string() } else { "false".to_string() })
}


fn ac2_op_acp_request_cause(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let code = record.get("code").and_then(Value::as_i64).unwrap_or(0);
    if code == -32000 {
        return ac2_string_result("authentication".to_string());
    }
    let cause = ac2_text(&record, "cause");
    if cause != "unknown" && !cause.is_empty() {
        return ac2_string_result(cause);
    }
    let mapped = if code == -32600 || code == -32601 || code == -32602 {
        "invalid_request"
    } else if code == -32002 {
        "not_found"
    } else if code == -32603 {
        "provider_internal_error"
    } else {
        "unknown"
    };
    ac2_string_result(mapped.to_string())
}


fn ah_op_ext_notification(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if flag("compactionPresent") {
        "compaction"
    } else if flag("retryPresent") {
        if flag("threadPresent") && flag("turnPresent") && !flag("turnCompleting") && !flag("turnStopped") {
            "retry"
        } else {
            "retryNoop"
        }
    } else if flag("failurePresent") {
        if flag("closedRecently") || flag("closingDiagnostic") {
            "failureWarn"
        } else if flag("failureThreadPresent") {
            "failureReport"
        } else {
            "failureUnclaimed"
        }
    } else if flag("childMethodMatches") && flag("hasChildUpdates") {
        "childUpdate"
    } else {
        "ignore"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}


fn ah_op_confirms_prompt(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let session_update = record.get("sessionUpdate").and_then(Value::as_str).unwrap_or("");
    let confirming: Vec<String> = record
        .get("confirmingUpdates")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect())
        .unwrap_or_default();
    let matched = confirming.iter().any(|known| known == session_update)
        || flag("hasRetryUpdate")
        || flag("modelRetryTrue");
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(matched));
    Ok(Value::Object(result))
}

fn ah_op_prompt_may_be_lost(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let matched = if flag("statusCompleted") {
        false
    } else if !flag("keepsFailedPrompts") {
        flag("statusFailed")
    } else if flag("sessionLost") || flag("isSessionNotFound") {
        true
    } else {
        flag("statusFailed") && !flag("promptConfirmed")
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(matched));
    Ok(Value::Object(result))
}

fn ah_op_history_boundary(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let text = |key: &str| {
        record
            .get(key)
            .and_then(Value::as_str)
            .map(|value| value.to_string())
    };
    let kind = text("sessionUpdate").unwrap_or_default();
    let session_id = text("sessionId").unwrap_or_default();
    let message_id = text("messageId");
    let current_turn_id = text("currentTurnId");
    let current_user_message_id = text("currentUserMessageId");
    let turn_has_output = flag("turnHasOutput");
    let turn_sequence = record
        .get("turnSequence")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let is_user_chunk = kind == "user_message_chunk";
    let starts_turn = is_user_chunk
        && (current_turn_id.is_none()
            || (message_id.is_some()
                && current_user_message_id.is_some()
                && message_id != current_user_message_id)
            || turn_has_output);
    let (action, new_sequence, new_turn_id, new_user_message_id) = if starts_turn {
        let next = turn_sequence + 1.0;
        (
            "startsTurn",
            next,
            Some(format!("{session_id}:history:{:012}", next as u64)),
            message_id.clone(),
        )
    } else if current_turn_id.is_none() {
        let next = turn_sequence + 1.0;
        (
            "newTurn",
            next,
            Some(format!("{session_id}:history:{:012}", next as u64)),
            if is_user_chunk {
                message_id.clone()
            } else {
                None
            },
        )
    } else if is_user_chunk && current_user_message_id.is_none() {
        (
            "assignUser",
            turn_sequence,
            current_turn_id.clone(),
            message_id.clone(),
        )
    } else {
        ("none", turn_sequence, current_turn_id.clone(), current_user_message_id.clone())
    };
    let is_output = kind == "agent_message_chunk"
        || kind == "agent_thought_chunk"
        || kind == "tool_call"
        || kind == "tool_call_update";
    let mut out = Map::new();
    out.insert("action".to_string(), Value::String(action.to_string()));
    out.insert("turnSequence".to_string(), Value::from(new_sequence));
    out.insert(
        "currentTurnId".to_string(),
        new_turn_id.map(Value::String).unwrap_or(Value::Null),
    );
    out.insert(
        "currentUserMessageId".to_string(),
        new_user_message_id.map(Value::String).unwrap_or(Value::Null),
    );
    out.insert(
        "turnHasOutput".to_string(),
        Value::Bool(turn_has_output || is_output),
    );
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_session_update_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let text = |key: &str| {
        record
            .get(key)
            .and_then(Value::as_str)
            .map(|value| value.to_string())
    };
    let number = |key: &str| record.get(key).and_then(Value::as_f64);
    let kind = text("sessionUpdateKind").unwrap_or_default();
    let mut out = Map::new();
    let put_defaults = |out: &mut Map<String, Value>| {
        out.insert("markConfirmed".to_string(), Value::Bool(false));
        out.insert("resetActivity".to_string(), Value::Bool(false));
        out.insert("modelRetryPath".to_string(), Value::Bool(false));
        out.insert("endOwnReply".to_string(), Value::Bool(false));
        out.insert("compactContext".to_string(), Value::Bool(false));
        out.insert("setCost".to_string(), Value::Bool(false));
        out.insert("emitUsage".to_string(), Value::Bool(false));
    };
    if flag("isPrivateSession") {
        let code = if text("privateChunkText").is_some() {
            "privatePush"
        } else {
            "private"
        };
        out.insert("code".to_string(), Value::String(code.to_string()));
        put_defaults(&mut out);
    } else if flag("hasReplay") {
        out.insert("code".to_string(), Value::String("replay".to_string()));
        put_defaults(&mut out);
    } else if flag("hasBackground") {
        out.insert("code".to_string(), Value::String("background".to_string()));
        put_defaults(&mut out);
    } else if !flag("hasThread") {
        out.insert("code".to_string(), Value::String("noThread".to_string()));
        put_defaults(&mut out);
    } else {
        let active = flag("activePresent");
        let mark_confirmed = active && flag("confirmsPrompt");
        let reset_activity = active && !flag("modelRetryTruthy");
        let model_retry_path = active && flag("modelRetryTruthy");
        let mut code = "proceed";
        let mut end_own_reply = false;
        let mut compact_context = false;
        let mut set_cost = false;
        let mut emit_usage = false;
        if kind == "config_option_update" {
            code = "configUpdate";
        } else if kind == "usage_update" {
            code = "usageUpdate";
            end_own_reply = flag("awaitingCommands") && flag("ownReplyOpen");
            if let (Some(used_now), Some(context_used), Some(ratio)) = (
                number("usageUsed"),
                number("contextUsed"),
                number("compactionRatio"),
            ) {
                compact_context = used_now < context_used * ratio;
            }
            if active
                && text("costCurrency").as_deref() == Some("USD")
                && number("costAmount").is_some_and(|amount| amount.is_finite() && amount >= 0.0)
            {
                set_cost = true;
            }
            if number("usageUsed").is_some_and(|used_now| used_now >= 0.0)
                && number("usageSize").is_some_and(|size| size > 0.0)
            {
                emit_usage = true;
            }
        } else if kind == "compaction_update" {
            code = if text("usageStatus").as_deref() == Some("completed") {
                "compactionCompleted"
            } else {
                "compactionOther"
            };
        } else if text("finishedCompactionId").is_some() {
            code = "finishedCompaction";
        }
        out.insert("code".to_string(), Value::String(code.to_string()));
        out.insert("markConfirmed".to_string(), Value::Bool(mark_confirmed));
        out.insert("resetActivity".to_string(), Value::Bool(reset_activity));
        out.insert("modelRetryPath".to_string(), Value::Bool(model_retry_path));
        out.insert("endOwnReply".to_string(), Value::Bool(end_own_reply));
        out.insert("compactContext".to_string(), Value::Bool(compact_context));
        out.insert("setCost".to_string(), Value::Bool(set_cost));
        out.insert("emitUsage".to_string(), Value::Bool(emit_usage));
    }
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_background_entries(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let fresh_count = record.get("freshCount").and_then(Value::as_f64).unwrap_or(0.0);
    let code = if flag("skipUntilActive") {
        "skipMarkShown"
    } else if fresh_count == 0.0 && !flag("openToolItemsPresent") && !flag("hasAdded") {
        "returnEarly"
    } else {
        "proceed"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_mcp_failure_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let kind = record
        .get("kindText")
        .and_then(Value::as_str)
        .unwrap_or("");
    let code = if !flag("serverFound") {
        "noServer"
    } else if flag("bridgeHasServer") {
        "bridge"
    } else if kind == "sign_in" || kind == "timeout" {
        "saved"
    } else {
        "generic"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_event_reply_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let apply_failure = flag("failurePresent") && !flag("isStateUpdate");
    let is_reply = flag("textPresent") && flag("eventFound");
    let retry_branch = is_reply && flag("eventFailureNull");
    let mut out = Map::new();
    out.insert("applyFailure".to_string(), Value::Bool(apply_failure));
    out.insert("isReply".to_string(), Value::Bool(is_reply));
    out.insert("retryBranch".to_string(), Value::Bool(retry_branch));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_finish_history_guard(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let has_turn = record.get("hasTurnId") == Some(&Value::Bool(true));
    let mut out = Map::new();
    out.insert("hasTurnId".to_string(), Value::Bool(has_turn));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_fold_subagent_flags(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let mut out = Map::new();
    out.insert(
        "emitSubagentTools".to_string(),
        Value::Bool(flag("hasSubagentTools")),
    );
    out.insert("noteLaunch".to_string(), Value::Bool(flag("hasChildUpdates")));
    out.insert(
        "markBackground".to_string(),
        Value::Bool(flag("hasChildUpdates") && flag("callStatusCompleted")),
    );
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_approved_sweep_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let status = record.get("status").and_then(Value::as_str).unwrap_or("");
    let claimed = record.get("claimedApproved").and_then(Value::as_str);
    let set_run = flag("claimCondition") && claimed.is_some();
    let add_ran = status == "completed" && flag("runApprovedPresent");
    let filter_edits = status == "completed";
    let result = status == "failed" && flag("ranHasAfter") && flag("sweepTest");
    let mut out = Map::new();
    out.insert("setRun".to_string(), Value::Bool(set_run));
    out.insert("addRan".to_string(), Value::Bool(add_ran));
    out.insert("filterEdits".to_string(), Value::Bool(filter_edits));
    out.insert("result".to_string(), Value::Bool(result));
    let mut result_map = Map::new();
    result_map.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result_map))
}

fn ah_op_append_thought_flags(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let resumes = flag("resumesFlavorPresent")
        && flag("textNonBlank")
        && flag("sdkFailureNull")
        && flag("toolCallAtNull");
    let mut out = Map::new();
    out.insert("pauseAnswer".to_string(), Value::Bool(resumes));
    out.insert(
        "completeCommentary".to_string(),
        Value::Bool(!resumes && !flag("thoughtsInsideAnswer")),
    );
    out.insert("emitStarted".to_string(), Value::Bool(!flag("thoughtStarted")));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_holds_unshown_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let kind = record
        .get("sessionUpdateKind")
        .and_then(Value::as_str)
        .unwrap_or("");
    let reported = record
        .get("reported")
        .and_then(Value::as_str)
        .unwrap_or("");
    let code = if !flag("hasAttemptRetry") {
        "noRetry"
    } else if kind == "tool_call" && flag("waitsForInput") {
        "holdNew"
    } else if !flag("unshownHas") {
        "notHeld"
    } else if reported == "failed" {
        "holdFailed"
    } else if flag("waitsForInput") {
        "holdWaiting"
    } else {
        "release"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ah_op_background_commands(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let blocked = !flag("wakesAfterPromptEnds")
        || !flag("hasSteersByPrompt")
        || flag("stopped")
        || flag("quietNoUpdate")
        || flag("failed");
    let mut ids: Vec<String> = Vec::new();
    if !blocked
        && let Some(items) = record.get("items").and_then(Value::as_array) {
            for item in items {
                if item.get("isExecuteInProgress") == Some(&Value::Bool(true))
                    && item.get("isDaemon") != Some(&Value::Bool(true))
                    && let Some(id) = item.get("id").and_then(Value::as_str) {
                        ids.push(id.to_string());
                    }
            }
        }
    let mut out = Map::new();
    out.insert("commands".to_string(), Value::String(ids.join("\n")));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn op_permission_paths_tool_call(request: &Value) -> Result<Value, String> {
    let cwd = field_opt_str(request, "cwd").ok_or_else(|| "invalidRequest".to_string())?;
    let mut paths: Vec<String> = Vec::new();
    if let Some(locations) = request.get("locations").and_then(Value::as_array) {
        for location in locations {
            paths.push(
                location
                    .get("path")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            );
        }
    }
    if let Some(content) = request.get("content").and_then(Value::as_array) {
        for item in content {
            if item.get("type").and_then(Value::as_str) == Some("diff") {
                paths.push(item.get("path").and_then(Value::as_str).unwrap_or("").to_string());
            }
        }
    }
    let mut result: Vec<String> = Vec::new();
    for path in paths {
        let resolved = match cwd {
            Some(cwd) => resolve_posix_path(cwd, &path),
            None => path,
        };
        if !result.contains(&resolved) {
            result.push(resolved);
        }
    }
    array_result(result)
}


fn op_tool_call_paths_final(request: &Value) -> Result<Value, String> {
    let mut paths: Vec<String> = Vec::new();
    if let Some(locations) = request.get("locations").and_then(Value::as_array) {
        for location in locations {
            if let Some(path) = location.get("path").and_then(Value::as_str) {
                paths.push(path.to_string());
            }
        }
    }
    for key in ["rawInput", "earlierInput"] {
        if let Some(input) = request.get(key).and_then(Value::as_object) {
            for field in ["TargetFile", "file_path", "path"] {
                if let Some(value) = input.get(field).and_then(Value::as_str) {
                    paths.push(value.to_string());
                }
            }
        }
    }
    array_result(normalized_tool_call_paths(paths))
}


fn op_printable_input_value(request: &Value) -> Result<Value, String> {
    let is_string = field_bool(request, "isString").ok_or_else(|| "invalidRequest".to_string())?;
    let string_value = field_opt_str(request, "stringValue").ok_or_else(|| "invalidRequest".to_string())?;
    let is_nullish = field_bool(request, "isNullish").ok_or_else(|| "invalidRequest".to_string())?;
    let stringified = field_opt_str(request, "stringified").ok_or_else(|| "invalidRequest".to_string())?;
    let fallback = field_str(request, "fallback").ok_or_else(|| "invalidRequest".to_string())?;
    let result = if is_string {
        Some(string_value.unwrap_or("").to_string())
    } else if is_nullish {
        None
    } else if let Some(json) = stringified {
        Some(json.to_string())
    } else {
        Some(fallback.to_string())
    };
    nullable_string_result(result)
}


fn op_best_permission_index_options(request: &Value) -> Result<Value, String> {
    let options = request
        .get("options")
        .and_then(Value::as_array)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let accepted = field_bool(request, "accepted").ok_or_else(|| "invalidRequest".to_string())?;
    let kinds: Vec<String> = options
        .iter()
        .map(|option| {
            option
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        })
        .collect();
    number_result(best_permission_index(&kinds, accepted) as f64)
}


fn op_calls_bridge_final(request: &Value) -> Result<Value, String> {
    let kind = field_str(request, "kind").ok_or_else(|| "invalidRequest".to_string())?;
    let input = request.get("rawInput").and_then(Value::as_object);
    let has_server_name = input.is_some_and(|record| record.contains_key("ServerName"));
    let has_command_line = input.is_some_and(|record| record.contains_key("CommandLine"));
    let server_name = input
        .and_then(|record| record.get("ServerName"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let tool_name = input
        .and_then(|record| record.get("ToolName"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let tools = request
        .get("dynamicTools")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let found = calls_bridge_decision(
        &BridgeToolInput {
            kind,
            input_names_server: field_bool(request, "inputNamesServer").unwrap_or(false),
            has_server_name,
            has_command_line,
            server_name: if has_server_name { server_name } else { "" },
            tool_name,
            title: field_str(request, "title").unwrap_or(""),
        },
        &tools,
    );
    bool_result(found)
}


fn op_runs_confined_final(request: &Value) -> Result<Value, String> {
    let kind = field_str(request, "kind").ok_or_else(|| "invalidRequest".to_string())?;
    let input_names_server = field_bool(request, "inputNamesServer").unwrap_or(false);
    let has_server_name = request
        .get("rawInput")
        .and_then(Value::as_object)
        .is_some_and(|record| record.contains_key("ServerName"));
    bool_result(kind == "command" && !(input_names_server && has_server_name))
}


fn op_runs_titled_final(request: &Value) -> Result<Value, String> {
    let bridge_servers = field_str_array(request, "bridgeServers").ok_or_else(|| "invalidRequest".to_string())?;
    let restore_servers = field_str_array(request, "restoreServers").ok_or_else(|| "invalidRequest".to_string())?;
    let tools = request
        .get("dynamicTools")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let restore_has_unbridged = restore_servers.iter().any(|name| !bridge_servers.contains(name));
    let found = runs_titled_decision(
        field_str(request, "title").unwrap_or(""),
        restore_has_unbridged,
        &tools,
    );
    bool_result(found)
}


fn op_mcp_target_tool_call(request: &Value) -> Result<Value, String> {
    let input = request.get("rawInput").and_then(Value::as_object);
    let server_name = input
        .and_then(|record| record.get("ServerName"))
        .and_then(Value::as_str);
    let tool_name = input
        .and_then(|record| record.get("ToolName"))
        .and_then(Value::as_str);
    let title = request
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim_matches(is_js_whitespace)
        .to_string();
    let server_names = field_str_array(request, "serverNames").ok_or_else(|| "invalidRequest".to_string())?;
    string_result(mcp_target(server_name, tool_name, &title, &server_names))
}


fn op_starts_background_metadata(request: &Value) -> Result<Value, String> {
    let metadata = request.get("metadata").and_then(Value::as_object);
    let text = |key: &str| -> Option<String> {
        metadata
            .and_then(|record| record.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let jobs_wake = field_bool(request, "jobsWake").ok_or_else(|| "invalidRequest".to_string())?;
    let result = (jobs_wake && text("jobID").is_some_and(|value| !value.is_empty()))
        || (text("status").as_deref() == Some("running")
            && (text("sessionID").is_some() || text("shellID").is_some()));
    bool_result(result)
}


fn op_is_session_not_found_error(request: &Value) -> Result<Value, String> {
    let is_request_error = field_bool(request, "isRequestError").ok_or_else(|| "invalidRequest".to_string())?;
    let flavored = match request.get("flavored") {
        Some(Value::Bool(flag)) => Some(*flag),
        _ => None,
    };
    let code = request.get("code").and_then(Value::as_f64);
    let data = request.get("data").and_then(Value::as_object);
    let text = |key: &str| -> Option<&str> { data.and_then(|record| record.get(key)).and_then(Value::as_str) };
    let session_id = field_str(request, "sessionId").ok_or_else(|| "invalidRequest".to_string())?;
    let message = field_str(request, "message").unwrap_or("");
    let result = if !is_request_error {
        false
    } else if let Some(flag) = flavored {
        flag
    } else if code != Some(-32002.0) {
        false
    } else {
        text("sessionId") == Some(session_id) || text("uri") == Some(session_id) || message.contains(session_id)
    };
    bool_result(result)
}


fn op_failure_detail_data(request: &Value) -> Result<Value, String> {
    nullable_string_result(failure_detail_from_data(request.get("data")))
}


fn op_data_http_status_record(request: &Value) -> Result<Value, String> {
    let Some(data) = request.get("data").and_then(Value::as_object) else {
        return nullable_number_result(None);
    };
    let keys = ["http_status", "httpStatus", "statusCode", "status"];
    let mut numbers = Vec::new();
    let mut texts = Vec::new();
    for key in keys {
        let value = data.get(key);
        numbers.push(value.and_then(Value::as_f64));
        texts.push(value.and_then(Value::as_str).map(str::to_string));
    }
    let status = data_http_status(&numbers, &texts);
    nullable_number_result((status >= 0.0).then_some(status))
}


fn op_failure_text_data(request: &Value) -> Result<Value, String> {
    let is_request_error = field_bool(request, "isRequestError").ok_or_else(|| "invalidRequest".to_string())?;
    let text = field_str(request, "text").ok_or_else(|| "invalidRequest".to_string())?;
    let message = field_str(request, "message").ok_or_else(|| "invalidRequest".to_string())?;
    let detail = failure_detail_from_data(request.get("data"));
    let result = if is_request_error {
        match detail {
            Some(detail) if !detail.is_empty() && !message.contains(&detail) => format!("{text}: {detail}"),
            _ => text.to_string(),
        }
    } else {
        text.to_string()
    };
    string_result(result)
}


fn op_open_reply_turn(request: &Value) -> Result<Value, String> {
    let hidden = field_str(request, "hidden").ok_or_else(|| "invalidRequest".to_string())?;
    let hidden_id = field_opt_str(request, "hiddenId").ok_or_else(|| "invalidRequest".to_string())?;
    let text = field_str(request, "text").ok_or_else(|| "invalidRequest".to_string())?;
    let text_id = field_opt_str(request, "textId").ok_or_else(|| "invalidRequest".to_string())?;
    let value = if !hidden.is_empty() {
        hidden_id
    } else if !text.is_empty() {
        text_id
    } else {
        None
    };
    nullable_string_result(value.filter(|id| !id.is_empty()).map(str::to_string))
}


fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "backgroundReplay" | "remainingTail" | "replayedAnswer" => replay::background(&request),
        "backgroundReplayFinal" => replay::background_final(&request),
        "remainingTailUpdates" => replay::remaining_tail_updates(&request),
        "replayedAnswerUpdates" => replay::replayed_answer_updates(&request),
        "observeStep" => replay::observe_step(&request),
        "observeStepFinal" => replay::observe_step_final(&request),
        "observeText" => replay::observe_text(&request),
        "observeTextFinal" => replay::observe_text_final(&request),
        "liveUpdate" => Ok(replay::live_update(&request)),
        "permissionPathsToolCall" => op_permission_paths_tool_call(&request),
        "toolCallPathsFinal" => op_tool_call_paths_final(&request),
        "printableInputValue" => op_printable_input_value(&request),
        "bestPermissionIndexOptions" => op_best_permission_index_options(&request),
        "callsBridgeFinal" => op_calls_bridge_final(&request),
        "runsConfinedFinal" => op_runs_confined_final(&request),
        "runsTitledFinal" => op_runs_titled_final(&request),
        "mcpTargetToolCall" => op_mcp_target_tool_call(&request),
        "startsBackgroundMetadata" => op_starts_background_metadata(&request),
        "isSessionNotFoundError" => op_is_session_not_found_error(&request),
        "failureDetailData" => op_failure_detail_data(&request),
        "dataHttpStatusRecord" => op_data_http_status_record(&request),
        "failureTextData" => op_failure_text_data(&request),
        "openReplyTurn" => op_open_reply_turn(&request),
        "backgroundCommands" => ah_op_background_commands(&request),
        "holdsUnshownDecision" => ah_op_holds_unshown_decision(&request),
        "appendThoughtFlags" => ah_op_append_thought_flags(&request),
        "finishHistoryGuard" => ah_op_finish_history_guard(&request),
        "foldSubagentFlags" => ah_op_fold_subagent_flags(&request),
        "approvedSweepDecision" => ah_op_approved_sweep_decision(&request),
        "backgroundEntries" => ah_op_background_entries(&request),
        "mcpFailureDecision" => ah_op_mcp_failure_decision(&request),
        "eventReplyDecision" => ah_op_event_reply_decision(&request),
        "historyBoundary" => ah_op_history_boundary(&request),
        "sessionUpdateDecision" => ah_op_session_update_decision(&request),
        "extNotification" => ah_op_ext_notification(&request),
        "confirmsPrompt" => ah_op_confirms_prompt(&request),
        "promptMayBeLost" => ah_op_prompt_may_be_lost(&request),
        "promptImage" => ac2_op_prompt_image(&request),
        "callsBridgeTool" => ac2_op_calls_bridge_tool(&request),
        "runsTitledTool" => ac2_op_runs_titled_tool(&request),
        "afterShownTail" => ac2_op_after_shown_tail(&request),
        "replayedText" => ac2_op_replayed_text(&request),
        "isUnloadableSession" => ac2_op_is_unloadable_session(&request),
        "acpRequestCause" => ac2_op_acp_request_cause(&request),
        "toolCallKey" => {
            let session_id = field_str(&request, "sessionId").ok_or_else(|| "invalidRequest".to_string())?;
            let tool_call_id = field_str(&request, "toolCallId").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(tool_call_key(session_id, tool_call_id))
        }
        "readableToolName" => {
            let tool = field_str(&request, "tool").ok_or_else(|| "invalidRequest".to_string())?;
            let server = field_str(&request, "server").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(readable_tool_name(tool, server))
        }
        "bestPermissionIndex" => {
            let kinds = field_str_array(&request, "kinds").ok_or_else(|| "invalidRequest".to_string())?;
            let accepted = field_bool(&request, "accepted").ok_or_else(|| "invalidRequest".to_string())?;
            number_result(best_permission_index(&kinds, accepted) as f64)
        }
        "namesBridgeTool" => {
            let title = field_str(&request, "title").ok_or_else(|| "invalidRequest".to_string())?;
            let namespace = field_str(&request, "namespace").ok_or_else(|| "invalidRequest".to_string())?;
            let tool = field_str(&request, "tool").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(names_bridge_tool(title, namespace, tool))
        }
        "compactText" => {
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(compact_text(text))
        }
        "toolOutputText" => {
            let raw_text = field_opt_str(&request, "rawText").ok_or_else(|| "invalidRequest".to_string())?;
            let record_output = field_opt_str(&request, "recordOutput").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(tool_output_text(raw_text, record_output))
        }
        "dataHttpStatus" => {
            let raw_numbers = request.get("numbers").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let raw_texts = request.get("texts").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut numbers = Vec::new();
            for item in raw_numbers {
                numbers.push(item.as_f64());
            }
            let mut texts = Vec::new();
            for item in raw_texts {
                texts.push(item.as_str().map(|text| text.to_string()));
            }
            number_result(data_http_status(&numbers, &texts))
        }
        "waitsOrPolls" => {
            let name = field_str(&request, "name").ok_or_else(|| "invalidRequest".to_string())?;
            let command = field_str(&request, "command").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(waits_or_polls(name, command))
        }
        "mcpTarget" => {
            let server_name = field_opt_str(&request, "serverName").ok_or_else(|| "invalidRequest".to_string())?;
            let tool_name = field_opt_str(&request, "toolName").ok_or_else(|| "invalidRequest".to_string())?;
            let title = field_str(&request, "title").ok_or_else(|| "invalidRequest".to_string())?;
            let server_names = field_str_array(&request, "serverNames").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(mcp_target(server_name, tool_name, title, &server_names))
        }
        "repeatsCycle" => {
            let keys = field_str_array(&request, "keys").ok_or_else(|| "invalidRequest".to_string())?;
            let period = field_number(&request, "period").ok_or_else(|| "invalidRequest".to_string())?;
            let period = period as usize;
            let result = keys.iter().enumerate().all(|(index, key)| index < period || keys.get(index - period) == Some(key));
            bool_result(result)
        }
        "repeatsSteps" => {
            let keys = field_str_array(&request, "keys").ok_or_else(|| "invalidRequest".to_string())?;
            let raw_failed = request.get("failed").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut failed = Vec::new();
            for item in raw_failed {
                failed.push(item.as_bool().ok_or_else(|| "invalidRequest".to_string())?);
            }
            string_result(replay::stop_reason(&keys, &failed).unwrap_or_default().to_string())
        }
        "runsConfined" => {
            let kind = field_str(&request, "kind").ok_or_else(|| "invalidRequest".to_string())?;
            let input_names_server = field_bool(&request, "inputNamesServer").ok_or_else(|| "invalidRequest".to_string())?;
            let has_server_name = field_bool(&request, "hasServerName").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(kind == "command" && !(input_names_server && has_server_name))
        }
        "endsQuiet" => {
            let text = field_opt_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match text {
                None => false,
                Some(text) => match serde_json::from_str::<Value>(text) {
                    Ok(value) => value.as_object().and_then(|object| object.get("status")).and_then(Value::as_str) == Some("quiet"),
                    Err(_) => false,
                },
            };
            bool_result(result)
        }
        "startsBackground" => {
            let job_id = field_opt_str(&request, "jobId").ok_or_else(|| "invalidRequest".to_string())?;
            let status = field_opt_str(&request, "status").ok_or_else(|| "invalidRequest".to_string())?;
            let session_id = field_opt_str(&request, "sessionId").ok_or_else(|| "invalidRequest".to_string())?;
            let shell_id = field_opt_str(&request, "shellId").ok_or_else(|| "invalidRequest".to_string())?;
            let jobs_wake = field_bool(&request, "jobsWake").ok_or_else(|| "invalidRequest".to_string())?;
            let result = (jobs_wake && job_id.is_some_and(|value| !value.is_empty()))
                || (status == Some("running") && (session_id.is_some() || shell_id.is_some()));
            bool_result(result)
        }
        "failureDetail" => {
            let raw = request.get("candidates").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut found = String::new();
            for item in raw {
                if let Some(text) = item.as_str() {
                    if !text.is_empty() {
                        found = text.to_string();
                    }
                    break;
                }
                if !item.is_null() {
                    return Err("invalidRequest".to_string());
                }
            }
            string_result(found)
        }
        "cutApproval" => {
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let units: Vec<u16> = text.encode_utf16().collect();
            let result = if units.len() <= 1000 {
                text.to_string()
            } else {
                let end = if (0xd800..=0xdbff).contains(&units[999]) { 999 } else { 1000 };
                format!("{}\u{2026}", String::from_utf16_lossy(&units[..end]))
            };
            string_result(result)
        }
        "failureText" => {
            let is_request_error = field_bool(&request, "isRequestError").ok_or_else(|| "invalidRequest".to_string())?;
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let message = field_str(&request, "message").ok_or_else(|| "invalidRequest".to_string())?;
            let detail = field_opt_str(&request, "detail").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if is_request_error {
                match detail {
                    Some(detail) if !detail.is_empty() && !message.contains(detail) => format!("{text}: {detail}"),
                    _ => text.to_string(),
                }
            } else {
                text.to_string()
            };
            string_result(result)
        }
        "authError" => {
            let is_auth_code = field_bool(&request, "isAuthCode").ok_or_else(|| "invalidRequest".to_string())?;
            let classify_auth = field_bool(&request, "classifyAuth").ok_or_else(|| "invalidRequest".to_string())?;
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let api_key_re = fancy_regex::Regex::new(r"\bAPI key not valid\b|\bAPI_KEY_INVALID\b").map_err(|_| "invalidRequest".to_string())?;
            bool_result(is_auth_code || classify_auth || api_key_re.is_match(text).unwrap_or(false))
        }
        "textCause" => {
            let raw = field_str(&request, "raw").ok_or_else(|| "invalidRequest".to_string())?;
            let classified = field_str(&request, "classified").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(if raw == "unknown" { classified.to_string() } else { raw.to_string() })
        }
        "isEmptyToolInput" => {
            let is_nullish = field_bool(&request, "isNullish").ok_or_else(|| "invalidRequest".to_string())?;
            let is_record = field_bool(&request, "isRecord").ok_or_else(|| "invalidRequest".to_string())?;
            let key_count = field_number(&request, "keyCount").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(is_nullish || (is_record && key_count == 0.0))
        }
        "contentMessageId" => {
            let has_field = field_bool(&request, "hasField").ok_or_else(|| "invalidRequest".to_string())?;
            let message_id = field_opt_str(&request, "messageId").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match (has_field, message_id) {
                (true, Some(value)) if !value.is_empty() => value.to_string(),
                _ => String::new(),
            };
            string_result(result)
        }
        "leadingThought" => {
            let item_type = field_opt_str(&request, "itemType").ok_or_else(|| "invalidRequest".to_string())?;
            let phase = field_opt_str(&request, "phase").ok_or_else(|| "invalidRequest".to_string())?;
            let text = field_opt_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let thought = field_opt_str(&request, "thought").ok_or_else(|| "invalidRequest".to_string())?;
            let applies = item_type == Some("agentMessage")
                && phase == Some("final_answer")
                && text.is_some_and(|value| !value.is_empty());
            let result = if applies && thought.is_some() { "split" } else { "keep" };
            string_result(result.to_string())
        }
        "shownEntry" => {
            let kind = field_str(&request, "kind").ok_or_else(|| "invalidRequest".to_string())?;
            let tool_call_id = field_opt_str(&request, "toolCallId").ok_or_else(|| "invalidRequest".to_string())?;
            let keyed_id = field_opt_str(&request, "keyedId").ok_or_else(|| "invalidRequest".to_string())?;
            let message_id = field_opt_str(&request, "messageId").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match kind {
                "tool_call" | "tool_call_update" => keyed_id.or(tool_call_id).unwrap_or("").to_string(),
                "agent_message_chunk" | "agent_thought_chunk" => message_id.unwrap_or("").to_string(),
                _ => String::new(),
            };
            string_result(result)
        }
        "permissionPaths" => {
            let raw_paths = field_str_array(&request, "paths").ok_or_else(|| "invalidRequest".to_string())?;
            let cwd = field_opt_str(&request, "cwd").ok_or_else(|| "invalidRequest".to_string())?;
            let mut result: Vec<String> = Vec::new();
            for path in raw_paths {
                let resolved = match cwd {
                    Some(cwd) => resolve_posix_path(cwd, &path),
                    None => path.clone(),
                };
                if !result.contains(&resolved) {
                    result.push(resolved);
                }
            }
            array_result(result)
        }
        "toolCallPaths" => {
            let locations = field_str_array(&request, "locations").ok_or_else(|| "invalidRequest".to_string())?;
            let input_values = field_str_array(&request, "inputValues").ok_or_else(|| "invalidRequest".to_string())?;
            let mut result: Vec<String> = Vec::new();
            for path in locations.iter().chain(input_values.iter()) {
                let normalized = path.replace('\\', "/").to_lowercase();
                if !result.contains(&normalized) {
                    result.push(normalized);
                }
            }
            array_result(result)
        }
        "claimEdit" => {
            let raw_edits = request.get("edits").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let paths = field_str_array(&request, "paths").ok_or_else(|| "invalidRequest".to_string())?;
            let mut found = -1i64;
            for (index, edit) in raw_edits.iter().enumerate() {
                let edit_paths = edit
                    .get("paths")
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(|item| item.as_str().map(|text| text.to_string()))
                            .collect::<Vec<String>>()
                    })
                    .unwrap_or_default();
                if edit_paths.iter().any(|candidate| paths.contains(candidate)) {
                    found = index as i64;
                    break;
                }
            }
            if found < 0 && raw_edits.len() == 1 {
                let only_paths: Vec<String> = raw_edits
                    .first()
                    .and_then(|edit| edit.get("paths"))
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(|item| item.as_str().map(|text| text.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                if paths.is_empty() || only_paths.is_empty() {
                    found = 0;
                }
            }
            number_result(found as f64)
        }
        "callsNoUpdate" => {
            let raw_namespaces = request.get("namespaces").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let title = field_opt_str(&request, "title").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match title {
                None => false,
                Some(title) => raw_namespaces.iter().any(|namespace| {
                    let ns_name = namespace.get("name").and_then(Value::as_str).unwrap_or("");
                    let has_tool = namespace
                        .get("tools")
                        .and_then(Value::as_array)
                        .is_some_and(|tools| tools.iter().any(|tool| tool.as_str() == Some("routine_no_update")));
                    has_tool && names_bridge_tool(title, ns_name, "routine_no_update")
                }),
            };
            bool_result(result)
        }
        "ownReplyStep" => {
            let kind = field_str(&request, "kind").ok_or_else(|| "invalidRequest".to_string())?;
            let status = field_opt_str(&request, "status").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if kind == "tool_call_update" {
                if status == Some("completed") || status == Some("failed") { "reported" } else { "" }
            } else if matches!(kind, "agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "plan") {
                "open"
            } else {
                ""
            };
            string_result(result.to_string())
        }
        "openReply" => {
            let hidden = field_bool(&request, "hidden").ok_or_else(|| "invalidRequest".to_string())?;
            let hidden_id = field_opt_str(&request, "hiddenId").ok_or_else(|| "invalidRequest".to_string())?;
            let has_text = field_bool(&request, "hasText").ok_or_else(|| "invalidRequest".to_string())?;
            let text_id = field_opt_str(&request, "textId").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if hidden {
                hidden_id.unwrap_or("")
            } else if has_text {
                text_id.unwrap_or("")
            } else {
                ""
            };
            string_result(result.to_string())
        }
        "answersSteer" => {
            let equal_ids = field_bool(&request, "equalIds").ok_or_else(|| "invalidRequest".to_string())?;
            let sdk_failure_null = field_bool(&request, "sdkFailureNull").ok_or_else(|| "invalidRequest".to_string())?;
            let text_tool_call_null = field_bool(&request, "textToolCallNull").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(equal_ids && sdk_failure_null && text_tool_call_null)
        }
        "ownQuiet" => {
            let idle_ms = field_number(&request, "idleMs").ok_or_else(|| "invalidRequest".to_string())?;
            let waiting = field_number(&request, "waiting").ok_or_else(|| "invalidRequest".to_string())?;
            let quiet_ms = field_number(&request, "quietMs").ok_or_else(|| "invalidRequest".to_string())?;
            let all_execute = field_bool(&request, "allExecute").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(waiting <= 0.0 && idle_ms >= quiet_ms && all_execute)
        }
        "printableInput" => {
            let is_string = field_bool(&request, "isString").ok_or_else(|| "invalidRequest".to_string())?;
            let string_value = field_opt_str(&request, "stringValue").ok_or_else(|| "invalidRequest".to_string())?;
            let is_nullish = field_bool(&request, "isNullish").ok_or_else(|| "invalidRequest".to_string())?;
            let stringified = field_opt_str(&request, "stringified").ok_or_else(|| "invalidRequest".to_string())?;
            let fallback = field_str(&request, "fallback").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if is_string {
                format!("v:{}", string_value.unwrap_or(""))
            } else if is_nullish {
                "n:".to_string()
            } else if let Some(json) = stringified {
                format!("v:{json}")
            } else {
                format!("v:{fallback}")
            };
            string_result(result)
        }
        "dynamicToolResult" => {
            let value = request.get("value").cloned().ok_or_else(|| "invalidRequest".to_string())?;
            let result = dynamic_tool_result(&value);
            bool_result(result)
        }
        "sessionNotFound" => {
            let is_request_error = field_bool(&request, "isRequestError").ok_or_else(|| "invalidRequest".to_string())?;
            let flavored = match request.get("flavored") {
                Some(Value::Bool(flag)) => Some(*flag),
                _ => None,
            };
            let code = request.get("code").and_then(Value::as_f64);
            let data_session_id = field_opt_str(&request, "dataSessionId").ok_or_else(|| "invalidRequest".to_string())?;
            let data_uri = field_opt_str(&request, "dataUri").ok_or_else(|| "invalidRequest".to_string())?;
            let message_includes = field_bool(&request, "messageIncludes").ok_or_else(|| "invalidRequest".to_string())?;
            let session_id = field_str(&request, "sessionId").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if !is_request_error {
                false
            } else if let Some(flag) = flavored {
                flag
            } else if code != Some(-32002.0) {
                false
            } else {
                data_session_id == Some(session_id) || data_uri == Some(session_id) || message_includes
            };
            bool_result(result)
        }
        "shownText" => {
            let mut tail = request
                .get("tail")
                .and_then(Value::as_object)
                .cloned()
                .ok_or_else(|| "invalidRequest".to_string())?;
            let kind = field_str(&request, "kind").ok_or_else(|| "invalidRequest".to_string())?;
            let content_type = field_str(&request, "contentType").ok_or_else(|| "invalidRequest".to_string())?;
            let content_text = field_opt_str(&request, "contentText").ok_or_else(|| "invalidRequest".to_string())?;
            if content_type == "text" {
                if kind == "agent_message_chunk" {
                    let current = tail.get("text").and_then(Value::as_str).unwrap_or("").to_string();
                    tail.insert("text".to_string(), Value::String(format!("{current}{}", content_text.unwrap_or(""))));
                } else if kind == "agent_thought_chunk" {
                    let current = tail.get("thought").and_then(Value::as_str).unwrap_or("").to_string();
                    tail.insert("thought".to_string(), Value::String(format!("{current}{}", content_text.unwrap_or(""))));
                }
            }
            string_result(Value::Object(tail).to_string())
        }
        "loadedMessageIds" => {
            let raw_items = request.get("items").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut ids = replay::LoadedIds::default();
            let values: Vec<Value> = raw_items.iter().map(|item| {
                Value::from(ids.next(
                    item["isTool"] == true,
                    field_str(item, "key"),
                    item["isChunk"] == true && field_str(item, "messageId").is_none(),
                ))
            }).collect();
            let mut result = Map::new();
            result.insert("value".to_string(), Value::Array(values));
            Ok(Value::Object(result))
        }
        "failureCause" => {
            let flavored = field_opt_str(&request, "flavored").ok_or_else(|| "invalidRequest".to_string())?;
            let error_string = field_opt_str(&request, "errorString").ok_or_else(|| "invalidRequest".to_string())?;
            let cause = field_str(&request, "cause").ok_or_else(|| "invalidRequest".to_string())?;
            let is_process_exit = field_bool(&request, "isProcessExit").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match flavored {
                Some(value) => value.to_string(),
                None => match error_string {
                    Some("max_tokens") | Some("max_turn_requests") => "turn_limit".to_string(),
                    Some("refusal") => "content_blocked".to_string(),
                    _ => {
                        if cause == "unknown" && is_process_exit {
                            "provider_exited".to_string()
                        } else {
                            cause.to_string()
                        }
                    }
                },
            };
            string_result(result)
        }
        _ => client::run(op, &request),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_acp_helpers_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_acp_helpers_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return -1;
    }
    let caught = std::panic::catch_unwind(|| -> Result<String, String> {
        let text = unsafe { CStr::from_ptr(request) }.to_str().map_err(|_| "invalidRequest".to_string())?;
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
    let bytes = answer.as_bytes();
    if bytes.len() + 1 > out_len {
        return 2;
    }
    let target = unsafe { std::slice::from_raw_parts_mut(out as *mut u8, out_len) };
    target[..bytes.len()].copy_from_slice(bytes);
    target[bytes.len()] = 0;
    0
}
