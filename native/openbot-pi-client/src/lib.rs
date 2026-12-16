use serde_json::{Map, Value, json};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn pc_invalid() -> String {
    "invalidRequest".to_string()
}

fn pc_value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn pc_text<'a>(record: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    record.get(key).and_then(Value::as_str)
}

fn pc_flag(record: &Map<String, Value>, key: &str) -> bool {
    record.get(key) == Some(&Value::Bool(true))
}

fn pc_number(record: &Map<String, Value>, key: &str) -> Option<f64> {
    record.get(key).and_then(Value::as_f64)
}

fn pc_record<'a>(record: &'a Map<String, Value>, key: &str) -> Option<&'a Map<String, Value>> {
    record.get(key).and_then(Value::as_object)
}

fn pc_array<'a>(record: &'a Map<String, Value>, key: &str) -> &'a [Value] {
    match record.get(key) {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

fn pc_get_string<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.as_object()?.get(key)?.as_str()
}

fn pc_get_record<'a>(value: &'a Value, key: &str) -> Option<&'a Map<String, Value>> {
    value.as_object()?.get(key)?.as_object()
}

fn pc_get_array<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    match value.as_object().and_then(|record| record.get(key)) {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

fn pc_js_number_string(number: f64) -> String {
    if number.is_finite() && number.fract() == 0.0 && number.abs() < 9_007_199_254_740_992.0 {
        return format!("{}", number as i64);
    }
    serde_json::Number::from_f64(number)
        .map(|value| value.to_string())
        .unwrap_or_else(|| "null".to_string())
}

fn pc_number_value(number: f64) -> Value {
    if number.is_finite() && number.fract() == 0.0 && number.abs() < 9_007_199_254_740_992.0 {
        return Value::from(number as i64);
    }
    serde_json::Number::from_f64(number)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

fn pc_js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_string(),
        Some(Value::Null) => "null".to_string(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| {
                if item.is_null() {
                    String::new()
                } else {
                    pc_js_string(Some(item))
                }
            })
            .collect::<Vec<String>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".to_string(),
    }
}

fn pc_js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|text| text != 0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn pc_js_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other => pc_js_string(Some(other)),
    }
}

fn pc_op_record_prefix(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| pc_flag(&record, key);
    let record_type = pc_text(&record, "recordType").unwrap_or("");
    let mut out = Map::new();
    if record_type == "extension_ui_request" {
        out.insert("code".to_string(), Value::String("uiRequest".to_string()));
        out.insert("noteCompaction".to_string(), Value::Bool(false));
        out.insert("holdRecord".to_string(), Value::Bool(false));
        out.insert("openTurn".to_string(), Value::Bool(false));
    } else if flag("heldRecordsPresent") {
        out.insert("code".to_string(), Value::String("heldPush".to_string()));
        out.insert("noteCompaction".to_string(), Value::Bool(false));
        out.insert("holdRecord".to_string(), Value::Bool(false));
        out.insert("openTurn".to_string(), Value::Bool(false));
    } else {
        let note_compaction = record_type == "compaction_end";
        let agent_start = record_type == "agent_start"
            && !flag("profileGenerationPresent")
            && flag("threadRegistered");
        let hold_record = agent_start && flag("turnPresent") && flag("turnFinishing");
        let open_turn = agent_start && !flag("turnPresent");
        out.insert("code".to_string(), Value::String("proceed".to_string()));
        out.insert("noteCompaction".to_string(), Value::Bool(note_compaction));
        out.insert("holdRecord".to_string(), Value::Bool(hold_record));
        out.insert("openTurn".to_string(), Value::Bool(open_turn));
    }
    pc_value_result(Value::Object(out))
}

fn pc_op_open_turn_fields(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let text = |key: &str| pc_text(&record, key).unwrap_or("").to_string();
    let flag = |key: &str| pc_flag(&record, key);
    let started_at = pc_number(&record, "startedAtSeconds").unwrap_or(0.0);
    let last_activity = pc_number(&record, "lastActivityMs").unwrap_or(0.0);
    let mut turn = Map::new();
    turn.insert("id".to_string(), Value::String(text("id")));
    turn.insert("startedAt".to_string(), pc_number_value(started_at));
    turn.insert("messageIndex".to_string(), Value::from(0));
    turn.insert("items".to_string(), Value::Object(Map::new()));
    turn.insert("stopped".to_string(), Value::Bool(false));
    turn.insert("failure".to_string(), Value::Null);
    turn.insert("failureCause".to_string(), Value::Null);
    turn.insert("finishing".to_string(), Value::Bool(false));
    turn.insert("lastActivityAt".to_string(), pc_number_value(last_activity));
    turn.insert("openTools".to_string(), Value::Array(Vec::new()));
    turn.insert("waitingOnUser".to_string(), Value::from(0));
    turn.insert("compacting".to_string(), Value::Bool(false));
    turn.insert("stalled".to_string(), Value::Null);
    turn.insert("unprompted".to_string(), Value::Bool(flag("unprompted")));
    let mut out = Map::new();
    out.insert("turn".to_string(), Value::Object(turn));
    pc_value_result(Value::Object(out))
}

fn pc_op_notify_safe_params(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let method = pc_text(&record, "method").unwrap_or("");
    let raw = method == "openbot/usage"
        || method == "thread/tokenUsage/updated"
        || method == "turn/started"
        || method == "turn/completed";
    let mut out = Map::new();
    out.insert(
        "code".to_string(),
        Value::String(if raw { "rawParams" } else { "safeParams" }.to_string()),
    );
    pc_value_result(Value::Object(out))
}

