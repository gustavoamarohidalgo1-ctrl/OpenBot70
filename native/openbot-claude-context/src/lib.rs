use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn category_for_name(name: &str) -> Option<&'static str> {
    match name {
        "System prompt" => Some("systemPrompt"),
        "Memory files" => Some("memoryFiles"),
        "System tools" | "MCP tools" => Some("tools"),
        "Skills" | "Custom agents" => Some("skills"),
        "Messages" => Some("messages"),
        _ => None,
    }
}

fn number_field(value: &Value, key: &str) -> Result<f64, String> {
    let number = value
        .get(key)
        .and_then(Value::as_f64)
        .ok_or_else(|| "invalidRequest".to_string())?;
    if !number.is_finite() {
        return Err("invalidRequest".to_string());
    }
    Ok(number)
}

fn optional_number_field(value: &Value, key: &str) -> Result<f64, String> {
    match value.get(key) {
        None | Some(Value::Null) => Ok(0.0),
        Some(_) => number_field(value, key),
    }
}

fn set_token(tokens: &mut Vec<(&'static str, f64)>, category: &'static str, value: f64) {
    if let Some(entry) = tokens.iter_mut().find(|(name, _)| *name == category) {
        entry.1 = value;
    } else {
        tokens.push((category, value));
    }
}

fn aggregate(request: &Value) -> Result<Value, String> {
    let total_tokens = number_field(request, "totalTokens")?;
    let rows = request
        .get("categories")
        .and_then(Value::as_array)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let mut tokens: Vec<(&'static str, f64)> = Vec::new();
    for row in rows {
        let name = row
            .get("name")
            .and_then(Value::as_str)
            .ok_or_else(|| "invalidRequest".to_string())?;
        if !name.is_ascii() {
            return Err("invalidRequest".to_string());
        }
        let row_tokens = number_field(row, "tokens")?;
        let is_deferred = match row.get("isDeferred") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(flag)) => *flag,
            Some(_) => return Err("invalidRequest".to_string()),
        };
        if is_deferred {
            continue;
        }
        if let Some(category) = category_for_name(name) {
            let current = tokens
                .iter()
                .find(|(existing, _)| *existing == category)
                .map(|(_, value)| *value)
                .unwrap_or(0.0);
            set_token(&mut tokens, category, current + row_tokens);
        }
    }
    let sum: f64 = tokens.iter().map(|(_, value)| *value).sum();
    let excess = sum - total_tokens;
    let messages_before = tokens
        .iter()
        .find(|(name, _)| *name == "messages")
        .map(|(_, value)| *value)
        .unwrap_or(0.0);
    let messages = messages_before - excess.max(0.0);
    let invalid = messages < 0.0;
    if !invalid {
        if tokens.iter().any(|(name, _)| *name == "messages") {
            set_token(&mut tokens, "messages", messages);
        }
        let breakdown_total = optional_number_field(request, "toolCallTokens")?
            + optional_number_field(request, "toolResultTokens")?;
        let tool_results = messages.min(breakdown_total);
        if tool_results > 0.0 {
            set_token(&mut tokens, "toolResults", tool_results);
            set_token(&mut tokens, "messages", messages - tool_results);
        }
        if excess < 0.0 {
            set_token(&mut tokens, "other", -excess);
        }
    }
    let mut entries = Vec::new();
    if !invalid {
        for (category, value) in &tokens {
            if *value > 0.0 {
                let number = Value::Number(
                    serde_json::Number::from_f64(*value).ok_or_else(|| "invalidRequest".to_string())?,
                );
                let mut entry = Map::new();
                entry.insert("category".to_string(), Value::String(category.to_string()));
                entry.insert("tokens".to_string(), number);
                entries.push(Value::Object(entry));
            }
        }
    }
    let mut result = Map::new();
    result.insert("valid".to_string(), Value::Bool(!invalid));
    result.insert("entries".to_string(), Value::Array(entries));
    Ok(Value::Object(result))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "claudeContextCategories" => aggregate(&request),
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_claude_context_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_claude_context_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
