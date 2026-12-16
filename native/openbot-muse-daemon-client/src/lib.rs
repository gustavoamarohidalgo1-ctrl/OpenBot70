use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};







fn md_value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn md_op_is_namespace(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let Some(value) = record.get("value").and_then(Value::as_object) else {
        return md_value_result(Value::Bool(false));
    };
    let valid = value.get("type").and_then(Value::as_str) == Some("namespace")
        && value.get("name").map_or(false, Value::is_string)
        && value
            .get("tools")
            .and_then(Value::as_array)
            .map_or(false, |tools| {
                tools.iter().all(|tool| {
                    tool.as_object().map_or(false, |entry| {
                        entry.get("type").and_then(Value::as_str) == Some("function")
                            && entry.get("name").map_or(false, Value::is_string)
                            && entry.get("inputSchema").map_or(false, Value::is_object)
                    })
                })
            });
    md_value_result(Value::Bool(valid))
}

fn md_op_is_tool_result(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let valid = record
        .get("value")
        .and_then(Value::as_object)
        .map_or(false, |entry| {
            entry.get("success").map_or(false, Value::is_boolean)
                && entry.get("contentItems").map_or(false, Value::is_array)
        });
    md_value_result(Value::Bool(valid))
}

fn md_op_resolve_daemon_binary(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    if record.get("disabled") == Some(&Value::Bool(true)) {
        return md_value_result(Value::Null);
    }
    let candidates = record.get("candidates").and_then(Value::as_array).cloned().unwrap_or_default();
    for candidate in &candidates {
        if candidate.get("exists") == Some(&Value::Bool(true)) {
            let path = candidate.get("path").and_then(Value::as_str).unwrap_or("");
            return md_value_result(Value::String(path.to_string()));
        }
    }
    md_value_result(Value::Null)
}

fn md_op_is_daemon_failure(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let matched = flag("isRecord") && flag("kindIsString") && flag("messageIsString");
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(matched));
    Ok(Value::Object(result))
}

fn md_op_string_list(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut result = Map::new();
    if record.get("isArray") != Some(&Value::Bool(true)) {
        result.insert("value".to_string(), Value::Null);
        return Ok(Value::Object(result));
    }
    let items: Vec<Value> = record
        .get("items")
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| entry.as_str().map(|text| Value::String(text.to_string())))
                .collect()
        })
        .unwrap_or_default();
    result.insert("value".to_string(), Value::Array(items));
    Ok(Value::Object(result))
}

fn md_op_user_input_questions(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = record.get("items").and_then(Value::as_array) {
        for item in items {
            let Some(mut entry) = item.get("record").and_then(Value::as_object).cloned() else {
                continue;
            };
            entry.insert("isOther".to_string(), Value::Bool(true));
            entry.insert(
                "isSecret".to_string(),
                Value::Bool(item.get("isSecret") == Some(&Value::Bool(true))),
            );
            out.push(Value::Object(entry));
        }
    }
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Array(out));
    Ok(Value::Object(result))
}

fn md_op_user_input_answers(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = record.get("items").and_then(Value::as_array) {
        for item in items {
            let text_list = |key: &str| -> Vec<String> {
                item.get(key)
                    .and_then(Value::as_array)
                    .map(|entries| entries.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect())
                    .unwrap_or_default()
            };
            let values = text_list("values");
            let options = text_list("optionLabels");
            let selected: Vec<String> = values
                .iter()
                .filter(|value| options.iter().any(|option| option == *value))
                .cloned()
                .collect();
            let free_text: Vec<String> = values
                .iter()
                .filter(|value| !selected.contains(value))
                .cloned()
                .collect();
            let free_joined = free_text.join("\n");
            let mut entry = Map::new();
            entry.insert(
                "questionId".to_string(),
                Value::String(item.get("questionId").and_then(Value::as_str).unwrap_or("").to_string()),
            );
            if !selected.is_empty() {
                if item.get("mode").and_then(Value::as_str) == Some("multiple") {
                    entry.insert(
                        "selectedLabels".to_string(),
                        Value::Array(selected.iter().cloned().map(Value::String).collect()),
                    );
                } else {
                    entry.insert("selectedLabel".to_string(), Value::String(selected[0].clone()));
                }
            }
            if !free_joined.is_empty() {
                if selected.is_empty() {
                    entry.insert("freeText".to_string(), Value::String(free_joined));
                } else {
                    entry.insert("note".to_string(), Value::String(free_joined));
                }
            }
            out.push(Value::Object(entry));
        }
    }
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Array(out));
    Ok(Value::Object(result))
}