fn pc_shell_command(tool: Option<&str>, args: Option<&Value>, limit: usize) -> Option<String> {
    if !matches!(tool, Some("bash") | Some("powershell")) {
        return None;
    }
    let command = args
        .and_then(Value::as_object)
        .and_then(|record| record.get("command"))
        .and_then(Value::as_str)?;
    if command.is_empty() {
        return None;
    }
    Some(command.chars().take(limit).collect())
}

fn pc_pi_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter_map(|block| {
                let record = block.as_object()?;
                if record.get("type").and_then(Value::as_str) != Some("text") {
                    return None;
                }
                record.get("text").and_then(Value::as_str).map(str::to_string)
            })
            .collect::<Vec<String>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn pc_assistant_items(message: &Map<String, Value>, id: &str) -> Vec<Value> {
    let content = pc_array(message, "content");
    let step = pc_text(message, "stopReason") == Some("toolUse")
        || content
            .iter()
            .any(|block| {
                block
                    .as_object()
                    .and_then(|record| record.get("type"))
                    .and_then(Value::as_str)
                    == Some("toolCall")
            });
    let limit = 100_000usize;
    let mut items = Vec::new();
    for (index, block) in content.iter().enumerate() {
        let Some(record) = block.as_object() else {
            continue;
        };
        match record.get("type").and_then(Value::as_str).unwrap_or("") {
            "text" => {
                if let Some(text) = record.get("text").and_then(Value::as_str) {
                    let mut item = Map::new();
                    item.insert("id".to_string(), Value::String(format!("{id}:text:{index}")));
                    item.insert("type".to_string(), Value::String("agentMessage".to_string()));
                    item.insert("text".to_string(), Value::String(text.to_string()));
                    item.insert(
                        "phase".to_string(),
                        Value::String(if step { "commentary" } else { "final_answer" }.to_string()),
                    );
                    items.push(Value::Object(item));
                }
            }
            "thinking" => {
                if let Some(thinking) = record.get("thinking").and_then(Value::as_str) {
                    let mut item = Map::new();
                    item.insert(
                        "id".to_string(),
                        Value::String(format!("{id}:thinking:{index}")),
                    );
                    item.insert("type".to_string(), Value::String("reasoning".to_string()));
                    item.insert("text".to_string(), Value::String(thinking.to_string()));
                    item.insert(
                        "summary".to_string(),
                        Value::Array(vec![Value::String(thinking.to_string())]),
                    );
                    items.push(Value::Object(item));
                }
            }
            "toolCall" => {
                let tool = record.get("name").and_then(Value::as_str);
                let arguments = record.get("arguments");
                let item_id = record
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("{id}:tool:{index}"));
                let mut item = Map::new();
                item.insert("id".to_string(), Value::String(item_id));
                item.insert("type".to_string(), Value::String("dynamicToolCall".to_string()));
                item.insert(
                    "tool".to_string(),
                    tool.map(|text| Value::String(text.to_string())).unwrap_or(Value::Null),
                );
                if let Some(arguments) = arguments {
                    item.insert("arguments".to_string(), arguments.clone());
                }
                if let Some(command) = pc_shell_command(tool, arguments, limit) {
                    item.insert("command".to_string(), Value::String(command));
                }
                item.insert("status".to_string(), Value::String("inProgress".to_string()));
                items.push(Value::Object(item));
            }
            _ => {}
        }
    }
    items
}

fn pc_record_base() -> Map<String, Value> {
    let mut out = Map::new();
    for key in [
        "uiRequest",
        "heldPush",
        "noteCompaction",
        "holdRecord",
        "openTurn",
        "applied",
    ] {
        out.insert(key.to_string(), Value::Bool(false));
    }
    out.insert("updates".to_string(), Value::Object(Map::new()));
    out.insert("steps".to_string(), Value::Array(Vec::new()));
    out.insert("finish".to_string(), Value::Null);
    out
}

fn pc_item_set_step(id: String, item: Value) -> Value {
    let mut step = Map::new();
    step.insert("kind".to_string(), Value::String("itemSet".to_string()));
    step.insert("id".to_string(), Value::String(id));
    step.insert("item".to_string(), item);
    Value::Object(step)
}

fn pc_notify_step(method: &str, params: Value, file_paths: bool) -> Value {
    let mut step = Map::new();
    step.insert("kind".to_string(), Value::String("notify".to_string()));
    step.insert("method".to_string(), Value::String(method.to_string()));
    step.insert("params".to_string(), params);
    if file_paths {
        step.insert("filePaths".to_string(), Value::Bool(true));
    }
    Value::Object(step)
}

