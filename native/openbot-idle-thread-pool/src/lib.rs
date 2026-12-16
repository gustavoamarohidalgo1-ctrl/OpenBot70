use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn invalid() -> String {
    "invalidRequest".to_string()
}

fn string_field(parent: &Value, name: &str) -> Result<String, String> {
    match parent.get(name) {
        Some(Value::String(text)) => Ok(text.clone()),
        _ => Err(invalid()),
    }
}

fn bool_field(parent: &Value, name: &str) -> Result<bool, String> {
    match parent.get(name) {
        Some(Value::Bool(value)) => Ok(*value),
        _ => Err(invalid()),
    }
}

fn finite_field(parent: &Value, name: &str) -> Result<f64, String> {
    match parent.get(name) {
        Some(Value::Number(number)) => {
            let value = number.as_f64().ok_or_else(invalid)?;
            if value.is_finite() {
                Ok(value)
            } else {
                Err(invalid())
            }
        }
        _ => Err(invalid()),
    }
}

fn arm_timer(request: &Value) -> Result<Value, String> {
    let can_release = bool_field(request, "canRelease")?;
    let mut result = Map::new();
    result.insert("arm".to_string(), Value::Bool(can_release));
    Ok(Value::Object(result))
}

fn idle_thread(request: &Value) -> Result<Value, String> {
    let registered = bool_field(request, "registered")?;
    let has_active_turn = bool_field(request, "hasActiveTurn")?;
    let starting = bool_field(request, "starting")?;
    let mut result = Map::new();
    result.insert(
        "idle".to_string(),
        Value::Bool(registered && !has_active_turn && !starting),
    );
    Ok(Value::Object(result))
}

struct Entry {
    id: String,
    idle_since: f64,
}

fn release_over(request: &Value) -> Result<Value, String> {
    let limit = finite_field(request, "limit")?;
    let raw = match request.get("entries") {
        Some(Value::Array(items)) => items,
        _ => return Err(invalid()),
    };
    let mut idle: Vec<Entry> = Vec::new();
    for item in raw {
        let id = string_field(item, "id")?;
        let has_timer = bool_field(item, "hasTimer")?;
        let idle_since = finite_field(item, "idleSince")?;
        let is_idle = bool_field(item, "isIdle")?;
        if has_timer && idle_since > 0.0 && is_idle {
            idle.push(Entry { id, idle_since });
        }
    }
    idle.sort_by(|left, right| {
        left.idle_since
            .partial_cmp(&right.idle_since)
            .unwrap_or(Ordering::Equal)
    });
    let excess = idle.len() as f64 - limit;
    let count = if excess <= 0.0 {
        0
    } else {
        (excess as usize).min(idle.len())
    };
    let ids: Vec<Value> = idle[..count]
        .iter()
        .map(|entry| Value::String(entry.id.clone()))
        .collect();
    let mut result = Map::new();
    result.insert("ids".to_string(), Value::Array(ids));
    Ok(Value::Object(result))
}

fn is_released(request: &Value) -> Result<Value, String> {
    let has_snapshot = bool_field(request, "hasSnapshot")?;
    let has_thread = bool_field(request, "hasThread")?;
    let mut result = Map::new();
    result.insert(
        "released".to_string(),
        Value::Bool(has_snapshot && !has_thread),
    );
    Ok(Value::Object(result))
}

fn run(request: Value) -> Result<Value, String> {
    let serialized = serde_json::to_string(&request).map_err(|_| invalid())?;
    if !serialized.is_ascii() {
        return Err(invalid());
    }
    let op = request.get("op").and_then(Value::as_str).unwrap_or("").to_string();
    match op.as_str() {
        "armTimer" => arm_timer(&request),
        "idleThread" => idle_thread(&request),
        "releaseOver" => release_over(&request),
        "isReleased" => is_released(&request),
        _ => Err(invalid()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_idle_thread_pool_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_idle_thread_pool_next(
    request: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return -1;
    }
    let caught = std::panic::catch_unwind(|| -> Result<String, String> {
        let text = unsafe { CStr::from_ptr(request) }.to_str().map_err(|_| invalid())?;
        let value: Value = serde_json::from_str(text).map_err(|_| invalid())?;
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
