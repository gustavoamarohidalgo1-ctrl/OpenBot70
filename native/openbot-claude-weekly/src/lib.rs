use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn field_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn field_opt_str<'a>(value: &'a Value, key: &str) -> Option<Option<&'a str>> {
    match value.get(key) {
        Some(Value::Null) => Some(None),
        Some(other) => other.as_str().map(Some),
        None => None,
    }
}


fn weekly_keys(model: Option<&str>) -> Vec<String> {
    let name = model.unwrap_or("").to_lowercase();
    if name.contains("sonnet") {
        vec!["seven_day_sonnet".to_string(), "seven_day".to_string()]
    } else {
        vec!["seven_day".to_string()]
    }
}

fn reset_seconds(value: Option<f64>) -> f64 {
    match value {
        Some(value) if value.is_finite() && value > 0.0 => {
            if value > 100_000_000_000.0 {
                value / 1_000.0
            } else {
                value
            }
        }
        _ => -1.0,
    }
}


fn number_result(value: f64) -> Result<Value, String> {
    let number = serde_json::Number::from_f64(value).ok_or_else(|| "invalidRequest".to_string())?;
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Number(number));
    Ok(Value::Object(result))
}

fn array_result(value: Vec<String>) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert(
        "value".to_string(),
        Value::Array(value.into_iter().map(Value::String).collect()),
    );
    Ok(Value::Object(result))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "weeklyKeys" => {
            let model = field_opt_str(&request, "model").ok_or_else(|| "invalidRequest".to_string())?;
            array_result(weekly_keys(model))
        }
        "resetSeconds" => {
            let value = request.get("value").and_then(Value::as_f64);
            number_result(reset_seconds(value))
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_claude_weekly_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_claude_weekly_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
