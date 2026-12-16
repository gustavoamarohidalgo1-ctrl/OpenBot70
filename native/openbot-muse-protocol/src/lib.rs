use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn required_string(record: &Map<String, Value>, field: &str) -> Result<String, String> {
    match record.get(field) {
        Some(Value::String(value)) => Ok(value.clone()),
        _ => Err("invalidRequest".to_string()),
    }
}

fn optional_string(record: &Map<String, Value>, field: &str) -> Result<Option<String>, String> {
    match record.get(field) {
        Some(Value::String(value)) => Ok(Some(value.clone())),
        Some(Value::Null) | None => Ok(None),
        Some(_) => Err("invalidRequest".to_string()),
    }
}

fn thread_item(item: &Value) -> Result<Value, String> {
    let record = item.as_object().ok_or_else(|| "invalidRequest".to_string())?;
    let id = required_string(record, "itemId")?;
    let kind = required_string(record, "kind")?;
    let status = required_string(record, "status")?;
    let text = optional_string(record, "text")?;
    let tool = optional_string(record, "tool")?;
    let args = optional_string(record, "args")?;
    let visible = optional_string(record, "visibleOutput")?;
    let command = optional_string(record, "commandText")?;
    let failure = optional_string(record, "failureReason")?;
    let exit_code = match record.get("exitCode") {
        Some(Value::Number(value)) => Some(Value::Number(value.clone())),
        Some(Value::Null) | None => None,
        Some(_) => return Err("invalidRequest".to_string()),
    };
    let summary: Vec<String> = match record.get("summary") {
        Some(Value::Array(values)) => values
            .iter()
            .map(|value| match value {
                Value::String(text) => Ok(text.clone()),
                _ => Err("invalidRequest".to_string()),
            })
            .collect::<Result<Vec<String>, String>>()?,
        Some(Value::Null) | None => Vec::new(),
        Some(_) => return Err("invalidRequest".to_string()),
    };
    let mut out = Map::new();
    out.insert("type".to_string(), Value::String(kind.clone()));
    out.insert("id".to_string(), Value::String(id));
    out.insert("status".to_string(), Value::String(status));
    match kind.as_str() {
        "agentMessage" => {
            out.insert("type".to_string(), Value::String("agentMessage".to_string()));
            out.insert("text".to_string(), Value::String(text.unwrap_or_default()));
        }
        "userMessage" => {
            out.insert("type".to_string(), Value::String("userMessage".to_string()));
            let mut content = Map::new();
            content.insert("type".to_string(), Value::String("inputText".to_string()));
            content.insert("text".to_string(), Value::String(text.unwrap_or_default()));
            out.insert("content".to_string(), Value::Array(vec![Value::Object(content)]));
        }
        "reasoning" => {
            out.insert("type".to_string(), Value::String("reasoning".to_string()));
            let entries = summary
                .into_iter()
                .map(|value| {
                    let mut entry = Map::new();
                    entry.insert("type".to_string(), Value::String("summaryText".to_string()));
                    entry.insert("text".to_string(), Value::String(value));
                    Value::Object(entry)
                })
                .collect();
            out.insert("summary".to_string(), Value::Array(entries));
        }
        "userShell" | "commandExecution" => {
            out.insert("type".to_string(), Value::String("commandExecution".to_string()));
            out.insert("command".to_string(), Value::String(command.unwrap_or_default()));
            out.insert("aggregatedOutput".to_string(), Value::String(visible.unwrap_or_default()));
            out.insert("exitCode".to_string(), exit_code.unwrap_or(Value::Null));
        }
        "compaction" => {
            out.insert("type".to_string(), Value::String("contextCompaction".to_string()));
        }
        _ => {
            out.insert("type".to_string(), Value::String("mcpToolCall".to_string()));
            out.insert("server".to_string(), Value::String("muse".to_string()));
            out.insert("tool".to_string(), Value::String(tool.unwrap_or(kind)));
            out.insert("arguments".to_string(), Value::String(args.unwrap_or_default()));
            out.insert(
                "result".to_string(),
                Value::String(visible.or(text).unwrap_or_default()),
            );
            out.insert(
                "error".to_string(),
                failure.map(Value::String).unwrap_or(Value::Null),
            );
        }
    }
    Ok(Value::Object(out))
}

fn run(request: Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(|| "invalidRequest".to_string())?;
    if record.get("op").and_then(Value::as_str) != Some("threadItem") {
        return Err("invalidRequest".to_string());
    }
    let item = record.get("item").ok_or_else(|| "invalidRequest".to_string())?;
    thread_item(item)
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_muse_protocol_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_muse_protocol_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
