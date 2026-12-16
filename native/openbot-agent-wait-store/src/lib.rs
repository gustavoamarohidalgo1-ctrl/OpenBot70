use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn required_string(row: &Map<String, Value>, key: &str) -> Result<String, String> {
    match row.get(key) {
        Some(Value::String(text)) => Ok(text.clone()),
        _ => Err("invalidRequest".to_string()),
    }
}

fn optional_string(row: &Map<String, Value>, key: &str) -> Result<Value, String> {
    match row.get(key) {
        Some(Value::String(text)) => Ok(Value::String(text.clone())),
        Some(Value::Null) => Ok(Value::Null),
        _ => Err("invalidRequest".to_string()),
    }
}

fn run(request: Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(|| "invalidRequest".to_string())?;
    if record.get("op").and_then(Value::as_str) != Some("wait") {
        return Err("invalidRequest".to_string());
    }
    let row = record
        .get("row")
        .and_then(Value::as_object)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let mut wait = Map::new();
    wait.insert(
        "id".to_string(),
        Value::String(required_string(row, "wait_id")?),
    );
    wait.insert(
        "agentId".to_string(),
        Value::String(required_string(row, "agent_id")?),
    );
    wait.insert(
        "note".to_string(),
        Value::String(required_string(row, "note")?),
    );
    wait.insert(
        "requestMessageId".to_string(),
        Value::String(required_string(row, "request_delivery_id")?),
    );
    wait.insert(
        "requestText".to_string(),
        Value::String(required_string(row, "request_text")?),
    );
    wait.insert("routineId".to_string(), optional_string(row, "routine_id")?);
    wait.insert(
        "createdAt".to_string(),
        Value::String(required_string(row, "created_at")?),
    );
    wait.insert("wokenAt".to_string(), optional_string(row, "woken_at")?);
    wait.insert(
        "wakeDeliveryId".to_string(),
        optional_string(row, "wake_delivery_id")?,
    );
    let mut out = Map::new();
    out.insert("wait".to_string(), Value::Object(wait));
    Ok(Value::Object(out))
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_agent_wait_store_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_agent_wait_store_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
        Err(_) => serde_json::json!({ "ok": false, "code": "internal".to_string() }).to_string(),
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
