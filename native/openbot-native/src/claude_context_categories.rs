use serde_json::{Map, Value, json};
use std::ffi::{CStr, CString, c_char};
use std::panic::catch_unwind;
use std::ptr;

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

fn finite_number(value: &Value, key: &str) -> Option<f64> {
    value.get(key)?.as_f64().filter(|n| n.is_finite())
}

fn optional_finite_number(value: &Value, key: &str) -> Option<f64> {
    match value.get(key) {
        None | Some(Value::Null) => Some(0.0),
        Some(_) => finite_number(value, key),
    }
}

fn set_token(tokens: &mut Vec<(&'static str, f64)>, category: &'static str, value: f64) {
    if let Some(entry) = tokens.iter_mut().find(|(name, _)| *name == category) {
        entry.1 = value;
    } else {
        tokens.push((category, value));
    }
}

fn run_aggregate(request: &Value) -> Option<Value> {
    let total_tokens = finite_number(request, "totalTokens")?;
    let rows = request.get("categories")?.as_array()?;
    let mut tokens: Vec<(&'static str, f64)> = Vec::new();
    for row in rows {
        let name = row.get("name")?.as_str()?;
        let row_tokens = finite_number(row, "tokens")?;
        let is_deferred = match row.get("isDeferred") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(flag)) => *flag,
            Some(_) => return None,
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
        let breakdown_total = optional_finite_number(request, "toolCallTokens")?
            + optional_finite_number(request, "toolResultTokens")?;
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
                let mut entry = Map::new();
                entry.insert("category".to_string(), Value::String((*category).to_string()));
                entry.insert("tokens".to_string(), Value::Number(serde_json::Number::from_f64(*value)?));
                entries.push(Value::Object(entry));
            }
        }
    }
    Some(json!({ "valid": !invalid, "entries": entries }))
}

fn handle(request: &Value) -> Option<Value> {
    match request.get("op")?.as_str()? {
        "claudeContextCategories" => run_aggregate(request),
        _ => None,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_claude_context_categories_v1(
    input: *const c_char,
) -> *mut c_char {
    if input.is_null() {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let raw = unsafe { CStr::from_ptr(input) }.to_bytes();
        let request: Value = serde_json::from_slice(raw).ok()?;
        let response = handle(&request)?;
        CString::new(serde_json::to_vec(&response).ok()?).ok()
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aggregates_categories_splits_tool_results_and_allows_utf8_names() {
        let response = handle(&json!({
            "op": "claudeContextCategories",
            "totalTokens": 1000,
            "categories": [
                { "name": "System prompt", "tokens": 200, "isDeferred": false },
                { "name": "Messages", "tokens": 500, "isDeferred": false },
                { "name": "Sección desconocida", "tokens": 50, "isDeferred": false }
            ],
            "toolCallTokens": 100,
            "toolResultTokens": 50
        }))
        .unwrap();
        assert_eq!(response["valid"], true);
        let entries = response["entries"].as_array().unwrap();
        assert!(entries.iter().any(|e| e["category"] == "toolResults" && e["tokens"] == 150.0));
        assert!(entries.iter().any(|e| e["category"] == "messages" && e["tokens"] == 350.0));
        assert!(entries.iter().any(|e| e["category"] == "other" && e["tokens"] == 300.0));
    }
}