fn pc_record_apply(request: &Value) -> Result<Value, String> {
    let request_record = request.as_object().ok_or_else(pc_invalid)?;
    let record = request_record
        .get("record")
        .and_then(Value::as_object)
        .ok_or_else(pc_invalid)?;
    let record_type = pc_text(record, "type").unwrap_or("");
    let held_records_present = pc_flag(request_record, "heldRecordsPresent");
    let profile_generation = pc_flag(request_record, "profileGeneration");
    let thread_registered = pc_flag(request_record, "threadRegistered");
    let turn = request_record.get("turn").and_then(Value::as_object);
    let turn_present = turn.is_some();
    let turn_finishing = turn.is_some_and(|value| pc_flag(value, "finishing"));

    let mut out = pc_record_base();
    if record_type == "extension_ui_request" {
        out.insert("uiRequest".to_string(), Value::Bool(true));
        return pc_value_result(Value::Object(out));
    }
    if held_records_present {
        out.insert("heldPush".to_string(), Value::Bool(true));
        return pc_value_result(Value::Object(out));
    }
    if record_type == "compaction_end" {
        out.insert("noteCompaction".to_string(), Value::Bool(true));
    }
    let starting = record_type == "agent_start" && !profile_generation && thread_registered;
    if starting && turn_finishing {
        out.insert("holdRecord".to_string(), Value::Bool(true));
        return pc_value_result(Value::Object(out));
    }
    if starting && !turn_present {
        out.insert("openTurn".to_string(), Value::Bool(true));
        return pc_value_result(Value::Object(out));
    }
    let Some(turn) = turn else {
        return pc_value_result(Value::Object(out));
    };
    if turn_finishing {
        return pc_value_result(Value::Object(out));
    }
    out.insert("applied".to_string(), Value::Bool(true));

    let turn_id = pc_text(turn, "id").unwrap_or("").to_string();
    let mut message_index = pc_number(turn, "messageIndex").unwrap_or(0.0);
    let items = turn.get("items").and_then(Value::as_object);
    let mut updates = Map::new();
    let mut steps: Vec<Value> = Vec::new();
    let mut finish: Option<Value> = None;

    match record_type {
        "agent_settled" => {
            let stalled = turn.get("stalled").cloned().unwrap_or(Value::Null);
            let failure_field = turn.get("failure").cloned().unwrap_or(Value::Null);
            let failure = if stalled.is_null() {
                failure_field
            } else {
                stalled.clone()
            };
            let stalled_bool = pc_js_truthy(&stalled);
            let stopped = pc_flag(turn, "stopped");
            let failure_bool = pc_js_truthy(&failure);
            let status = if stalled_bool || (!stopped && failure_bool) {
                "failed"
            } else if stopped {
                "interrupted"
            } else {
                "completed"
            };
            let cause = if stalled_bool {
                Value::String("stalled".to_string())
            } else {
                match turn.get("failureCause") {
                    Some(Value::Null) | None => Value::Null,
                    Some(value) => value.clone(),
                }
            };
            let mut finish_record = Map::new();
            finish_record.insert("status".to_string(), Value::String(status.to_string()));
            finish_record.insert("failure".to_string(), failure);
            finish_record.insert("causeCode".to_string(), cause);
            finish = Some(Value::Object(finish_record));
        }
        "compaction_start" | "compaction_end" => {
            updates.insert(
                "compacting".to_string(),
                Value::Bool(record_type == "compaction_start"),
            );
        }
        "message_update" => {
            let update = pc_record(record, "assistantMessageEvent");
            let kind = update.and_then(|value| pc_text(value, "type")).unwrap_or("");
            if kind == "text_delta" || kind == "thinking_delta" {
                let delta = update.and_then(|value| pc_text(value, "delta")).unwrap_or("").to_string();
                let index_value = update
                    .and_then(|value| value.get("contentIndex"))
                    .filter(|value| value.is_number())
                    .cloned()
                    .unwrap_or(Value::from(0));
                let index_text = match &index_value {
                    Value::Number(number) => number.as_f64().map(pc_js_number_string).unwrap_or_default(),
                    _ => "0".to_string(),
                };
                let suffix = if kind == "text_delta" { "text" } else { "thinking" };
                let id = format!(
                    "{turn_id}:message:{}:{suffix}:{index_text}",
                    pc_js_number_string(message_index)
                );
                let existing = items
                    .and_then(|map| map.get(&id))
                    .and_then(Value::as_object)
                    .cloned();
                let existed = existing.is_some();
                let mut item = existing.unwrap_or_else(|| {
                    let mut created = Map::new();
                    created.insert("id".to_string(), Value::String(id.clone()));
                    if kind == "text_delta" {
                        created.insert("type".to_string(), Value::String("agentMessage".to_string()));
                        created.insert("phase".to_string(), Value::String("commentary".to_string()));
                    } else {
                        created.insert("type".to_string(), Value::String("reasoning".to_string()));
                    }
                    created.insert("text".to_string(), Value::String(String::new()));
                    created
                });
                if !existed {
                    let mut params = Map::new();
                    params.insert("item".to_string(), Value::Object(item.clone()));
                    steps.push(pc_notify_step("item/started", Value::Object(params), false));
                }
                let current_text = match item.get("text") {
                    Some(value) => pc_js_text(value),
                    None => String::new(),
                };
                item.insert("text".to_string(), Value::String(format!("{current_text}{delta}")));
                steps.push(pc_item_set_step(id.clone(), Value::Object(item)));
                let method = if kind == "text_delta" {
                    "item/agentMessage/delta"
                } else {
                    "item/reasoning/summaryTextDelta"
                };
                let mut params = Map::new();
                params.insert("itemId".to_string(), Value::String(id));
                params.insert("delta".to_string(), Value::String(delta));
                params.insert("summaryIndex".to_string(), Value::from(0));
                steps.push(pc_notify_step(method, Value::Object(params), false));
            }
        }
        "message_end" => {
            let message = pc_record(record, "message");
            if message.and_then(|value| pc_text(value, "role")) == Some("assistant") {
                let message = message.unwrap();
                let usage = pc_record(message, "usage");
                let written = usage.and_then(|value| pc_number(value, "cacheWrite")).unwrap_or(0.0);
                let written_for_hour = usage
                    .and_then(|value| pc_number(value, "cacheWrite1h"))
                    .unwrap_or(0.0);
                if written > 0.0 {
                    let mut ttl_step = Map::new();
                    ttl_step.insert("kind".to_string(), Value::String("cacheTtl".to_string()));
                    if written_for_hour >= written {
                        ttl_step.insert("action".to_string(), Value::String("set".to_string()));
                        ttl_step.insert("value".to_string(), Value::from(3_600_000));
                    } else {
                        ttl_step.insert("action".to_string(), Value::String("delete".to_string()));
                    }
                    steps.push(Value::Object(ttl_step));
                }
                let id = format!("{turn_id}:message:{}", pc_js_number_string(message_index));
                message_index += 1.0;
                updates.insert("messageIndex".to_string(), pc_number_value(message_index));
                let mut delete_step = Map::new();
                delete_step.insert(
                    "kind".to_string(),
                    Value::String("itemDeletePrefix".to_string()),
                );
                delete_step.insert("prefix".to_string(), Value::String(format!("{id}:")));
                steps.push(Value::Object(delete_step));
                let stop = pc_text(message, "stopReason");
                let tools_will_run = stop != Some("error") && stop != Some("aborted");
                for item in pc_assistant_items(message, &id) {
                    if let Some(item_id) = item.get("id").and_then(Value::as_str)
                        && !item_id.is_empty()
                    {
                        steps.push(pc_item_set_step(item_id.to_string(), item.clone()));
                    }
                    if tools_will_run && item.get("type").and_then(Value::as_str) == Some("dynamicToolCall") {
                        continue;
                    }
                    let mut params = Map::new();
                    params.insert("item".to_string(), item);
                    steps.push(pc_notify_step("item/completed", Value::Object(params), false));
                }
                out.insert(
                    "stop".to_string(),
                    stop.map(|text| Value::String(text.to_string())).unwrap_or(Value::Null),
                );
                out.insert(
                    "errorMessage".to_string(),
                    message
                        .get("errorMessage")
                        .and_then(Value::as_str)
                        .map(|text| Value::String(text.to_string()))
                        .unwrap_or(Value::Null),
                );
            }
        }
        "tool_execution_start" | "tool_execution_end" => {
            let id = pc_text(record, "toolCallId").filter(|value| !value.is_empty());
            if let Some(id) = id {
                let done = record_type == "tool_execution_end";
                let mut tool_step = Map::new();
                tool_step.insert("kind".to_string(), Value::String("openTool".to_string()));
                tool_step.insert(
                    "action".to_string(),
                    Value::String(if done { "delete" } else { "add" }.to_string()),
                );
                tool_step.insert("id".to_string(), Value::String(id.to_string()));
                steps.push(Value::Object(tool_step));
                let tool = pc_text(record, "toolName");
                let existing = items.and_then(|map| map.get(id)).and_then(Value::as_object);
                let arguments = record
                    .get("args")
                    .filter(|value| !value.is_null())
                    .cloned()
                    .or_else(|| existing.and_then(|value| value.get("arguments").cloned()));
                let mut item = existing.cloned().unwrap_or_default();
                item.insert("id".to_string(), Value::String(id.to_string()));
                item.insert("type".to_string(), Value::String("dynamicToolCall".to_string()));
                item.insert(
                    "tool".to_string(),
                    tool.map(|text| Value::String(text.to_string())).unwrap_or(Value::Null),
                );
                if let Some(arguments) = arguments.clone() {
                    item.insert("arguments".to_string(), arguments);
                }
                if let Some(command) = pc_shell_command(tool, arguments.as_ref(), 100_000) {
                    item.insert("command".to_string(), Value::String(command));
                }
                let status = if done {
                    if record.get("isError") == Some(&Value::Bool(true)) {
                        "failed"
                    } else {
                        "completed"
                    }
                } else {
                    "inProgress"
                };
                item.insert("status".to_string(), Value::String(status.to_string()));
                if done {
                    let text = pc_record(record, "result")
                        .and_then(|value| value.get("content"))
                        .map(|content| pc_pi_text(Some(content)))
                        .unwrap_or_default();
                    item.insert(
                        "contentItems".to_string(),
                        json!([{ "type": "inputText", "text": text }]),
                    );
                }
                let item = Value::Object(item);
                steps.push(pc_item_set_step(id.to_string(), item.clone()));
                let mut params = Map::new();
                params.insert("item".to_string(), item);
                steps.push(pc_notify_step(
                    if done { "item/completed" } else { "item/started" },
                    Value::Object(params),
                    true,
                ));
            }
        }
        _ => {}
    }

    out.insert("updates".to_string(), Value::Object(updates));
    out.insert("steps".to_string(), Value::Array(steps));
    out.insert("finish".to_string(), finish.unwrap_or(Value::Null));
    pc_value_result(Value::Object(out))
}

