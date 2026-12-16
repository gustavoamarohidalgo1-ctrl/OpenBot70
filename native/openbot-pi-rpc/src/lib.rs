use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};






fn value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn pr_op_pi_record(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let line = record.get("line").and_then(Value::as_str).unwrap_or("");
    let Ok(parsed) = serde_json::from_str::<Value>(line) else {
        return value_result(Value::Null);
    };
    match parsed.as_object() {
        Some(info) if info.get("type").map_or(false, Value::is_string) => value_result(parsed),
        _ => value_result(Value::Null),
    }
}

fn pr_op_record_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if record.get("valueType").and_then(Value::as_str) != Some("response") {
        "emit"
    } else if !flag("idIsString") || !flag("hasPending") {
        "ignore"
    } else if flag("successTrue") {
        "resolve"
    } else {
        "reject"
    };
    value_result(Value::String(code.to_string()))
}

fn pr2_op_transform_error_branch(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let hint = record
        .get("hint")
        .and_then(Value::as_str)
        .unwrap_or("");
    let branch = match hint {
        "message" => "messageHint",
        "stalled" => "stalled",
        "provider_exited" => "providerExited",
        _ => "classify",
    };
    let mut out = Map::new();
    out.insert("branch".to_string(), Value::String(branch.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn pr2_op_failure_text_branch(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let branch = if flag("messagePresent") && !flag("providerIsPi") && flag("is401") {
        "keyRefused"
    } else if flag("messagePresent") && !flag("providerIsPi") && flag("is402Afford") {
        "lowCredit"
    } else if flag("messagePresent") && !flag("providerIsPi") && flag("is402") {
        "noBalance"
    } else if flag("refusedFound") {
        "refused"
    } else if flag("contextTooSmall") {
        "contextTooSmall"
    } else {
        "redacted"
    };
    let mut out = Map::new();
    out.insert("branch".to_string(), Value::String(branch.to_string()));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn pr2_op_daemon_gone_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let emit_exit = !flag("stopping") && !flag("exitEmitted");
    let mut out = Map::new();
    out.insert("emitExit".to_string(), Value::Bool(emit_exit));
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn pr2_op_daemon_call_guard(request: &Value) -> Result<Value, String> {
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
        "transformErrorBranch" => pr2_op_transform_error_branch(&request),
        "daemonCallGuard" => pr2_op_daemon_call_guard(&request),
        "daemonGoneDecision" => pr2_op_daemon_gone_decision(&request),
        "failureTextBranch" => pr2_op_failure_text_branch(&request),
        "piRecord" => pr_op_pi_record(&request),
        "recordDecision" => pr_op_record_decision(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_pi_rpc_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_pi_rpc_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
