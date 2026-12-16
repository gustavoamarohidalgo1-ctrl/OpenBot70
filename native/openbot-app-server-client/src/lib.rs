use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};







fn field_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn string_result(text: String) -> Result<Value, String> {
    value_result(Value::String(text))
}

fn error_result(message: String) -> Result<Value, String> {
    string_result(format!("error:{}", message))
}

fn nullable_string(value: Option<&Value>, label: &str) -> Result<Value, String> {
    match value {
        None | Some(Value::Null) => Ok(Value::Null),
        Some(Value::String(text)) => Ok(Value::String(text.clone())),
        Some(_) => Err(format!("Invalid {}.", label)),
    }
}

fn op_without_turn_context_params(request: &Value) -> Result<Value, String> {
    let Some(params) = request.get("params").and_then(Value::as_object) else {
        return string_result("{}".to_string());
    };
    let mut out = Map::new();
    for (key, entry) in params.iter() {
        if key != "memoryContext"
            && key != "sectionTeammates"
            && key != "savedLogins"
            && key != "turnStyleReminder"
        {
            out.insert(key.clone(), entry.clone());
        }
    }
    string_result(Value::Object(out).to_string())
}

fn decode_history_turn(value: &Value) -> Result<Value, String> {
    let Some(record) = value.as_object() else {
        return Err("Invalid Codex history turn.".to_string());
    };
    let Some(id) = record.get("id").and_then(Value::as_str) else {
        return Err("Invalid Codex history turn.".to_string());
    };
    let mut out = Map::new();
    out.insert("id".to_string(), Value::String(id.to_string()));
    if let Some(status) = record.get("status").and_then(Value::as_str) {
        out.insert("status".to_string(), Value::String(status.to_string()));
    }
    if let Some(started_at) = record.get("startedAt").and_then(Value::as_f64) {
        if started_at.is_finite() {
            out.insert("startedAt".to_string(), Value::from(started_at));
        }
    }
    Ok(Value::Object(out))
}

fn op_decode_turn_page(request: &Value) -> Result<Value, String> {
    let Some(value) = request.get("value").filter(|entry| entry.is_object()) else {
        return error_result("Invalid response.".to_string());
    };
    let Some(data) = value.get("data").and_then(Value::as_array) else {
        return error_result("Invalid Codex turn history page.".to_string());
    };
    let mut turns: Vec<Value> = Vec::new();
    for entry in data {
        match decode_history_turn(entry) {
            Ok(turn) => turns.push(turn),
            Err(message) => return error_result(message),
        }
    }
    let next_cursor = match nullable_string(value.get("nextCursor"), "turn history cursor") {
        Ok(cursor) => cursor,
        Err(message) => return error_result(message),
    };
    let mut out = Map::new();
    out.insert("data".to_string(), Value::Array(turns));
    out.insert("nextCursor".to_string(), next_cursor);
    string_result(Value::Object(out).to_string())
}

fn op_decode_item_page(request: &Value) -> Result<Value, String> {
    let Some(value) = request.get("value").filter(|entry| entry.is_object()) else {
        return error_result("Invalid response.".to_string());
    };
    let Some(data) = value.get("data").and_then(Value::as_array) else {
        return error_result("Invalid Codex item history page.".to_string());
    };
    let flags = request
        .get("turnContextFlags")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut items: Vec<Value> = Vec::new();
    for (index, entry) in data.iter().enumerate() {
        let entry_flags = flags
            .get(index)
            .and_then(Value::as_array)
            .map(|items| items.iter().map(|item| item == &Value::Bool(true)).collect::<Vec<bool>>())
            .unwrap_or_default();
        let decoded = decode_history_item_entry(entry, &entry_flags);
        match decoded {
            Ok(item) => items.push(item),
            Err(message) => return error_result(message),
        }
    }
    let next_cursor = match nullable_string(value.get("nextCursor"), "item history cursor") {
        Ok(cursor) => cursor,
        Err(message) => return error_result(message),
    };
    let mut out = Map::new();
    out.insert("data".to_string(), Value::Array(items));
    out.insert("nextCursor".to_string(), next_cursor);
    string_result(Value::Object(out).to_string())
}

