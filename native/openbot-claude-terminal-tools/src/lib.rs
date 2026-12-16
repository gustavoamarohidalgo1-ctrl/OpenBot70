use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn field_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn field_bool(value: &Value, key: &str) -> Option<bool> {
    value.get(key).and_then(Value::as_bool)
}

fn field_opt_str<'a>(value: &'a Value, key: &str) -> Option<Option<&'a str>> {
    match value.get(key) {
        Some(Value::Null) => Some(None),
        Some(other) => other.as_str().map(Some),
        None => None,
    }
}

fn field_str_array(value: &Value, key: &str) -> Option<Vec<String>> {
    let items = value.get(key)?.as_array()?;
    let mut result = Vec::with_capacity(items.len());
    for item in items {
        result.push(item.as_str()?.to_string());
    }
    Some(result)
}

fn terminal_tools(channel_tools: bool, no_update_tool: &str, channel_tool_list: &[String]) -> Vec<String> {
    let mut result = vec![no_update_tool.to_string()];
    if channel_tools {
        result.extend(channel_tool_list.iter().cloned());
    }
    result
}


fn channel_tool_names(names: &[String], terminal_names: &[String]) -> Vec<String> {
    names
        .iter()
        .filter(|name| terminal_names.iter().any(|terminal| terminal == &format!("mcp__openbot__{name}")))
        .cloned()
        .collect()
}

fn refusal_decision(
    is_openbot: bool,
    is_terminal: bool,
    parsed_ok: bool,
    is_no_update: bool,
    status: Option<&str>,
    accepted: Option<bool>,
) -> bool {
    if !is_openbot || !is_terminal || !parsed_ok {
        return false;
    }
    if is_no_update {
        status != Some("quiet")
    } else {
        accepted == Some(false)
    }
}


fn bool_result(value: bool) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(value));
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
        "terminalTools" => {
            let channel_tools = field_bool(&request, "channelTools").ok_or_else(|| "invalidRequest".to_string())?;
            let no_update_tool = field_str(&request, "noUpdateTool").ok_or_else(|| "invalidRequest".to_string())?;
            let channel_tools_list = field_str_array(&request, "channelToolsList").ok_or_else(|| "invalidRequest".to_string())?;
            let mut result = vec![no_update_tool.to_string()];
            if channel_tools {
                result.extend(channel_tools_list);
            }
            array_result(result)
        }
        "channelToolNames" => {
            let names = field_str_array(&request, "names").ok_or_else(|| "invalidRequest".to_string())?;
            let terminal_names = field_str_array(&request, "terminalNames").ok_or_else(|| "invalidRequest".to_string())?;
            array_result(channel_tool_names(&names, &terminal_names))
        }
        "terminalRefusal" => {
            let is_openbot = field_bool(&request, "isOpenBot").ok_or_else(|| "invalidRequest".to_string())?;
            let is_terminal = field_bool(&request, "isTerminal").ok_or_else(|| "invalidRequest".to_string())?;
            let parsed_ok = field_bool(&request, "parsedOk").ok_or_else(|| "invalidRequest".to_string())?;
            let is_no_update = field_bool(&request, "isNoUpdate").ok_or_else(|| "invalidRequest".to_string())?;
            let status = field_opt_str(&request, "status").ok_or_else(|| "invalidRequest".to_string())?;
            let accepted = request.get("accepted").and_then(Value::as_bool);
            bool_result(refusal_decision(is_openbot, is_terminal, parsed_ok, is_no_update, status, accepted))
        }
        "terminalRefusalContent" => {
            let is_openbot = field_bool(&request, "isOpenBot").ok_or_else(|| "invalidRequest".to_string())?;
            let is_terminal = field_bool(&request, "isTerminal").ok_or_else(|| "invalidRequest".to_string())?;
            let is_no_update = field_bool(&request, "isNoUpdate").ok_or_else(|| "invalidRequest".to_string())?;
            let (parsed_ok, status, accepted) = match request.get("firstText").and_then(Value::as_str) {
                Some(text) => match serde_json::from_str::<Value>(text) {
                    Ok(Value::Object(record)) => (
                        true,
                        record.get("status").and_then(Value::as_str).map(str::to_string),
                        record.get("accepted").and_then(Value::as_bool),
                    ),
                    _ => (false, None, None),
                },
                None => (false, None, None),
            };
            bool_result(refusal_decision(
                is_openbot,
                is_terminal,
                parsed_ok,
                is_no_update,
                status.as_deref(),
                accepted,
            ))
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_claude_terminal_tools_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_claude_terminal_tools_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