fn pc_complete_unended(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let turn_id = pc_text(record, "turnId").unwrap_or("");
    let message_index = pc_number(record, "messageIndex").unwrap_or(0.0);
    let prefix = format!("{turn_id}:message:{}:", pc_js_number_string(message_index));
    let items = record.get("items").and_then(Value::as_object);
    let mut completed = Vec::new();
    if let Some(items) = items {
        for (id, item) in items {
            if !id.starts_with(&prefix) {
                continue;
            }
            let Some(entry) = item.as_object() else {
                continue;
            };
            if entry.get("type").and_then(Value::as_str) != Some("agentMessage") {
                continue;
            }
            let Some(text) = entry.get("text").and_then(Value::as_str) else {
                continue;
            };
            if text.trim().is_empty() {
                continue;
            }
            let mut answer = entry.clone();
            answer.insert("phase".to_string(), Value::String("final_answer".to_string()));
            completed.push(json!({ "id": id, "item": Value::Object(answer) }));
        }
    }
    pc_value_result(Value::Array(completed))
}

fn pc_stats_payload(request: &Value) -> Result<Value, String> {
    let stats = request.get("stats");
    let mut out = Map::new();
    out.insert("contextUsage".to_string(), Value::Null);
    out.insert("usage".to_string(), Value::Null);
    out.insert("contextShare".to_string(), Value::Null);
    let Some(stats) = stats.and_then(Value::as_object) else {
        return pc_value_result(Value::Object(out));
    };
    let context_usage = stats.get("contextUsage").and_then(Value::as_object);
    let context_tokens = context_usage
        .and_then(|value| pc_number(value, "tokens"))
        .filter(|value| value.is_finite() && *value >= 0.0);
    let context_window = context_usage
        .and_then(|value| pc_number(value, "contextWindow"))
        .filter(|value| value.is_finite() && *value > 0.0);
    if let (Some(tokens), Some(window)) = (context_tokens, context_window) {
        let params = json!({
            "tokenUsage": {
                "last": { "totalTokens": pc_number_value(tokens) },
                "modelContextWindow": pc_number_value(window),
                "estimated": true
            }
        });
        out.insert("contextUsage".to_string(), params);
        out.insert("contextShare".to_string(), pc_number_value(tokens / window));
    }
    let tokens = stats.get("tokens").and_then(Value::as_object);
    let token_values = tokens.and_then(|value| {
        let input = pc_number(value, "input")?;
        let output = pc_number(value, "output")?;
        let cache_read = pc_number(value, "cacheRead")?;
        let cache_write = pc_number(value, "cacheWrite")?;
        if [input, output, cache_read, cache_write].iter().any(|item| !item.is_finite()) {
            return None;
        }
        Some((input, output, cache_read, cache_write))
    });
    if let Some((input, output, cache_read, cache_write)) = token_values {
        let mut usage = Map::new();
        usage.insert("usage".to_string(), json!({
            "inputTokens": pc_number_value(input + cache_read + cache_write),
            "outputTokens": pc_number_value(output),
            "cachedReadTokens": pc_number_value(cache_read),
            "cachedWriteTokens": pc_number_value(cache_write),
        }));
        if let Some(cost) = stats
            .get("cost")
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite() && *value >= 0.0)
        {
            usage.insert("cost".to_string(), pc_number_value(cost));
        }
        out.insert("usage".to_string(), Value::Object(usage));
    }
    pc_value_result(Value::Object(out))
}