fn decode_history_item_entry(value: &Value, turn_context_flags: &[bool]) -> Result<Value, String> {
    let Some(record) = value.as_object() else {
        return Err("Invalid Codex history item.".to_string());
    };
    let Some(turn_id) = record.get("turnId").and_then(Value::as_str) else {
        return Err("Invalid Codex history item.".to_string());
    };
    let Some(item_record) = record.get("item").and_then(Value::as_object) else {
        return Err("Invalid Codex history item.".to_string());
    };
    let item_type = item_record.get("type").and_then(Value::as_str).unwrap_or("");
    if item_type.is_empty() && !item_record.contains_key("type") {
        return Err("Invalid Codex history item.".to_string());
    }
    if item_record.get("type").and_then(Value::as_str).is_none() {
        return Err("Invalid Codex history item.".to_string());
    }
    let mut item = item_record.clone();
    if item_type == "userMessage" {
        if let Some(content) = item.get("content").and_then(Value::as_array).cloned() {
            let last = content.len().saturating_sub(1);
            let kept: Vec<Value> = content
                .iter()
                .enumerate()
                .filter(|(part_index, part)| {
                    if *part_index == last {
                        return true;
                    }
                    let is_text = part.get("type") == Some(&Value::String("text".to_string()))
                        && part.get("text").map_or(false, Value::is_string);
                    let flagged = turn_context_flags.get(*part_index).copied().unwrap_or(false);
                    !(is_text && flagged)
                })
                .map(|(_, part)| part.clone())
                .collect();
            item.insert("content".to_string(), Value::Array(kept));
        }
    }
    let mut out = Map::new();
    out.insert("turnId".to_string(), Value::String(turn_id.to_string()));
    out.insert("item".to_string(), Value::Object(item));
    Ok(Value::Object(out))
}

fn op_to_history_fragment(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let turn = record.get("turn").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut out = Map::new();
    out.insert(
        "turnId".to_string(),
        turn.get("id").cloned().unwrap_or(Value::Null),
    );
    if record.get("hasStatus") == Some(&Value::Bool(true)) {
        out.insert("status".to_string(), turn.get("status").cloned().unwrap_or(Value::Null));
    }
    if record.get("hasStartedAt") == Some(&Value::Bool(true)) {
        out.insert(
            "startedAt".to_string(),
            turn.get("startedAt").cloned().unwrap_or(Value::Null),
        );
    }
    if record.get("hasItemOffset") == Some(&Value::Bool(true)) {
        out.insert(
            "itemOffset".to_string(),
            record.get("itemOffset").cloned().unwrap_or(Value::Null),
        );
    }
    out.insert(
        "items".to_string(),
        record.get("items").cloned().unwrap_or(Value::Array(Vec::new())),
    );
    out.insert(
        "complete".to_string(),
        record.get("complete").cloned().unwrap_or(Value::Bool(false)),
    );
    value_result(Value::Object(out))
}

fn op_fresh_cursor(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let next = record.get("nextCursor").and_then(Value::as_str);
    let current = record.get("currentCursor").and_then(Value::as_str);
    let seen = record
        .get("seen")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect::<Vec<String>>())
        .unwrap_or_default();
    let repeated = match next {
        None => true,
        Some(cursor) => Some(cursor) == current || seen.iter().any(|known| known == cursor),
    };
    if repeated {
        let mut out = Map::new();
        out.insert("repeat".to_string(), Value::Bool(true));
        return value_result(Value::Object(out));
    }
    let mut out = Map::new();
    out.insert(
        "cursor".to_string(),
        Value::String(next.unwrap_or("").to_string()),
    );
    value_result(Value::Object(out))
}

fn redact_first_pass(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let prefixes = ["sk", "sess", "bearer", "token"];
    let class_ok = |character: char| {
        character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.' | '=')
    };
    let mut out = String::new();
    let mut index = 0usize;
    while index < chars.len() {
        let mut matched: Option<usize> = None;
        for prefix in prefixes {
            let plen = prefix.chars().count();
            if index + plen > chars.len() {
                continue;
            }
            let window: String = chars[index..index + plen].iter().collect();
            if !window.eq_ignore_ascii_case(prefix) {
                continue;
            }
            let mut run = 0usize;
            while index + plen + run < chars.len() && class_ok(chars[index + plen + run]) {
                run += 1;
            }
            if run >= 8 {
                matched = Some(plen + run);
                break;
            }
        }
        match matched {
            Some(consumed) => {
                out.push_str("[redacted]");
                index += consumed;
            }
            None => {
                out.push(chars[index]);
                index += 1;
            }
        }
    }
    out
}

