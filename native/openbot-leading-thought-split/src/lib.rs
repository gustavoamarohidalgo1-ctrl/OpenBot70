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

fn split_leading_thought(text: &str) -> Option<(String, String)> {
    let chars: Vec<char> = text.chars().collect();
    let start = chars.iter().position(|value| !value.is_whitespace()).unwrap_or(chars.len());
    let lead: String = chars[start..].iter().collect();
    if lead.is_empty() {
        return None;
    }
    let tags: [(&str, &str); 2] = [("<think>", "</think>"), ("<thinking>", "</thinking>")];
    let tag = tags.iter().find(|(open, _)| lead.starts_with(open))?;
    let opened = start + tag.0.chars().count();
    let held: Vec<char> = chars[opened..].to_vec();
    let close: Vec<char> = tag.1.chars().collect();
    let mut end: Option<usize> = None;
    if held.len() >= close.len() {
        for index in 0..=held.len() - close.len() {
            if held[index..index + close.len()] == close[..] {
                end = Some(index);
                break;
            }
        }
    }
    let end = end?;
    let thought_raw: String = held[..end].iter().collect();
    let thought = thought_raw.trim().to_string();
    let after: String = held[end + close.len()..].iter().collect();
    let answer = after.trim_start().to_string();
    Some((thought, answer))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "splitLeadingThought" => {
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let value = match split_leading_thought(text) {
                Some((thought, answer)) => {
                    let mut out = Map::new();
                    out.insert("thought".to_string(), Value::String(thought));
                    out.insert("answer".to_string(), Value::String(answer));
                    Value::Object(out)
                }
                None => Value::Null,
            };
            value_result(value)
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_leading_thought_split_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_leading_thought_split_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
