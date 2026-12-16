use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn field_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

enum LineRest {
    Failed(String),
    Reauth,
}

fn parse_line(line: &str) -> Option<(String, LineRest)> {
    let trimmed = line.trim_start_matches(|value: char| value.is_whitespace());
    if trimmed.len() == line.len() || trimmed.is_empty() {
        return None;
    }
    let colon = trimmed.find(": ")?;
    let token = &trimmed[..colon];
    if token.is_empty() || token.chars().any(|value| value.is_whitespace()) {
        return None;
    }
    let rest = &trimmed[colon + 2..];
    let kind = if rest == "failed" {
        LineRest::Failed(String::new())
    } else if rest == "needs sign-in" {
        LineRest::Reauth
    } else {
        let error = rest.strip_prefix("failed: ")?;
        LineRest::Failed(error.to_string())
    };
    Some((token.to_string(), kind))
}

fn failure_object(name: &str, rest: &LineRest) -> Value {
    let mut out = Map::new();
    out.insert("name".to_string(), Value::String(name.to_string()));
    out.insert("status".to_string(), Value::String("failed".to_string()));
    match rest {
        LineRest::Failed(error) => {
            out.insert("error".to_string(), Value::String(error.clone()));
        }
        LineRest::Reauth => {
            out.insert("error".to_string(), Value::String(String::new()));
            out.insert(
                "failureReason".to_string(),
                Value::String("reauthenticationRequired".to_string()),
            );
        }
    }
    Value::Object(out)
}

fn start_failures(message: &str, entries: &[Value]) -> Result<Value, String> {
    let mut pairs: Vec<(&str, &str)> = Vec::new();
    for item in entries {
        let Some(pair) = item.as_array() else {
            return Err("invalidRequest".to_string());
        };
        if pair.len() != 2 {
            return Err("invalidRequest".to_string());
        }
        let Some(key) = pair[0].as_str() else {
            return Err("invalidRequest".to_string());
        };
        let Some(name) = pair[1].as_str() else {
            return Err("invalidRequest".to_string());
        };
        pairs.push((key, name));
    }
    let mut failures: Vec<Value> = Vec::new();
    if !message.starts_with("MCP servers need attention:") {
        return Ok(Value::Array(failures));
    }
    for line in message.split('\n') {
        let Some((token, rest)) = parse_line(line) else {
            continue;
        };
        let Some((_, name)) = pairs.iter().find(|(key, _)| *key == token) else {
            continue;
        };
        failures.push(failure_object(name, &rest));
    }
    Ok(Value::Array(failures))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "piMcpStartFailures" => {
            let message = field_str(&request, "message").ok_or_else(|| "invalidRequest".to_string())?;
            let entries = request
                .get("entries")
                .and_then(Value::as_array)
                .ok_or_else(|| "invalidRequest".to_string())?;
            let mut result = Map::new();
            result.insert("value".to_string(), start_failures(message, entries)?);
            Ok(Value::Object(result))
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_pi_mcp_start_failures_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_pi_mcp_start_failures_next(
    request: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> c_int {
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