fn pc_base64_value(byte: u8) -> Option<u32> {
    match byte {
        b'A'..=b'Z' => Some((byte - b'A') as u32),
        b'a'..=b'z' => Some((byte - b'a' + 26) as u32),
        b'0'..=b'9' => Some((byte - b'0' + 52) as u32),
        b'-' | b'+' => Some(62),
        b'_' | b'/' => Some(63),
        _ => None,
    }
}

fn pc_base64_decode(text: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits = 0u32;
    for byte in text.bytes() {
        let Some(value) = pc_base64_value(byte) else {
            continue;
        };
        buffer = (buffer << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    out
}

fn pc_provider_model_value(model: &str) -> Result<String, String> {
    match model.strip_prefix("b64:") {
        Some(payload) => String::from_utf8(pc_base64_decode(payload)).map_err(|_| pc_invalid()),
        None => Ok(model.to_string()),
    }
}

fn pc_model_selection(provider: &str, model: &str) -> Result<Option<Map<String, Value>>, String> {
    let full_value = pc_provider_model_value(model)?;
    let separator = model.find('/');
    let after_value = match separator {
        Some(index) if index >= 1 => pc_provider_model_value(&model[index + 1..])?,
        _ => String::new(),
    };
    if provider != "pi" {
        let mut selection = Map::new();
        selection.insert("provider".to_string(), Value::String(provider.to_string()));
        selection.insert("modelId".to_string(), Value::String(full_value));
        return Ok(Some(selection));
    }
    match separator {
        Some(index) if index >= 1 => {
            let mut selection = Map::new();
            selection.insert(
                "provider".to_string(),
                Value::String(model[..index].to_string()),
            );
            selection.insert("modelId".to_string(), Value::String(after_value));
            Ok(Some(selection))
        }
        _ => Ok(None),
    }
}

fn pc_op_model_selection(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let provider = pc_text(record, "provider").unwrap_or("");
    let model = pc_text(record, "model").unwrap_or("");
    let selection = pc_model_selection(provider, model)?;
    pc_value_result(selection.map(Value::Object).unwrap_or(Value::Null))
}

fn pc_configure_plan(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let provider = pc_text(record, "provider").unwrap_or("");
    let params = record.get("params").and_then(Value::as_object);
    let model = params.and_then(|value| pc_text(value, "model")).filter(|value| !value.is_empty());
    let selection = match model {
        Some(model) => pc_model_selection(provider, model)?,
        None => None,
    };
    let mut commands = Vec::new();
    let mut invalid_model = false;
    if model.is_some() {
        match &selection {
            Some(value) => {
                let mut command = Map::new();
                command.insert("type".to_string(), Value::String("set_model".to_string()));
                command.insert(
                    "provider".to_string(),
                    value.get("provider").cloned().unwrap_or(Value::Null),
                );
                command.insert(
                    "modelId".to_string(),
                    value.get("modelId").cloned().unwrap_or(Value::Null),
                );
                commands.push(Value::Object(command));
            }
            None => invalid_model = true,
        }
    }
    if !invalid_model {
        let effort = params
            .and_then(|value| pc_text(value, "effort"))
            .or_else(|| params.and_then(|value| pc_text(value, "reasoningEffort")));
        if let Some(effort) = effort.filter(|value| !value.is_empty()) {
            let mut command = Map::new();
            command.insert(
                "type".to_string(),
                Value::String("set_thinking_level".to_string()),
            );
            command.insert(
                "level".to_string(),
                Value::String(if effort == "none" { "off" } else { effort }.to_string()),
            );
            commands.push(Value::Object(command));
        }
    }
    let mut out = Map::new();
    out.insert("invalidModel".to_string(), Value::Bool(invalid_model));
    out.insert(
        "selection".to_string(),
        selection.map(Value::Object).unwrap_or(Value::Null),
    );
    out.insert("commands".to_string(), Value::Array(commands));
    pc_value_result(Value::Object(out))
}

fn pc_model_known(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let provider = pc_text(record, "provider").unwrap_or("");
    let model_id = pc_text(record, "modelId").unwrap_or("");
    let listed = record.get("listed").cloned().unwrap_or(Value::Null);
    let known = pc_get_array(&listed, "models").iter().any(|item| {
        pc_get_string(item, "provider") == Some(provider)
            && pc_get_string(item, "id") == Some(model_id)
    });
    pc_value_result(Value::Bool(known))
}

fn pc_ui_plan(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let ui = record.get("record").and_then(Value::as_object);
    let Some(ui) = ui else {
        return pc_value_result(json!({ "action": "noop" }));
    };
    let id = pc_text(ui, "id").filter(|value| !value.is_empty());
    let method = pc_text(ui, "method").filter(|value| !value.is_empty());
    let Some(id) = id else {
        return pc_value_result(json!({ "action": "noop" }));
    };
    let Some(method) = method else {
        return pc_value_result(json!({ "action": "noop" }));
    };
    if !["confirm", "select", "input", "editor"].contains(&method) {
        return pc_value_result(json!({ "action": "noop" }));
    }
    if pc_flag(record, "profileGeneration") {
        return pc_value_result(json!({ "action": "cancel", "id": id }));
    }
    let options: Vec<Value> = if method == "confirm" {
        vec![
            Value::String(pc_text(record, "confirmLabel").unwrap_or("").to_string()),
            Value::String(pc_text(record, "cancelLabel").unwrap_or("").to_string()),
        ]
    } else {
        pc_array(ui, "options")
            .iter()
            .filter_map(Value::as_str)
            .map(|value| Value::String(value.to_string()))
            .collect()
    };
    let question = match pc_text(ui, "message") {
        Some(value) => value.to_string(),
        None => match pc_text(ui, "title") {
            Some(value) => value.to_string(),
            None => "Pi".to_string(),
        },
    };
    pc_value_result(json!({
        "action": "ask",
        "id": id,
        "method": method,
        "options": options,
        "question": question
    }))
}

fn pc_ui_answer(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let id = pc_text(record, "id").unwrap_or("");
    let method = pc_text(record, "method").unwrap_or("");
    let confirm = pc_text(record, "confirm").unwrap_or("");
    let result = record.get("result").cloned().unwrap_or(Value::Null);
    let answer = pc_get_record(&result, "answers")
        .and_then(|answers| answers.get(id))
        .and_then(Value::as_object)
        .and_then(|entry| entry.get("answers"))
        .and_then(Value::as_array)
        .and_then(|answers| answers.iter().find_map(Value::as_str));
    let mut response = Map::new();
    response.insert(
        "type".to_string(),
        Value::String("extension_ui_response".to_string()),
    );
    response.insert("id".to_string(), Value::String(id.to_string()));
    match answer {
        None => {
            response.insert("cancelled".to_string(), Value::Bool(true));
        }
        Some(answer) if method == "confirm" => {
            response.insert("confirmed".to_string(), Value::Bool(answer == confirm));
        }
        Some(answer) => {
            response.insert("value".to_string(), Value::String(answer.to_string()));
        }
    }
    pc_value_result(Value::Object(response))
}

fn pc_auto_cancel_ui(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let ui = record.get("record").and_then(Value::as_object);
    let Some(ui) = ui else {
        return pc_value_result(Value::Null);
    };
    if ui.get("type").and_then(Value::as_str) != Some("extension_ui_request") {
        return pc_value_result(Value::Null);
    }
    let Some(id) = ui.get("id").and_then(Value::as_str) else {
        return pc_value_result(Value::Null);
    };
    let method = pc_js_string(ui.get("method"));
    if !["confirm", "select", "input", "editor"].contains(&method.as_str()) {
        return pc_value_result(Value::Null);
    }
    pc_value_result(json!({
        "type": "extension_ui_response",
        "id": id,
        "cancelled": true
    }))
}

fn pc_op_open_args(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let profile_generation = pc_flag(record, "profileGeneration");
    let with_extensions = pc_flag(record, "withExtensions");
    let mut args = Vec::new();
    if pc_flag(record, "startsOnSession")
        && let Some(id) = pc_text(record, "requestedId").filter(|value| !value.is_empty())
    {
        args.push(Value::String("--session".to_string()));
        args.push(Value::String(id.to_string()));
    }
    if let Some(path) = pc_text(record, "keyExtensionPath") {
        args.push(Value::String("--extension".to_string()));
        args.push(Value::String(path.to_string()));
    }
    if profile_generation {
        args.push(Value::String("--no-tools".to_string()));
        if !with_extensions {
            args.push(Value::String("--no-extensions".to_string()));
        }
        args.push(Value::String("--no-mcp".to_string()));
    } else {
        args.push(Value::String("--extension".to_string()));
        args.push(Value::String(
            pc_text(record, "extensionPath").unwrap_or("").to_string(),
        ));
    }
    if !profile_generation {
        for value in pc_array(record, "windowsArgs") {
            if let Some(text) = value.as_str() {
                args.push(Value::String(text.to_string()));
            }
        }
    }
    if let Some(path) = pc_text(record, "instructionsPath") {
        args.push(Value::String("--append-system-prompt".to_string()));
        args.push(Value::String(path.to_string()));
    }
    pc_value_result(Value::Array(args))
}

fn pc_op_environment(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let mut out = Map::new();
    for key in ["processEnv", "cliPath", "extra"] {
        if let Some(source) = record.get(key).and_then(Value::as_object) {
            for (name, value) in source {
                if let Some(text) = value.as_str() {
                    out.insert(name.clone(), Value::String(text.to_string()));
                }
            }
        }
    }
    pc_value_result(Value::Object(out))
}

fn pc_op_stall_plan(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let now = pc_number(record, "nowMs").unwrap_or(0.0);
    let last_activity = pc_number(record, "lastActivityAt").unwrap_or(0.0);
    let open_tools = pc_number(record, "openTools").unwrap_or(0.0);
    let waiting_on_user = pc_number(record, "waitingOnUser").unwrap_or(0.0);
    let compacting = pc_flag(record, "compacting");
    let limit = 600_000.0;
    let silent_for = now - last_activity;
    let busy = open_tools > 0.0 || waiting_on_user > 0.0 || compacting;
    if silent_for < limit || busy {
        let ms = if silent_for < limit {
            limit - silent_for
        } else {
            limit
        };
        return pc_value_result(json!({ "action": "sleep", "ms": pc_number_value(ms) }));
    }
    let turn_id = pc_text(record, "turnId").unwrap_or("");
    pc_value_result(json!({
        "action": "stall",
        "silentFor": pc_number_value(silent_for),
        "diagnostic": format!(
            "Pi sent nothing for {} ms; ending turn {}.",
            pc_js_number_string(silent_for),
            turn_id
        )
    }))
}

fn pc_steering_after_drop(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let message = pc_text(record, "message").unwrap_or("");
    let cleared = record.get("cleared").cloned().unwrap_or(Value::Null);
    let mut steering: Vec<String> = pc_get_array(&cleared, "steering")
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect();
    if let Some(index) = steering.iter().position(|text| text == message) {
        steering.remove(index);
    }
    pc_value_result(Value::Array(
        steering.into_iter().map(Value::String).collect(),
    ))
}

fn pc_compaction_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let no_op = pc_flag(record, "noOp");
    let too_small = pc_flag(record, "tooSmall");
    let share = record.get("share").and_then(Value::as_f64);
    let full = share.is_some_and(|value| value >= 0.8);
    let action = if full && too_small {
        "tooSmall"
    } else if !no_op || full || share.is_none() {
        "fail"
    } else {
        "alreadyCompact"
    };
    pc_value_result(Value::String(action.to_string()))
}

fn pc_prompt_plan(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let params = record.get("params");
    let params_record = params.and_then(Value::as_object);
    let turn_id = params_record
        .and_then(|value| pc_text(value, "clientTurnId"))
        .or_else(|| params_record.and_then(|value| pc_text(value, "clientUserMessageId")))
        .map(|value| Value::String(value.to_string()))
        .unwrap_or(Value::Null);
    let context: Vec<&str> = pc_array(record, "context")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let message = pc_text(record, "message").unwrap_or("");
    let combined = if context.is_empty() {
        message.to_string()
    } else {
        format!("{}\n\n{}", context.join("\n\n"), message)
    };
    pc_value_result(json!({
        "message": combined,
        "turnId": turn_id
    }))
}

fn pc_to_pi_start_timeout(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    pc_value_result(Value::Bool(pc_flag(&record, "isTimeout")))
}

fn pc_parse_windows_path(path: &str) -> (String, Vec<String>) {
    let normalized = path.replace('/', "\\");
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0] == b'\\' && bytes[1] == b'\\' {
        let rest = &normalized[2..];
        let mut parts = rest.split('\\').filter(|part| !part.is_empty());
        let server = parts.next().unwrap_or("");
        let share = parts.next().unwrap_or("");
        let root = if share.is_empty() {
            format!("\\\\{server}")
        } else {
            format!("\\\\{server}\\{share}")
        };
        let segments = parts.filter(|part| !part.is_empty()).map(str::to_string).collect();
        return (root, segments);
    }
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
    {
        return (
            format!("{}:\\", &normalized[..1]),
            normalized[3..]
                .split('\\')
                .filter(|part| !part.is_empty())
                .map(str::to_string)
                .collect(),
        );
    }
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return (
            format!("{}:", &normalized[..1]),
            normalized[2..]
                .split('\\')
                .filter(|part| !part.is_empty())
                .map(str::to_string)
                .collect(),
        );
    }
    if bytes.first() == Some(&b'\\') {
        return (
            "\\".to_string(),
            normalized
                .split('\\')
                .filter(|part| !part.is_empty())
                .map(str::to_string)
                .collect(),
        );
    }
    (String::new(), Vec::new())
}

