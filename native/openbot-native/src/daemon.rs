use ring::digest::{SHA256, digest};
use serde_json::Value;
use serde_json::value::RawValue;
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char};
use std::panic::catch_unwind;
use std::ptr;
use std::sync::OnceLock;

type Fields<'a> = HashMap<String, &'a RawValue>;

fn number(value: &RawValue) -> bool {
    matches!(value.get().as_bytes().first(), Some(b'-' | b'0'..=b'9'))
}

struct FrameCatalog {
    checksum: String,
    rules: Value,
}

impl FrameCatalog {
    fn load() -> Option<Self> {
        let rules: Value = serde_json::from_str(include_str!("../daemon-events.json")).ok()?;
        let hash = digest(&SHA256, &serde_json::to_vec(&rules).ok()?);
        let checksum = hash.as_ref().iter().map(|b| format!("{b:02x}")).collect();
        Some(Self { checksum, rules })
    }
}

fn string_value<'a>(value: Option<&&'a RawValue>) -> Option<&'a str> {
    value
        .copied()
        .map(RawValue::get)
        .filter(|v| v.starts_with('"'))
}

fn flag(fields: &Fields, key: &str) -> bool {
    fields.get(key).is_some_and(|v| v.get() == "true")
}

fn history_fragment(value: &RawValue) -> Option<String> {
    let fragment: Fields = serde_json::from_str(value.get()).ok()?;
    let turn_id = string_value(fragment.get("turnId")).unwrap_or(r#""""#);
    let status = string_value(fragment.get("status"))
        .map(|status| format!(r#","status":{status}"#))
        .unwrap_or_default();
    let complete = flag(&fragment, "complete");
    let mut items = String::new();
    if let Some(raw) = fragment.get("items").filter(|v| v.get().starts_with('[')) {
        let list: Vec<&RawValue> = serde_json::from_str(raw.get()).ok()?;
        for item in list.into_iter().filter(|item| item.get().starts_with('{')) {
            let fields: Fields = serde_json::from_str(item.get()).ok()?;
            if string_value(fields.get("type")).is_some() {
                if !items.is_empty() {
                    items.push(',');
                }
                items.push_str(item.get());
            }
        }
    }
    Some(format!(
        r#"{{"turnId":{turn_id}{status},"items":[{items}],"complete":{complete}}}"#
    ))
}

enum FieldError {
    Invalid,
    Unreadable,
}

fn project_fields(schema: &Value, fields: &Fields, legacy: bool) -> Result<String, FieldError> {
    use FieldError::{Invalid, Unreadable};
    let mut output = String::from("{");
    for (key, rule) in schema.as_object().ok_or(Unreadable)? {
        let current = fields.get(key);
        let raw = current.map(|v| v.get());
        let text = string_value(current);
        let numeric = current.filter(|v| number(v)).map(|v| v.get());
        let object = raw.filter(|v| v.starts_with('{'));
        let derived;
        let kind = rule
            .as_object()
            .and_then(|rule| rule.keys().next())
            .ok_or(Unreadable)?;
        let selected = match kind.as_str() {
            "text" => text.ok_or(Invalid)?,
            "number" => numeric.ok_or(Invalid)?,
            "record" => object.ok_or(Invalid)?,
            "id" => text.or(numeric).ok_or(Invalid)?,
            "flag" => {
                if flag(fields, key) {
                    "true"
                } else {
                    "false"
                }
            }
            "nullableText" => text.unwrap_or("null"),
            "nullableNumber" => numeric.unwrap_or("null"),
            "zero" => numeric.unwrap_or("0"),
            "recordOrEmpty" => object.unwrap_or("{}"),
            "defaultText" => {
                derived = rule.get("defaultText").ok_or(Unreadable)?.to_string();
                text.unwrap_or(&derived)
            }
            "input" => match raw {
                Some(v) => v,
                None => continue,
            },
            "optionalText" => match text {
                Some(v) => v,
                None => continue,
            },
            "optionalNumber" => match numeric {
                Some(v) => v,
                None => continue,
            },
            "alias" => match string_value(
                fields.get(
                    rule.get("alias")
                        .and_then(Value::as_str)
                        .ok_or(Unreadable)?,
                ),
            )
            .or(text)
            {
                Some(v) => v,
                None => continue,
            },
            "diagnostic" => text
                .or_else(|| string_value(fields.get("message")))
                .ok_or(Invalid)?,
            "plain" => {
                if flag(fields, "invalid") || flag(fields, "spawn") {
                    "true"
                } else {
                    "false"
                }
            }
            "history" if legacy => object.ok_or(Invalid)?,
            "history" => {
                let value = current
                    .filter(|v| v.get().starts_with('{'))
                    .ok_or(Invalid)?;
                derived = history_fragment(value).ok_or(Unreadable)?;
                &derived
            }
            "questions" if legacy => continue,
            "questions" => {
                if let Some(input) = fields.get("input").filter(|v| v.get().starts_with('{')) {
                    let body: Fields = serde_json::from_str(input.get()).map_err(|_| Unreadable)?;
                    body.get("questions")
                        .copied()
                        .map(RawValue::get)
                        .filter(|v| v.starts_with('['))
                        .unwrap_or("[]")
                } else {
                    "[]"
                }
            }
            _ => return Err(Unreadable),
        };
        if output.len() > 1 {
            output.push(',');
        }
        output.push('"');
        output.push_str(key);
        output.push_str("\":");
        output.push_str(selected);
    }
    output.push('}');
    Ok(output)
}

fn catalog() -> Option<&'static FrameCatalog> {
    static CATALOG: OnceLock<Option<FrameCatalog>> = OnceLock::new();
    CATALOG.get_or_init(FrameCatalog::load).as_ref()
}

fn daemon_line(input: &str) -> Option<String> {
    decode_frame(catalog()?, input, true)
}

fn daemon_frame(input: &str) -> Option<String> {
    let catalog = catalog()?;
    let (checksum, input) = input.split_once('\n')?;
    if checksum != catalog.checksum {
        return None;
    }
    decode_frame(catalog, input, false)
}

fn decode_frame(catalog: &FrameCatalog, input: &str, legacy: bool) -> Option<String> {
    let (profile, line) = input.split_once('\n')?;
    let fields: Fields = serde_json::from_str(line).ok()?;
    if let Some(event) =
        string_value(fields.get("event")).filter(|_| legacy || profile != "instructions")
    {
        let name: String = serde_json::from_str(event).ok()?;
        let Some(schema) = catalog
            .rules
            .get("events")?
            .get(profile)
            .and_then(|events| events.get(&name))
        else {
            return Some("{}".to_owned());
        };
        let optional =
            schema.as_object()?.is_empty() || (profile == "acpState" && name == "protocolError");
        let params: Fields = if legacy && optional {
            HashMap::new()
        } else {
            match fields.get("params").filter(|v| v.get().starts_with('{')) {
                Some(value) => serde_json::from_str(value.get()).ok()?,
                None if optional => HashMap::new(),
                None => return Some("{}".to_owned()),
            }
        };
        let body = match project_fields(schema, &params, legacy) {
            Ok(body) => body,
            Err(FieldError::Invalid) => return Some("{}".to_owned()),
            Err(FieldError::Unreadable) => return None,
        };
        let body = if legacy {
            fields.get("params").copied().map_or("null", RawValue::get)
        } else {
            &body
        };
        return Some(format!(r#"{{"event":{event},"params":{body}}}"#));
    }
    let Some(id) = fields.get("id").filter(|v| number(v)) else {
        return Some("{}".to_owned());
    };
    if let Some(error) = fields.get("error").filter(|v| v.get().starts_with('{')) {
        let Some(rule) = catalog
            .rules
            .get("errors")?
            .get(profile)
            .filter(|_| !legacy)
        else {
            return Some(format!(r#"{{"id":{id},"error":{error}}}"#));
        };
        let params: Fields = serde_json::from_str(error.get()).ok()?;
        return match project_fields(rule.get("fields")?, &params, false) {
            Ok(body) => Some(format!(r#"{{"id":{id},"error":{body}}}"#)),
            Err(FieldError::Unreadable) => None,
            Err(FieldError::Invalid) => {
                let failure = rule.get("fallback")?;
                Some(format!(r#"{{"id":{id},"failure":{failure}}}"#))
            }
        };
    }
    if let Some(result) = fields.get("result") {
        return Some(format!(r#"{{"id":{id},"result":{result}}}"#));
    }
    if !legacy && profile == "instructions" {
        return Some(format!(r#"{{"id":{id},"result":null}}"#));
    }
    Some(format!(r#"{{"id":{id}}}"#))
}

fn acp_session(input: &str) -> Option<String> {
    let (action, flags) = input.split_once('\n')?;
    let fields: HashMap<String, bool> = serde_json::from_str(flags).ok()?;
    let enabled = |name: &str| fields.get(name) == Some(&true);
    match action {
        "release" => {
            let mut command = serde_json::json!({
                "closeSession": enabled("canClose") && !enabled("sessionProcess")
            });
            if enabled("canClose") && enabled("force") {
                command["forcedCloseMeta"] = serde_json::json!({"cognition.ai/force": true});
            }
            Some(command.to_string())
        }
        "recovery" => {
            let active = enabled("active") && !enabled("interrupted");
            Some(
                serde_json::json!({
                    "stale": active && enabled("stale") && !enabled("staleRecovered")
                        && enabled("close") && enabled("resume") && !enabled("loadInstead")
                        && enabled("hasCode"),
                    "lost": active && enabled("lost") && !enabled("lostRecovered"),
                    "dead": active && enabled("sessionProcess") && !enabled("deadRecovered")
                        && enabled("processClosed")
                })
                .to_string(),
            )
        }
        _ => None,
    }
}

fn muse_history(input: &str) -> Option<String> {
    let (ids, terminals): (Vec<Option<String>>, Vec<String>) = serde_json::from_str(input).ok()?;
    let mut groups: Vec<(&str, Vec<usize>)> = Vec::new();
    let mut positions = HashMap::new();
    for (index, id) in ids.iter().enumerate() {
        let Some(id) = id.as_deref().filter(|id| !id.is_empty()) else {
            continue;
        };
        let position = positions.entry(id).or_insert_with(|| {
            groups.push((id, Vec::new()));
            groups.len() - 1
        });
        groups[*position].1.push(index);
    }
    for id in &terminals {
        positions.entry(id.as_str()).or_insert_with(|| {
            groups.push((id.as_str(), Vec::new()));
            groups.len() - 1
        });
    }
    groups.reverse();
    serde_json::to_string(&groups).ok()
}

fn claude_thinking(input: &str) -> Option<String> {
    let kinds: Vec<String> = serde_json::from_str(input).ok()?;
    let mut blocks = Vec::new();
    let mut before = Vec::new();
    let mut follows = false;
    for (index, kind) in kinds.iter().enumerate() {
        match kind.as_str() {
            "thinking" => blocks.push(index),
            "text" if blocks.is_empty() => before.push(index),
            "text" => follows = true,
            _ => {}
        }
    }
    Some(serde_json::json!({"blocks":blocks,"before":before,"follows":follows}).to_string())
}

fn direct_event(input: &str) -> Option<String> {
    let (action, input) = input.split_once('\n')?;
    match action {
        "museHistory" => muse_history(input),
        "claudeThinking" => claude_thinking(input),
        "acpTool" => {
            let status: Option<String> = serde_json::from_str(input).ok()?;
            let done = matches!(status.as_deref(), Some("completed" | "failed"));
            Some(
                serde_json::json!({
                    "done":done,
                    "clearAttempt":done || status.as_deref() == Some("in_progress"),
                    "method":if done {"item/completed"} else {"item/started"}
                })
                .to_string(),
            )
        }
        "delta" => {
            let (provider, kind, field): (String, String, String) =
                serde_json::from_str(input).ok()?;
            let method = match (provider.as_str(), kind.as_str(), field.as_str()) {
                ("pi", "text_delta", _) | ("muse", "agentMessage", "text") => {
                    "item/agentMessage/delta"
                }
                ("pi", "thinking_delta", _) | ("muse", "reasoning", _) => {
                    "item/reasoning/summaryTextDelta"
                }
                ("muse", _, _) => "item/commandExecution/outputDelta",
                _ => return None,
            };
            serde_json::to_string(method).ok()
        }
        "terminal" => {
            let (stalled, stopped, failed): (bool, bool, bool) =
                serde_json::from_str(input).ok()?;
            let status = if stalled || (!stopped && failed) {
                "failed"
            } else if stopped {
                "interrupted"
            } else {
                "completed"
            };
            serde_json::to_string(status).ok()
        }
        _ => None,
    }
}

fn turn_notification(input: &str) -> Option<String> {
    let (method, status, kind): (String, Option<String>, Option<String>) =
        serde_json::from_str(input).ok()?;
    let flags = match method.as_str() {
        "turn/started" => serde_json::json!({ "started": true }),
        "turn/completed" => serde_json::json!({
            "completed": true,
            "failed": status.as_deref() == Some("failed"),
        }),
        "thread/compacted" => serde_json::json!({ "compacted": true }),
        method if method.starts_with("item/") => serde_json::json!({
            "item": true,
            "plan": kind.as_deref() == Some("plan"),
            "reasoned": method == "item/reasoning/summaryTextDelta"
                || kind.as_deref() == Some("reasoning"),
            "itemCompacted": method == "item/completed" && kind.as_deref() == Some("contextCompaction"),
        }),
        _ => return Some("{}".to_owned()),
    };
    Some(flags.to_string())
}

fn pi_error_text(input: &str) -> Option<String> {
    let fields: Fields = serde_json::from_str(input).ok()?;
    if let Some(error) = fields.get("error") {
        if error.get().starts_with('"') {
            return serde_json::from_str(error.get()).ok();
        }
        if error.get().starts_with('{') {
            let nested: Fields = serde_json::from_str(error.get()).ok()?;
            if let Some(message) = nested.get("message").filter(|v| v.get().starts_with('"')) {
                return serde_json::from_str(message.get()).ok();
            }
        }
    }
    for name in ["message", "detail"] {
        if let Some(message) = fields.get(name).filter(|v| v.get().starts_with('"')) {
            return serde_json::from_str(message.get()).ok();
        }
    }
    Some(String::new())
}

fn pi_session_cwd(input: &str) -> Option<String> {
    let fields: Fields = serde_json::from_str(input).ok()?;
    let kind: String = serde_json::from_str(fields.get("type")?.get()).ok()?;
    if kind != "session" {
        return None;
    }
    match fields.get("cwd") {
        Some(cwd) => serde_json::from_str(cwd.get()).ok(),
        None => Some(String::new()),
    }
}

unsafe fn filter_line(input: *const c_char, filter: fn(&str) -> Option<String>) -> *mut c_char {
    if input.is_null() {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let line = unsafe { CStr::from_ptr(input) }.to_str().ok()?;
        CString::new(filter(line)?).ok()
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_daemon_frame_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, daemon_frame) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_daemon_line_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, daemon_line) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_daemon_acp_session_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, acp_session) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_daemon_direct_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, direct_event) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_turn_notification_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, turn_notification) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_pi_error_text_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, pi_error_text) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_pi_session_cwd_v1(input: *const c_char) -> *mut c_char {
    unsafe { filter_line(input, pi_session_cwd) }
}
