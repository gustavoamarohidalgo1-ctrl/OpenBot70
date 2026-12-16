mod ops;

use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

pub(crate) fn cd_value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn cd_op_bridge_tool_names(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let channel_tools = record.get("channelTools") == Some(&Value::Bool(true));
    let texts = |key: &str| -> Vec<String> {
        record
            .get(key)
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|text| text.to_string())
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut names: Vec<Value> = texts("visibleNames")
        .into_iter()
        .filter(|name| name != "ask_user")
        .map(Value::String)
        .collect();
    if channel_tools {
        for name in texts("channelToolNames") {
            if name == "channel_result" || name == "channel_reply" {
                names.push(Value::String(name));
            }
        }
    }
    let mut out = Map::new();
    out.insert("names".to_string(), Value::Array(names));
    cd_value_result(Value::Object(out))
}

fn cd_op_probe_env_merge(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut env = Map::new();
    if let Some(entries) = record.get("stateEntries").and_then(Value::as_array) {
        for entry in entries {
            if entry.get("present") != Some(&Value::Bool(true)) {
                continue;
            }
            let key = entry
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let value = entry
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            env.insert(key, Value::String(value));
        }
    }
    if let Some(entries) = record.get("environmentEntries").and_then(Value::as_array) {
        for entry in entries {
            let key = entry
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let value = entry
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            env.insert(key, Value::String(value));
        }
    }
    let mut out = Map::new();
    out.insert("env".to_string(), Value::Object(env));
    cd_value_result(Value::Object(out))
}

fn cd_op_daemon_call_decision(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if !flag("methodIsStart") && !flag("ready") {
        "waitReady"
    } else {
        "callNow"
    };
    let mut out = Map::new();
    out.insert("code".to_string(), Value::String(code.to_string()));
    cd_value_result(Value::Object(out))
}

fn cd_op_call_now_guard(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let closed = !flag("childPresent") || flag("exitCodePresent") || !flag("stdinPresent");
    let mut out = Map::new();
    out.insert("closed".to_string(), Value::Bool(closed));
    cd_value_result(Value::Object(out))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "callNowGuard" => cd_op_call_now_guard(&request),
        "daemonCallDecision" => cd_op_daemon_call_decision(&request),
        "probeEnvMerge" => cd_op_probe_env_merge(&request),
        "bridgeToolNames" => cd_op_bridge_tool_names(&request),
        _ => ops::run(op, &request),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_claude_daemon_client_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_claude_daemon_client_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