fn redact_emails(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let local_ok = |character: char| character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '%' | '+' | '-');
    let domain_ok = |character: char| character.is_ascii_alphanumeric() || character == '.' || character == '-';
    let mut out = String::new();
    let mut copied = 0usize;
    let mut search = 0usize;
    while search < chars.len() {
        if chars[search] != '@' {
            search += 1;
            continue;
        }
        let at = search;
        let mut local_start = at;
        while local_start > copied && local_ok(chars[local_start - 1]) {
            local_start -= 1;
        }
        let mut domain_end = at + 1;
        while domain_end < chars.len() && domain_ok(chars[domain_end]) {
            domain_end += 1;
        }
        let mut found: Option<(usize, usize)> = None;
        if local_start < at && domain_end > at + 2 {
            let mut dot = domain_end;
            while dot > at + 2 {
                dot -= 1;
                if chars[dot] != '.' {
                    continue;
                }
                let mut tld_end = dot + 1;
                while tld_end < domain_end && chars[tld_end].is_ascii_alphabetic() {
                    tld_end += 1;
                }
                if tld_end - (dot + 1) >= 2 {
                    found = Some((local_start, tld_end));
                    break;
                }
            }
        }
        match found {
            Some((start, end)) => {
                out.extend(&chars[copied..start]);
                out.push_str("[redacted-email]");
                copied = end;
                search = end;
            }
            None => {
                search += 1;
            }
        }
    }
    out.extend(&chars[copied..]);
    out
}

fn op_redact_diagnostic(request: &Value) -> Result<Value, String> {
    let text = field_str(request, "text").ok_or_else(|| "invalidRequest".to_string())?;
    string_result(redact_emails(&redact_first_pass(text)))
}

