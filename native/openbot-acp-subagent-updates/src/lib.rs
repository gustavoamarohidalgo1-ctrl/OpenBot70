use serde_json::{Map, Value};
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

fn nullable_string_field(parent: &Value, name: &str) -> Result<Option<String>, String> {
    match parent.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.clone())),
        Some(_) => Err(invalid()),
    }
}

fn string_list_field(parent: &Value, name: &str) -> Result<Vec<String>, String> {
    let raw = match parent.get(name) {
        Some(Value::Array(items)) => items,
        _ => return Err(invalid()),
    };
    let mut out = Vec::with_capacity(raw.len());
    for item in raw {
        match item {
            Value::String(text) => out.push(text.clone()),
            _ => return Err(invalid()),
        }
    }
    Ok(out)
}

fn trim_js_ascii(text: &str) -> &str {
    text.trim_matches(|ch: char| matches!(ch, ' ' | '\t' | '\n' | '\u{b}' | '\u{c}' | '\r'))
}

fn joined_text(request: &Value) -> Result<Value, String> {
    let texts = string_list_field(request, "texts")?;
    let joined = texts
        .into_iter()
        .filter(|text| !text.is_empty())
        .collect::<Vec<String>>()
        .join("\n");
    let mut result = Map::new();
    result.insert("text".to_string(), Value::String(joined));
    Ok(Value::Object(result))
}

fn json_record(request: &Value) -> Result<Value, String> {
    let text = string_field(request, "text")?;
    let record = if !trim_js_ascii(&text).starts_with('{') {
        Value::Null
    } else {
        match serde_json::from_str::<Value>(&text) {
            Ok(value @ Value::Object(_)) => value,
            _ => Value::Null,
        }
    };
    let mut result = Map::new();
    result.insert("record".to_string(), record);
    Ok(Value::Object(result))
}

fn first_string(request: &Value) -> Result<Value, String> {
    let raw = match request.get("values") {
        Some(Value::Array(items)) => items,
        _ => return Err(invalid()),
    };
    let mut selected: Option<String> = None;
    for item in raw {
        let value = match item {
            Value::Null => None,
            Value::String(text) => Some(text.clone()),
            _ => return Err(invalid()),
        };
        if let Some(text) = value
            && !trim_js_ascii(&text).is_empty() {
                selected = Some(text);
                break;
            }
    }
    let mut result = Map::new();
    result.insert(
        "value".to_string(),
        selected.map(Value::String).unwrap_or(Value::Null),
    );
    Ok(Value::Object(result))
}

fn title_verdict(request: &Value) -> Result<Value, String> {
    let names = string_list_field(request, "names")?;
    let name = string_field(request, "name")?;
    let mut kind = "none";
    let mut value: Option<String> = None;
    for tool in &names {
        if name == *tool {
            kind = "exact";
            value = Some(String::new());
            break;
        }
        let prefix = format!("{tool}: ");
        if name.starts_with(prefix.as_str()) {
            kind = "prefix";
            value = Some(trim_js_ascii(&name[tool.len() + 2..]).to_string());
            break;
        }
    }
    let mut result = Map::new();
    result.insert("kind".to_string(), Value::String(kind.to_string()));
    result.insert(
        "value".to_string(),
        value.map(Value::String).unwrap_or(Value::Null),
    );
    Ok(Value::Object(result))
}

fn step_kind(request: &Value) -> Result<Value, String> {
    let kind = nullable_string_field(request, "kind")?;
    let step = match kind.as_deref() {
        Some("read") => "read",
        Some("search") => "search",
        Some("edit" | "delete" | "move") => "edit",
        Some("execute") => "command",
        Some("fetch") => "web",
        Some("think") => "thinking",
        _ => "tool",
    };
    let mut result = Map::new();
    result.insert("step".to_string(), Value::String(step.to_string()));
    Ok(Value::Object(result))
}

fn asu_op_take_launch(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let title = record.get("title").and_then(Value::as_str).unwrap_or("");
    let entries = record.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut result = Map::new();
    for entry in &entries {
        let Some(pair) = entry.as_array() else {
            continue;
        };
        if pair.len() != 2 {
            continue;
        }
        let launch = pair[1].as_object().cloned().unwrap_or_default();
        if launch.get("title").and_then(Value::as_str) == Some(title) {
            result.insert("value".to_string(), Value::String(pair[0].as_str().unwrap_or("").to_string()));
            return Ok(Value::Object(result));
        }
    }
    result.insert("value".to_string(), Value::Null);
    Ok(Value::Object(result))
}

fn run(request: Value) -> Result<Value, String> {
    let serialized = serde_json::to_string(&request).map_err(|_| invalid())?;
    if !serialized.is_ascii() {
        return Err(invalid());
    }
    let op = request.get("op").and_then(Value::as_str).unwrap_or("").to_string();
    match op.as_str() {
        "takeLaunch" => asu_op_take_launch(&request),
        "joinedText" => joined_text(&request),
        "jsonRecord" => json_record(&request),
        "firstString" => first_string(&request),
        "titleVerdict" => title_verdict(&request),
        "stepKind" => step_kind(&request),
        _ => Err(invalid()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_acp_subagent_updates_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_acp_subagent_updates_next(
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
