use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};







fn invalid() -> String {
    "invalidRequest".to_string()
}


fn string_result(value: String) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(value));
    Ok(Value::Object(result))
}


fn cd_record(value: &Value) -> Result<Map<String, Value>, String> {
    value.as_object().cloned().ok_or_else(invalid)
}


fn cd_nullable_string(record: &Map<String, Value>, key: &str) -> Result<Value, String> {
    match record.get(key) {
        None | Some(Value::Null) => Ok(Value::Null),
        Some(Value::String(text)) => Ok(Value::String(text.clone())),
        _ => Err(invalid()),
    }
}


fn cd_parse_daemon_state(request: &Value) -> Result<Value, String> {
    let null_result = || string_result("null".to_string());
    let Some(value) = request.get("value") else {
        return null_result();
    };
    let Some(record) = value.as_object() else {
        return null_result();
    };
    let running = match record.get("running") {
        Some(Value::Bool(flag)) => *flag,
        _ => return null_result(),
    };
    let live_turns = match record.get("liveTurns") {
        Some(value @ Value::Array(_)) => value.clone(),
        _ => return null_result(),
    };
    let open_items = match record.get("openTurns") {
        Some(Value::Array(items)) => items.clone(),
        _ => return null_result(),
    };
    let thread_work = match record.get("threadWork") {
        Some(value @ Value::Number(_)) => value.clone(),
        _ => return null_result(),
    };
    let abandoned_items = match record.get("abandoned") {
        Some(Value::Array(items)) => items.clone(),
        _ => return null_result(),
    };
    let mut open_turns: Vec<Value> = Vec::new();
    for entry in &open_items {
        match entry {
            Value::String(text) => open_turns.push(Value::String(text.clone())),
            _ => return null_result(),
        }
    }
    let mut abandoned: Vec<Value> = Vec::new();
    for entry in &abandoned_items {
        let Some(entry_record) = entry.as_object() else {
            return null_result();
        };
        let thread_id = match entry_record.get("threadId") {
            Some(Value::String(text)) => text.clone(),
            _ => return null_result(),
        };
        let at = match entry_record.get("at") {
            Some(value @ Value::Number(_)) => value.clone(),
            _ => return null_result(),
        };
        let mut item = Map::new();
        item.insert("threadId".to_string(), Value::String(thread_id));
        item.insert("at".to_string(), at);
        abandoned.push(Value::Object(item));
    }
    let mut out = Map::new();
    out.insert("running".to_string(), Value::Bool(running));
    out.insert("liveTurns".to_string(), live_turns);
    out.insert("openTurns".to_string(), Value::Array(open_turns));
    out.insert("threadWork".to_string(), thread_work);
    out.insert("abandoned".to_string(), Value::Array(abandoned));
    string_result(Value::Object(out).to_string())
}


fn cd_holds_only_abandoned(request: &Value) -> Result<Value, String> {
    let state = request.get("state").and_then(Value::as_object).cloned().unwrap_or_default();
    let running = state.get("running") == Some(&Value::Bool(true));
    let abandoned_len = state.get("abandoned").and_then(Value::as_array).map_or(0, Vec::len);
    let live_len = state.get("liveTurns").and_then(Value::as_array).map_or(0, Vec::len);
    let open_len = state.get("openTurns").and_then(Value::as_array).map_or(0, Vec::len);
    let thread_work_zero = state.get("threadWork").and_then(Value::as_f64) == Some(0.0);
    let holds = running && abandoned_len > 0 && live_len == 0 && open_len == 0 && thread_work_zero;
    string_result(if holds { "true".to_string() } else { "false".to_string() })
}


fn cd_without_turn_context_params(request: &Value) -> Result<Value, String> {
    let params = request.get("params").cloned().unwrap_or(Value::Null);
    let Some(record) = params.as_object() else {
        return string_result("{}".to_string());
    };
    let stripped = ["memoryContext", "sectionTeammates", "savedLogins", "turnStyleReminder"];
    let mut out = Map::new();
    for (key, value) in record {
        if !stripped.contains(&key.as_str()) {
            out.insert(key.clone(), value.clone());
        }
    }
    string_result(Value::Object(out).to_string())
}