fn ac_op_decode_history_entry(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let error_result = || {
        let mut result = Map::new();
        result.insert(
            "value".to_string(),
            Value::String("error:Invalid Codex history item.".to_string()),
        );
        Ok(Value::Object(result))
    };
    if !flag("turnIdValid") || !flag("itemIsRecord") || record.get("itemType").and_then(Value::as_str).map_or(true, |text| text.is_empty()) {
        return error_result();
    }
    let mut item = record.get("item").and_then(Value::as_object).cloned().unwrap_or_default();
    if item.get("type").and_then(Value::as_str) == Some("userMessage") {
        if let Some(content) = item.get("content").and_then(Value::as_array).cloned() {
            let keeps = record
                .get("keepFlags")
                .and_then(Value::as_array)
                .map(|items| items.iter().map(|entry| entry == &Value::Bool(true)).collect::<Vec<bool>>())
                .unwrap_or_default();
            let kept: Vec<Value> = content
                .into_iter()
                .enumerate()
                .filter(|(index, _part)| keeps.get(*index).copied().unwrap_or(true))
                .map(|(_index, part)| part)
                .collect();
            item.insert("content".to_string(), Value::Array(kept));
        }
    }
    let mut out = Map::new();
    out.insert(
        "turnId".to_string(),
        Value::String(record.get("turnId").and_then(Value::as_str).unwrap_or("").to_string()),
    );
    out.insert("item".to_string(), Value::Object(item));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_track_turn_context(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let method = record.get("method").and_then(Value::as_str).unwrap_or("");
    let code = if method == "thread/start" {
        if flag("threadStartValid") {
            "threadStartSet"
        } else {
            "threadStartIgnore"
        }
    } else if !flag("hasThreadId") {
        "noThreadId"
    } else if method == "turn/start" {
        if flag("turnValid") {
            "turnStart"
        } else {
            "turnInvalid"
        }
    } else if method == "thread/resume" {
        "resume"
    } else if method == "thread/archive" || method == "thread/delete" {
        "archiveDelete"
    } else if method == "thread/revert" {
        "revert"
    } else {
        "other"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    out.insert(
        "sandboxFullAccess".to_string(),
        Value::Bool(flag("sandboxFullAccess")),
    );
    out.insert(
        "linuxWorkspace".to_string(),
        Value::Bool(flag("linuxWorkspace")),
    );
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_handle_message_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if !flag("hasMethod") {
        "response"
    } else if flag("hasId") {
        if flag("turnAbandoned") {
            "abandonedRequest"
        } else if flag("toolShapeOk") && flag("interruptedTool") {
            "toolCallInterrupted"
        } else if flag("toolShapeOk") {
            "toolCallNormal"
        } else {
            "requestNormal"
        }
    } else if flag("turnAbandoned") {
        "abandonedNotification"
    } else {
        "notificationProceed"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_observe_subagents(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if flag("methodStarted") {
        if !flag("turnIdValid") {
            "ignoreStarted"
        } else if flag("parentPresent") && flag("parentStopped") {
            "stopTurn"
        } else if !flag("interrupted") {
            "clearStopped"
        } else {
            "startedNoop"
        }
    } else if !flag("itemMethodMatch") || !flag("itemIsRecord") {
        "ignoreItem"
    } else {
        "itemProceed"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_observe_turn_clock(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if flag("isCompleted") {
        "forgetClock"
    } else if flag("isStarted") && flag("turnKeyPresent") && flag("turnIdValid") {
        "startClock"
    } else {
        "other"
    };
    let track = if flag("clockPresent") && flag("itemValid") && !flag("outputExcluded") {
        if flag("isItemStarted") {
            "add"
        } else if flag("isItemCompleted") {
            "delete"
        } else {
            "none"
        }
    } else {
        "none"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    out.insert("trackItem".to_string(), Value::String(track.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_warn_sandbox_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if !flag("paramsValid") {
        "ignore"
    } else if flag("isCompleted") {
        if flag("turnMatchesWarning") {
            "clearWarning"
        } else {
            "completedNoop"
        }
    } else if flag("itemGuardPass") {
        "proceed"
    } else {
        "ignore"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_track_steer_guard(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let track = flag("methodIsSteer")
        && flag("paramsValid")
        && flag("threadIdString")
        && flag("expectedTurnIdString")
        && flag("clientUserMessageIdString");
    let mut out = Map::new();
    out.insert("track".to_string(), Value::Bool(track));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_check_stalls(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let number = |key: &str| record.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    let flag_of = |item: &Value, key: &str| item.get(key) == Some(&Value::Bool(true));
    let mut end_stalled: Vec<Value> = Vec::new();
    if let Some(clocks) = record.get("clocks").and_then(Value::as_array) {
        for clock in clocks {
            let kind = clock.get("limitKind").and_then(Value::as_str).unwrap_or("");
            let limit = match kind {
                "tool" => number("toolMs"),
                "retry" => number("retryMs"),
                _ => number("turnMs"),
            };
            let silent_for = clock.get("silentFor").and_then(Value::as_f64).unwrap_or(0.0);
            let end = silent_for >= limit
                && !flag_of(clock, "isSubagentParent")
                && !flag_of(clock, "interrupted")
                && !flag_of(clock, "hasSubagentHostRequest");
            end_stalled.push(Value::Bool(end));
        }
    }
    let mut out = Map::new();
    out.insert("endStalled".to_string(), Value::Array(end_stalled));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn asc_op_stall_timer_guard(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let present = record.get("timerPresent") == Some(&Value::Bool(true));
    let mut out = Map::new();
    out.insert("clearTimer".to_string(), Value::Bool(present));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "checkStallsDecision" => asc_op_check_stalls(&request),
        "stallTimerGuard" => asc_op_stall_timer_guard(&request),
        "trackSteerGuard" => asc_op_track_steer_guard(&request),
        "warnSandboxDecision" => asc_op_warn_sandbox_decision(&request),
        "observeSubagentsDecision" => asc_op_observe_subagents(&request),
        "observeTurnClockDecision" => asc_op_observe_turn_clock(&request),
        "handleMessageDecision" => asc_op_handle_message_decision(&request),
        "trackTurnContext" => asc_op_track_turn_context(&request),
        "decodeHistoryItemEntry" => ac_op_decode_history_entry(&request),
        "withoutTurnContextParams" => op_without_turn_context_params(&request),
        "decodeTurnPage" => op_decode_turn_page(&request),
        "decodeItemPage" => op_decode_item_page(&request),
        "toHistoryFragment" => op_to_history_fragment(&request),
        "freshCursor" => op_fresh_cursor(&request),
        "redactDiagnostic" => op_redact_diagnostic(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_app_server_client_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_app_server_client_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