fn pc_resolve_windows(base: &str, relative: &str, working_directory: &str) -> String {
    let normalized_relative = relative.replace('/', "\\");
    let (base_root, mut segments) = pc_parse_windows_path(base);
    let (base_root, base_segments) = if base_root.is_empty() {
        let (root, segments) = pc_parse_windows_path(working_directory);
        if root.is_empty() {
            ("C:\\".to_string(), Vec::new())
        } else {
            (root, segments)
        }
    } else {
        (base_root, segments.clone())
    };
    segments = base_segments;
    if normalized_relative.is_empty() {
        return pc_format_windows(&base_root, &segments);
    }
    let rel_bytes = normalized_relative.as_bytes();
    if rel_bytes.len() >= 2 && rel_bytes[0] == b'\\' && rel_bytes[1] == b'\\' {
        let (root, rel_segments) = pc_parse_windows_path(&normalized_relative);
        return pc_format_windows(&root, &rel_segments);
    }
    if rel_bytes.len() >= 3
        && rel_bytes[0].is_ascii_alphabetic()
        && rel_bytes[1] == b':'
        && rel_bytes[2] == b'\\'
    {
        let (root, rel_segments) = pc_parse_windows_path(&normalized_relative);
        return pc_format_windows(&root, &rel_segments);
    }
    if rel_bytes.len() >= 2
        && rel_bytes[0].is_ascii_alphabetic()
        && rel_bytes[1] == b':'
    {
        let rel_root = format!("{}:", &normalized_relative[..1]);
        if rel_root.eq_ignore_ascii_case(&base_root[..base_root.len().min(2)]) {
            let mut extra: Vec<String> = normalized_relative[2..]
                .split('\\')
                .filter(|part| !part.is_empty())
                .map(str::to_string)
                .collect();
            for segment in extra.drain(..) {
                pc_push_win_segment(&mut segments, &segment);
            }
            return pc_format_windows(&base_root, &segments);
        }
    }
    let rooted = rel_bytes.first() == Some(&b'\\');
    if rooted {
        let drive_root = if base_root.starts_with("\\\\") {
            base_root.clone()
        } else if base_root.len() >= 2 && base_root.as_bytes()[1] == b':' {
            format!("{}:\\", &base_root[..1])
        } else {
            "\\".to_string()
        };
        let rel_segments: Vec<String> = normalized_relative
            .split('\\')
            .filter(|part| !part.is_empty())
            .map(str::to_string)
            .collect();
        let mut target = rel_segments;
        let mut stack = Vec::new();
        for segment in target.drain(..) {
            pc_push_win_segment(&mut stack, &segment);
        }
        return pc_format_windows(&drive_root, &stack);
    }
    for segment in normalized_relative.split('\\') {
        if !segment.is_empty() {
            pc_push_win_segment(&mut segments, segment);
        }
    }
    pc_format_windows(&base_root, &segments)
}

