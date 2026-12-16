use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn fold_decision(input: &Map<String, Value>) -> Value {
    let tool_known = input.get("toolKnown").and_then(Value::as_bool) == Some(true);
    let has_turn = input.get("hasTurn").and_then(Value::as_bool) == Some(true);
    let mut out = Map::new();
    if !tool_known || has_turn {
        out.insert("start".to_string(), Value::Bool(false));
        return Value::Object(out);
    }
    let empty = Map::new();
    let call_input = input.get("callInput").and_then(Value::as_object).unwrap_or(&empty);
    let text_of = |key: &str| -> Option<String> {
        call_input
            .get(key)
            .and_then(Value::as_str)
            .map(|text| text.to_string())
    };
    let agent_type = text_of("subagent_type");
    let title = match text_of("description") {
        Some(text) => text,
        None => agent_type.clone().unwrap_or_default(),
    };
    out.insert("start".to_string(), Value::Bool(true));
    out.insert("title".to_string(), Value::String(title));
    out.insert(
        "agentType".to_string(),
        match agent_type {
            Some(text) => Value::String(text),
            None => Value::Null,
        },
    );
    out.insert(
        "prompt".to_string(),
        match text_of("prompt") {
            Some(text) => Value::String(text),
            None => Value::Null,
        },
    );
    out.insert(
        "background".to_string(),
        Value::Bool(call_input.get("run_in_background").and_then(Value::as_bool) == Some(true)),
    );
    Value::Object(out)
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "foldClaudeSubagentAll" => {
            let input = request
                .get("input")
                .and_then(Value::as_object)
                .ok_or_else(|| "invalidRequest".to_string())?;
            value_result(fold_decision(input))
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_fold_claude_subagent_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_fold_claude_subagent_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