fn cd_decode_history_turn(value: &Value) -> Result<Map<String, Value>, String> {
    let record = value.as_object().ok_or_else(invalid)?;
    let id = match record.get("id") {
        Some(Value::String(text)) => text.clone(),
        _ => return Err(invalid()),
    };
    let mut out = Map::new();
    out.insert("id".to_string(), Value::String(id));
    if let Some(Value::String(status)) = record.get("status") {
        out.insert("status".to_string(), Value::String(status.clone()));
    }
    if let Some(Value::Number(number)) = record.get("startedAt") {
        if number.as_f64().map_or(false, |started| started.is_finite()) {
            out.insert("startedAt".to_string(), Value::Number(number.clone()));
        }
    }
    Ok(out)
}


fn cd_decode_turn_history_page(request: &Value) -> Result<Value, String> {
    let value = request.get("value").cloned().unwrap_or(Value::Null);
    let record = cd_record(&value)?;
    let items = match record.get("data") {
        Some(Value::Array(items)) => items.clone(),
        _ => return Err(invalid()),
    };
    let mut data: Vec<Value> = Vec::new();
    for item in &items {
        data.push(Value::Object(cd_decode_history_turn(item)?));
    }
    let mut out = Map::new();
    out.insert("data".to_string(), Value::Array(data));
    out.insert("nextCursor".to_string(), cd_nullable_string(&record, "nextCursor")?);
    string_result(Value::Object(out).to_string())
}


fn cd_is_context_block(text: &str, starts: &[String]) -> bool {
    starts.iter().any(|start| text.starts_with(&format!("{}\n", start)))
}


fn cd_decode_history_item_entry(request: &Value) -> Result<Map<String, Value>, String> {
    let value = request.get("value").cloned().unwrap_or(Value::Null);
    let record = value.as_object().cloned().ok_or_else(invalid)?;
    let turn_id = match record.get("turnId") {
        Some(Value::String(text)) => text.clone(),
        _ => return Err(invalid()),
    };
    let item_value = record.get("item").cloned().ok_or_else(invalid)?;
    let mut item = item_value.as_object().cloned().ok_or_else(invalid)?;
    let item_type = match item.get("type") {
        Some(Value::String(text)) => text.clone(),
        _ => return Err(invalid()),
    };
    let starts: Vec<String> = match request.get("starts") {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
        _ => Vec::new(),
    };
    if item_type == "userMessage" {
        if let Some(Value::Array(content)) = item.get("content").cloned() {
            let last = content.len().saturating_sub(1);
            let mut kept: Vec<Value> = Vec::new();
            for (index, part) in content.iter().enumerate() {
                if part.is_null() {
                    return Err(invalid());
                }
                let drop_part = if index == last {
                    false
                } else {
                    match part.as_object() {
                        Some(part_record) => {
                            part_record.get("type") == Some(&Value::String("text".to_string()))
                                && part_record
                                    .get("text")
                                    .and_then(Value::as_str)
                                    .map_or(false, |text| cd_is_context_block(text, &starts))
                        }
                        None => false,
                    }
                };
                if !drop_part {
                    kept.push(part.clone());
                }
            }
            item.insert("content".to_string(), Value::Array(kept));
        }
    }
    let mut out = Map::new();
    out.insert("turnId".to_string(), Value::String(turn_id));
    out.insert("item".to_string(), Value::Object(item));
    Ok(out)
}


