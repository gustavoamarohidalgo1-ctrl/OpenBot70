mod ops;
mod schema;

use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

pub(crate) fn mc_value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn mc_op_redact_mode(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let stream = flag("hasTurn") && flag("statusInProgress");
    let mut out = Map::new();
    out.insert(
        "mode".to_string(),
        Value::String(if stream { "stream" } else { "redact" }.to_string()),
    );
    mc_value_result(Value::Object(out))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "streamDeltaHeld" => ops::op_stream_delta_held(&request),
        "streamDeltaStep" => ops::op_stream_delta_step(&request),
        "redactMode" => mc_op_redact_mode(&request),
        "turnFailure" => ops::op_turn_failure(&request),
        "redactionValues" => ops::op_redaction_values(&request),
        "launchPlan" => ops::op_launch_plan(&request),
        "sessionOpenPlan" => ops::op_session_open_plan(&request),
        "sessionOpenCheck" => ops::op_session_open_check(&request),
        "modelList" => ops::op_model_list(&request),
        "threadParams" => ops::op_thread_params(&request),
        "setModelParams" => ops::op_set_model_params(&request),
        "startTurnParams" => ops::op_start_turn_params(&request),
        "turnAckError" => ops::op_turn_ack_error(&request),
        "approvalChoice" => ops::op_approval_choice(&request),
        "userInputAnswers" => ops::op_user_input_answers(&request),
        "historyReadPlan" => ops::op_history_read_plan(&request),
        "historyPagePlan" => ops::op_history_page_plan(&request),
        "gapPagePlan" => ops::op_gap_page_plan(&request),
        "notificationPlan" => ops::op_notification_plan(&request),
        "workspaceRoots" => ops::op_workspace_roots(&request),
        "publishDecision" => ops::op_publish_decision(&request),
        "initializeError" => ops::op_initialize_error(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_muse_client_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_muse_client_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