fn pc_push_win_segment(segments: &mut Vec<String>, segment: &str) {
    match segment {
        "" | "." => {}
        ".." => {
            segments.pop();
        }
        value => segments.push(value.to_string()),
    }
}

fn pc_format_windows(root: &str, segments: &[String]) -> String {
    if root.starts_with("\\\\") {
        if segments.is_empty() {
            return format!("{root}\\");
        }
        return format!("{root}\\{}", segments.join("\\"));
    }
    if root == "\\" {
        return format!("\\{}", segments.join("\\"));
    }
    format!("{root}{}", segments.join("\\"))
}

fn pc_resolve_posix(args: &[&str], working_directory: &str) -> String {
    let mut chosen: Vec<&str> = Vec::new();
    let mut absolute = false;
    for arg in args.iter().rev() {
        if arg.is_empty() {
            continue;
        }
        chosen.push(arg);
        if arg.starts_with('/') {
            absolute = true;
            break;
        }
    }
    if !absolute {
        chosen.push(working_directory);
    }
    let mut combined = String::new();
    for arg in chosen.iter().rev() {
        if arg.is_empty() {
            continue;
        }
        if combined.is_empty() {
            combined.push_str(arg);
        } else {
            if !combined.ends_with('/') && !arg.starts_with('/') {
                combined.push('/');
            }
            combined.push_str(arg);
        }
    }
    let mut parts: Vec<&str> = Vec::new();
    for segment in combined.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            value => parts.push(value),
        }
    }
    format!("/{}", parts.join("/"))
}