fn cd_decode_item_history_page(request: &Value) -> Result<Value, String> {
    let value = request.get("value").cloned().unwrap_or(Value::Null);
    let record = cd_record(&value)?;
    let items = match record.get("data") {
        Some(Value::Array(items)) => items.clone(),
        _ => return Err(invalid()),
    };
    let mut data: Vec<Value> = Vec::new();
    for item in &items {
        let item_request = serde_json::json!({ "value": item, "starts": request.get("starts").cloned().unwrap_or(Value::Null) });
        data.push(Value::Object(cd_decode_history_item_entry(&item_request)?));
    }
    let mut out = Map::new();
    out.insert("data".to_string(), Value::Array(data));
    out.insert("nextCursor".to_string(), cd_nullable_string(&record, "nextCursor")?);
    string_result(Value::Object(out).to_string())
}


fn cd_to_history_fragment(request: &Value) -> Result<Value, String> {
    let turn = request.get("turn").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut out = Map::new();
    out.insert("turnId".to_string(), turn.get("id").cloned().unwrap_or(Value::Null));
    if let Some(status) = turn.get("status") {
        if !status.is_null() {
            out.insert("status".to_string(), status.clone());
        }
    }
    if let Some(started_at) = turn.get("startedAt") {
        if !started_at.is_null() {
            out.insert("startedAt".to_string(), started_at.clone());
        }
    }
    if let Some(offset) = request.get("itemOffset") {
        if !offset.is_null() {
            out.insert("itemOffset".to_string(), offset.clone());
        }
    }
    out.insert("items".to_string(), request.get("items").cloned().unwrap_or(Value::Null));
    out.insert(
        "complete".to_string(),
        request.get("complete").cloned().unwrap_or(Value::Bool(false)),
    );
    string_result(Value::Object(out).to_string())
}


fn cd_op_resolve_daemon_binary(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut result = Map::new();
    if record.get("disabled") == Some(&Value::Bool(true)) {
        result.insert("value".to_string(), Value::Null);
        return Ok(Value::Object(result));
    }
    let candidates = record.get("candidates").and_then(Value::as_array).cloned().unwrap_or_default();
    for candidate in &candidates {
        if candidate.get("exists") == Some(&Value::Bool(true)) {
            result.insert(
                "value".to_string(),
                Value::String(candidate.get("path").and_then(Value::as_str).unwrap_or("").to_string()),
            );
            return Ok(Value::Object(result));
        }
    }
    result.insert("value".to_string(), Value::Null);
    Ok(Value::Object(result))
}


fn cd_op_is_daemon_failure(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let valid = record.get("value").and_then(Value::as_object).map_or(false, |entry| {
        entry.get("kind").map_or(false, Value::is_string) && entry.get("message").map_or(false, Value::is_string)
    });
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(valid));
    Ok(Value::Object(result))
}


fn cd_op_map_daemon_failure(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let kind = if flag("isError") {
        "error"
    } else if !flag("isDaemonFailure") {
        "plain"
    } else {
        match record.get("kind").and_then(Value::as_str).unwrap_or("") {
            "appServer" => "appServer",
            "timeout" => "timeout",
            "busy" => "busy",
            "stopped" => {
                if record.get("message").and_then(Value::as_str) == Some("Codex App Server stopped.") {
                    "stoppedPlain"
                } else {
                    "stopped"
                }
            }
            _ => "message",
        }
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(kind.to_string()));
    Ok(Value::Object(result))
}


fn cd_op_fresh_cursor(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let text_of = |key: &str| record.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let next_cursor = record.get("nextCursor").and_then(Value::as_str).map(|text| text.to_string());
    let current = record.get("currentCursor").and_then(Value::as_str).map(|text| text.to_string());
    let repeated = match &next_cursor {
        None => true,
        Some(next) => Some(next) == current.as_ref() || record.get("seenHas") == Some(&Value::Bool(true)),
    };
    let mut result = Map::new();
    if repeated {
        result.insert(
            "value".to_string(),
            Value::String(format!(
                "error:Codex returned a repeated {} history cursor.",
                text_of("kind")
            )),
        );
    } else {
        result.insert(
            "value".to_string(),
            Value::String(next_cursor.unwrap_or_default()),
        );
    }
    Ok(Value::Object(result))
}


