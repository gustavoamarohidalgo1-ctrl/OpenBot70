use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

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
    let ignore = !reset_held
        && !item_activity
        && !clear_turn_id
        && !failed_cleanup
        && !compacted;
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

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "daemonLineDecision" => ad_op_daemon_line_decision(&request),
        "historyItemAction" => ad_op_history_item_action(&request),
        "observeDecision" => ad_op_observe_decision(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_acp_daemon_client_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_acp_daemon_client_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