fn pc_tool_file_paths(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(pc_invalid)?;
    let tool = match record.get("tool").and_then(Value::as_str) {
        Some(value) => value,
        None => "",
    };
    let args = record.get("args");
    let raw_path = args
        .and_then(Value::as_object)
        .and_then(|value| value.get("path"))
        .and_then(Value::as_str)
        .map(|value| value.strip_prefix('@').unwrap_or(value))
        .unwrap_or("");
    let platform = pc_text(record, "platform").unwrap_or("");
    let home = pc_text(record, "homeDir").unwrap_or("");
    let cwd = pc_text(record, "cwd").unwrap_or("");
    let working_directory = pc_text(record, "workingDirectory").unwrap_or("");
    let is_home = raw_path == "~"
        || raw_path.starts_with("~/")
        || (platform == "win32" && raw_path.starts_with("~\\"));
    let paths = if !matches!(tool, "read" | "write" | "edit") || raw_path.is_empty() {
        Value::Null
    } else {
        let relative = if is_home {
            if raw_path == "~" {
                ""
            } else {
                &raw_path[2..]
            }
        } else {
            raw_path
        };
        let base = if is_home { home } else { cwd };
        let resolved = if platform == "win32" {
            pc_resolve_windows(base, relative, working_directory)
        } else {
            pc_resolve_posix(&[base, relative], working_directory)
        };
        Value::Array(vec![Value::String(resolved)])
    };
    pc_value_result(json!({ "paths": paths }))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "notifySafeParams" => pc_op_notify_safe_params(&request),
        "openTurnFields" => pc_op_open_turn_fields(&request),
        "recordPrefix" => pc_op_record_prefix(&request),
        "recordApply" => pc_record_apply(&request),
        "completeUnended" => pc_complete_unended(&request),
        "stats" => pc_stats_payload(&request),
        "configurePlan" => pc_configure_plan(&request),
        "modelSelection" => pc_op_model_selection(&request),
        "modelKnown" => pc_model_known(&request),
        "uiPlan" => pc_ui_plan(&request),
        "uiAnswer" => pc_ui_answer(&request),
        "autoCancelUi" => pc_auto_cancel_ui(&request),
        "openArgs" => pc_op_open_args(&request),
        "environment" => pc_op_environment(&request),
        "stallPlan" => pc_op_stall_plan(&request),
        "steeringAfterDrop" => pc_steering_after_drop(&request),
        "compactionDecision" => pc_compaction_decision(&request),
        "promptPlan" => pc_prompt_plan(&request),
        "toPiStartTimeout" => pc_to_pi_start_timeout(&request),
        "piToolFilePaths" => pc_tool_file_paths(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_pi_client_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_pi_client_next(
    request: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return -1;
    }
    let caught = std::panic::catch_unwind(|| -> Result<String, String> {
        let text = unsafe { CStr::from_ptr(request) }
            .to_str()
            .map_err(|_| "invalidRequest".to_string())?;
        let value: Value =
            serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?;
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