fn cd_op_fail_daemon(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if flag("alreadyExited") {
        "ignore"
    } else if flag("hasChild") && !flag("stopping") {
        "stop"
    } else {
        "fail"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}


fn cd_op_handle_daemon_line(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let event = record.get("eventType").and_then(Value::as_str);
    let code = if !flag("parseOk") {
        "parseError"
    } else if !flag("isRecord") {
        "ignore"
    } else if let Some(event_name) = event {
        match event_name {
            "notification" if flag("paramsIsRecord") && flag("methodIsString") => "notification",
            "request" if flag("paramsIsRecord") && flag("methodIsString") && flag("requestShapeOk") => "request",
            "diagnostic" if flag("paramsIsRecord") && flag("messageIsString") => "diagnostic",
            "toolAbort" if flag("paramsIsRecord") => "toolAbort",
            "abandoned" if flag("paramsIsRecord") && flag("threadIdIsString") => "abandoned",
            "exit" if flag("paramsIsRecord") && flag("messageIsString") => "exit",
            _ => "ignore",
        }
    } else if !flag("idIsNumber") || !flag("hasPending") {
        "ignore"
    } else if flag("errorIsRecord") {
        "reject"
    } else {
        "resolve"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}


fn cd2_op_call_now_guard(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let closed = !flag("childPresent") || flag("exitCodePresent") || !flag("stdinPresent");
    let mut out = Map::new();
    out.insert("closed".to_string(), Value::Bool(closed));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}


fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("").to_string();
    match op.as_str() {
        "callNowGuard" => cd2_op_call_now_guard(&request),
        "codexHandleDaemonLine" => cd_op_handle_daemon_line(&request),
        "failDaemon" => cd_op_fail_daemon(&request),
        "freshCursor" => cd_op_fresh_cursor(&request),
        "resolveDaemonBinary" => cd_op_resolve_daemon_binary(&request),
        "isDaemonFailure" => cd_op_is_daemon_failure(&request),
        "mapDaemonFailure" => cd_op_map_daemon_failure(&request),
        "parseDaemonState" => cd_parse_daemon_state(&request),
        "holdsOnlyAbandoned" => cd_holds_only_abandoned(&request),
        "withoutTurnContextParams" => cd_without_turn_context_params(&request),
        "decodeTurnHistoryPage" => cd_decode_turn_history_page(&request),
        "decodeHistoryTurn" => string_result(Value::Object(cd_decode_history_turn(request.get("value").unwrap_or(&Value::Null))?).to_string()),
        "decodeItemHistoryPage" => cd_decode_item_history_page(&request),
        "decodeHistoryItemEntry" => string_result(Value::Object(cd_decode_history_item_entry(&request)?).to_string()),
        "toHistoryFragment" => cd_to_history_fragment(&request),
        _ => Err(invalid()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_codex_daemon_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_codex_daemon_next(
    request: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return 3;
    }
    let request_text = unsafe { CStr::from_ptr(request) }.to_string_lossy();
    let response: Result<String, String> = match serde_json::from_str::<Value>(request_text.trim_end_matches('\n')) {
        Ok(value) => match run(value) {
            Ok(result) => Ok(serde_json::json!({ "ok": true, "result": result }).to_string()),
            Err(code) => Ok(serde_json::json!({ "ok": false, "code": code }).to_string()),
        },
        Err(_) => Ok(serde_json::json!({ "ok": false, "code": invalid() }).to_string()),
    };
    let text = match response {
        Ok(text) => text,
        Err(code) => serde_json::json!({ "ok": false, "code": code }).to_string(),
    };
    let bytes = text.as_bytes();
    if bytes.len() + 1 > out_len {
        return 2;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, bytes.len());
        out.add(bytes.len()).write(0);
    }
    0
}