fn md_op_handle_daemon_line(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let event = record.get("eventType").and_then(Value::as_str);
    let code = if !flag("parseOk") || !flag("isRecord") {
        "ignore"
    } else if let Some(event_name) = event {
        match event_name {
            "notification" if flag("paramsIsRecord") && flag("methodIsString") => "notification",
            "diagnostic" if flag("paramsIsRecord") && flag("chunkIsString") => "diagnostic",
            "protocolError" if flag("paramsIsRecord") && flag("messageIsString") => "protocolError",
            "serverRequest" if flag("serverRequestShapeOk") => "serverRequest",
            "closed" => "closed",
            _ => "ignore",
        }
    } else if !flag("idIsNumber") || !flag("hasPending") {
        "ignore"
    } else if flag("errorShaped") {
        "rejectShaped"
    } else if flag("errorIsRecord") {
        "rejectGeneric"
    } else {
        "resolve"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn md_op_state_handle_line(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let event = record.get("eventType").and_then(Value::as_str);
    let code = if !flag("parseOk") || !flag("isRecord") {
        "ignore"
    } else if let Some(event_name) = event {
        match event_name {
            "notification" if flag("paramsIsRecord") && flag("methodIsString") => "notification",
            "diagnostic" if flag("paramsIsRecord") && flag("chunkIsString") => "diagnostic",
            "protocolError" => "protocolError",
            "closed" if !flag("stopping") => "closed",
            "exit" => "exit",
            "abortRequest" if flag("paramsIsRecord") && flag("daemonIdIsString") => "abortRequest",
            "serverRequest" if flag("paramsIsRecord") && flag("daemonIdIsString") => {
                match record.get("kind").and_then(Value::as_str) {
                    Some("approval") => "serverApproval",
                    Some("userInput") => "serverUserInput",
                    _ => "serverOther",
                }
            }
            "historyFragment" if flag("paramsIsRecord") && flag("readIdIsString") && flag("fragmentIsRecord") => {
                "historyFragment"
            }
            _ => "ignore",
        }
    } else if !flag("idIsNumber") || !flag("hasPending") {
        "ignore"
    } else if flag("errorShaped") {
        "rejectShaped"
    } else if flag("errorIsRecord") {
        "rejectGeneric"
    } else {
        "resolve"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn md_op_turn_failure_text(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if flag("modelUnavailable") {
        "modelUnavailable"
    } else if flag("hasApiKey") && (flag("unexplained") || flag("credentialFailure")) {
        "savedKey"
    } else {
        "raw"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn md_op_map_failure(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if flag("causeIsError") {
        "error"
    } else if !flag("isDaemonFailure") {
        "wrap"
    } else {
        match record.get("kind").and_then(Value::as_str) {
            Some("timeout") => "timeout",
            Some("state") => "state",
            Some("msp") => "msp",
            _ => "daemon",
        }
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn md_op_mint_command_prefix(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut now = record.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
    let last_ms = record.get("lastMs").and_then(Value::as_f64).unwrap_or(0.0);
    let mut sequence = record.get("sequence").and_then(Value::as_f64).unwrap_or(0.0);
    if now <= last_ms {
        now = last_ms;
        sequence += 1.0;
        if sequence > 0x0fff as f64 {
            now += 1.0;
            sequence = 0.0;
        }
    } else {
        sequence = 0.0;
    }
    let mut timestamp = now as i64;
    let mut time_bytes: Vec<Value> = vec![Value::from(0); 6];
    for index in (0..=5usize).rev() {
        time_bytes[index] = Value::from((timestamp & 0xff) as u32);
        timestamp /= 256;
    }
    let version_byte = 0x70u32 | (((sequence as i64) >> 8) & 0x0f) as u32;
    let sequence_byte = (sequence as i64 & 0xff) as u32;
    let mut out = Map::new();
    out.insert("now".to_string(), Value::from(now));
    out.insert("sequence".to_string(), Value::from(sequence));
    out.insert("timeBytes".to_string(), Value::Array(time_bytes));
    out.insert("versionByte".to_string(), Value::from(version_byte));
    out.insert("sequenceByte".to_string(), Value::from(sequence_byte));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn md_op_observe_notification_flags(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let mut out = Map::new();
    out.insert(
        "setHeldTurnId".to_string(),
        Value::Bool(flag("isTurnStarted") && flag("turnValid") && flag("heldMatches")),
    );
    out.insert(
        "clearHeldTurnId".to_string(),
        Value::Bool(flag("isTurnCompleted") && flag("heldMatches")),
    );
    out.insert(
        "failedCleanup".to_string(),
        Value::Bool(flag("isTurnCompleted") && flag("turnFailed")),
    );
    out.insert(
        "noteCompaction".to_string(),
        Value::Bool(flag("isItemCompletedCompaction")),
    );
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn md_op_spawn_guard(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let child_present = record.get("childPresent") == Some(&Value::Bool(true));
    let mut out = Map::new();
    out.insert("spawn".to_string(), Value::Bool(!child_present));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn md_op_redact_fields_present(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let mut out = Map::new();
    out.insert("textPresent".to_string(), Value::Bool(flag("textIsString")));
    out.insert("toolPresent".to_string(), Value::Bool(flag("toolIsString")));
    out.insert("argsPresent".to_string(), Value::Bool(flag("argsIsString")));
    out.insert(
        "visibleOutputPresent".to_string(),
        Value::Bool(flag("visibleOutputIsString")),
    );
    out.insert(
        "commandTextPresent".to_string(),
        Value::Bool(flag("commandTextIsString")),
    );
    out.insert(
        "failureReasonPresent".to_string(),
        Value::Bool(flag("failureReasonIsString")),
    );
    out.insert(
        "summaryIsArray".to_string(),
        Value::Bool(flag("summaryIsArray")),
    );
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn md_op_call_now_guard(request: &Value) -> Result<Value, String> {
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
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "callNowGuard" => md_op_call_now_guard(&request),
        "redactFieldsPresent" => md_op_redact_fields_present(&request),
        "spawnDaemonGuard" => md_op_spawn_guard(&request),
        "observeNotificationFlags" => md_op_observe_notification_flags(&request),
        "mintCommandPrefix" => md_op_mint_command_prefix(&request),
        "turnFailureText" => md_op_turn_failure_text(&request),
        "mapFailure" => md_op_map_failure(&request),
        "handleDaemonLine" => md_op_handle_daemon_line(&request),
        "stateHandleDaemonLine" => md_op_state_handle_line(&request),
        "userInputQuestions" => md_op_user_input_questions(&request),
        "userInputAnswers" => md_op_user_input_answers(&request),
        "stringList" => md_op_string_list(&request),
        "isDaemonFailure" => md_op_is_daemon_failure(&request),
        "isNamespace" => md_op_is_namespace(&request),
        "isToolResult" => md_op_is_tool_result(&request),
        "resolveDaemonBinary" => md_op_resolve_daemon_binary(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_muse_daemon_client_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_muse_daemon_client_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
