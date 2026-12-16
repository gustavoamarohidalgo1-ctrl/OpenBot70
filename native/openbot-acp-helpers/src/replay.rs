use super::{compact_text, field_opt_str, field_str, field_str_array, is_js_whitespace, waits_or_polls};

use serde_json::{Map, Value, json};
use std::collections::HashSet;

const REPEATED: usize = 8;
const CYCLE: usize = 3;
const FAILED: usize = 5;
const TEXT_LENGTH: u64 = 40;

struct Entry<'a> {
    kind: &'a str,
    text: Option<&'a str>,
    tool: Option<&'a str>,
    key: Option<&'a str>,
    message: Option<&'a str>,
    generated: Option<String>,
}

impl<'a> Entry<'a> {
    fn read(row: &'a Value) -> Self {
        let kind = field_str(row, "kind").unwrap_or_default();
        Self {
            kind,
            text: field_str(row, "text"),
            tool: field_str(row, "tool"),
            key: field_str(row, "key"),
            message: field_str(row, "message").filter(|id| !id.is_empty()),
            generated: None,
        }
    }

    fn is_chunk(&self) -> bool {
        matches!(self.kind, "agent_message_chunk" | "agent_thought_chunk")
    }

    fn message_id(&self) -> Option<&str> {
        self.message.or(self.generated.as_deref())
    }

    fn shown_id(&self) -> Option<&str> {
        if self.tool.is_some() {
            self.key.or(self.tool).filter(|id| !id.is_empty())
        } else if self.is_chunk() && self.text.is_some_and(|text| !text.is_empty()) {
            self.message_id()
        } else {
            None
        }
    }
}

pub(super) fn live_update(request: &Value) -> Value {
    let row = Entry::read(&request["row"]);
    let answer = row.kind == "agent_message_chunk" && row.text.is_some();
    let action = if answer && request["retry"] == true {
        "notice"
    } else if request["pending"] == true && request["state"] != true {
        if answer && request["failure"] == true {
            "failure"
        } else {
            "recovered"
        }
    } else {
        "none"
    };
    let mut result = json!({"action":action,"id":null,"tail":null});
    if action == "notice" || !request["tail"].is_object() {
        return result;
    }
    if let Some(id) = row.shown_id() {
        result["id"] = Value::from(id);
    } else if row.is_chunk()
        && let Some(text) = row.text
    {
        let mut tail = request["tail"].clone();
        let field = if answer { "text" } else { "thought" };
        let mut shown = field_str(&tail, field).unwrap_or_default().to_owned();
        shown.push_str(text);
        tail[field] = Value::String(shown);
        result["tail"] = tail;
    }
    result
}

#[derive(Default)]
pub(super) struct LoadedIds<'a> {
    key: Option<&'a str>,
    chunks: usize,
}

impl<'a> LoadedIds<'a> {
    pub(super) fn next(
        &mut self,
        tool: bool,
        key: Option<&'a str>,
        unnamed: bool,
    ) -> Option<String> {
        if tool {
            self.key = key;
            self.chunks = 0;
        } else if unnamed && let Some(key) = self.key {
            self.chunks += 1;
            return Some(format!("loaded:{key}:{}", self.chunks));
        }
        None
    }
}

pub(super) fn after_tail<'a, 'b>(
    shown_text: &'b str,
    shown_thought: &'b str,
    compact: bool,
    updates: impl Iterator<Item = (&'a str, Option<&'a str>)>,
) -> usize {
    let mut text = shown_text;
    let mut thought = shown_thought;
    let mut count = 0;
    for (kind, chunk) in updates {
        if text.is_empty() && thought.is_empty() {
            break;
        }
        let target = match kind {
            "tool_call" | "tool_call_update" => break,
            "agent_message_chunk" => Some(&mut text),
            "agent_thought_chunk" => Some(&mut thought),
            _ => None,
        };
        if let (Some(target), Some(chunk)) = (target, chunk) {
            let normalized;
            let prefix = if compact {
                normalized = compact_text(chunk);
                normalized.as_str()
            } else {
                chunk
            };
            let Some(rest) = target.strip_prefix(prefix) else {
                break;
            };
            *target = rest;
        }
        count += 1;
    }
    count
}

fn skip_tail(entries: &[Entry<'_>], tail: &Value) -> usize {
    after_tail(
        &compact_text(field_str(tail, "text").unwrap_or_default()),
        &compact_text(field_str(tail, "thought").unwrap_or_default()),
        true,
        entries.iter().map(|entry| (entry.kind, entry.text)),
    )
}

fn replayed(entries: &[Entry<'_>], message: &str) -> String {
    entries
        .iter()
        .filter(|entry| {
            entry.kind == "agent_message_chunk" && entry.message_id().unwrap_or_default() == message
        })
        .filter_map(|entry| entry.text)
        .collect()
}

fn extension(entries: &[Entry<'_>], open: &Value) -> Option<Value> {
    let hidden = field_str(open, "hidden").unwrap_or_default();
    let held = if hidden.is_empty() {
        None
    } else {
        field_str(open, "heldId")
    };
    let current = field_str(open, "textId");
    let growing = held.or(current).filter(|id| !id.is_empty())?;
    let grown = replayed(entries, growing);
    let visible = if Some(growing) == current {
        field_str(open, "text").unwrap_or_default()
    } else {
        ""
    };
    let added = grown
        .strip_prefix(if held.is_some() { hidden } else { "" })?
        .strip_prefix(visible)?;
    (!added.is_empty()).then(|| json!({"messageId":growing,"text":added}))
}

pub(super) fn background(request: &Value) -> Result<Value, String> {
    let rows = request["rows"].as_array().ok_or("invalidRequest")?;
    let mut entries: Vec<_> = rows.iter().map(Entry::read).collect();
    match field_str(request, "op") {
        Some("remainingTail") => return Ok(json!({"value":skip_tail(&entries, &request["tail"])})),
        Some("replayedAnswer") => {
            return super::string_result(replayed(
                &entries,
                field_str(request, "messageId").ok_or("invalidRequest")?,
            ));
        }
        _ => {}
    }
    let tasks = request["tasks"] == true;
    if tasks {
        let mut generated = LoadedIds::default();
        for entry in &mut entries {
            entry.generated = generated.next(
                entry.tool.is_some(),
                entry.key,
                entry.is_chunk() && entry.message.is_none(),
            );
        }
    }
    let seen: HashSet<String> = field_str_array(request, "seen")
        .ok_or("invalidRequest")?
        .into_iter()
        .collect();
    let Some(anchor) = entries
        .iter()
        .rposition(|entry| entry.shown_id().is_some_and(|id| seen.contains(id)))
    else {
        return Ok(json!({"action":"ignore"}));
    };
    let mut start = anchor + 1;
    if tasks {
        start += skip_tail(&entries[start..], &request["tail"]);
    }
    let mut fresh = HashSet::new();
    let mut ordered = Vec::new();
    for id in entries[start..].iter().filter_map(Entry::shown_id) {
        if !seen.contains(id) && fresh.insert(id) {
            ordered.push(id);
        }
    }
    if request["skip"] == true {
        return Ok(json!({"action":"mark","ids":ordered,"reset":tasks && !fresh.is_empty()}));
    }
    let added = extension(&entries, &request["open"]);
    let tools = request["open"]["tools"] == true;
    if fresh.is_empty() && !tools && added.is_none() {
        return Ok(json!({"action":"ignore"}));
    }
    let mut selected = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let Some(id) = entry.shown_id() else { continue };
        let required = (!fresh.contains(id)).then_some(entry.tool.unwrap_or(id));
        selected.push(json!({"index":index,"generated":entry.generated,"required":required}));
    }
    Ok(json!({"action":"replay","extra":added,"entries":selected}))
}

pub(super) fn stop_reason<T: PartialEq>(keys: &[T], failed: &[bool]) -> Option<&'static str> {
    if keys.len() != failed.len() {
        return None;
    }
    for period in 1..=CYCLE {
        let repeats = |count: usize| {
            if keys.len() < count {
                return false;
            }
            let tail = &keys[keys.len() - count..];
            tail[period..] == tail[..count - period]
        };
        if repeats(period * FAILED)
            && failed[failed.len() - period * FAILED..]
                .iter()
                .all(|value| *value)
        {
            return Some("error.agent.toolLoopStopped");
        }
        if repeats(period * REPEATED) {
            return Some("error.agent.repeatedStepStopped");
        }
    }
    None
}

pub(super) fn observe_step(request: &Value) -> Result<Value, String> {
    let previous = request["steps"].as_array().ok_or("invalidRequest")?;
    let current = &request["step"];
    if previous.iter().any(|step| step["id"] == current["id"]) {
        return Ok(json!({"action":"skip"}));
    }
    if current["failed"] == false
        && waits_or_polls(
            field_str(request, "name").unwrap_or_default(),
            field_str(request, "command").unwrap_or_default(),
        )
    {
        return Ok(json!({"action":"clear"}));
    }
    let clear_text = !previous
        .iter()
        .any(|step| step["output"] == current["output"]);
    let discard = (previous.len() + 1).saturating_sub(REPEATED * CYCLE);
    let mut keys = Vec::new();
    let mut failed = Vec::new();
    for step in previous[discard..].iter().chain(std::iter::once(current)) {
        keys.push((&step["key"], &step["output"]));
        failed.push(step["failed"].as_bool().ok_or("invalidRequest")?);
    }
    Ok(
        json!({"action":"append","clearText":clear_text,"discard":discard,"stop":stop_reason(&keys,&failed)}),
    )
}

pub(super) fn observe_text(request: &Value) -> Result<Value, String> {
    let length = request["length"].as_u64().ok_or("invalidRequest")?;
    if length < TEXT_LENGTH {
        return Ok(json!({"count":0,"stop":false}));
    }
    let previous = &request["previous"];
    let count = if previous["key"] == request["key"] {
        previous["count"]
            .as_u64()
            .ok_or("invalidRequest")?
            .saturating_add(1)
    } else {
        1
    };
    Ok(json!({"count":count,"stop":count >= REPEATED as u64}))
}

fn update_row(update: &Value) -> Value {
    let kind = field_str(update, "sessionUpdate").unwrap_or_default();
    let mut row = Map::new();
    row.insert("kind".to_string(), Value::String(kind.to_string()));
    if kind == "tool_call" || kind == "tool_call_update" {
        if let Some(tool) = update.get("toolCallId") {
            row.insert("tool".to_string(), tool.clone());
        }
    } else if kind == "agent_message_chunk" || kind == "agent_thought_chunk" {
        if let Some(message) = update.get("messageId") {
            row.insert("message".to_string(), message.clone());
        }
        let content = update.get("content");
        let text = if content.and_then(|value| field_str(value, "type")) == Some("text") {
            content.and_then(|value| value.get("text")).cloned().unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        row.insert("text".to_string(), text);
    }
    Value::Object(row)
}

fn update_entries(updates: &[Value]) -> Vec<Value> {
    updates.iter().map(update_row).collect()
}

pub(super) fn remaining_tail_updates(request: &Value) -> Result<Value, String> {
    let updates = request.get("updates").and_then(Value::as_array).ok_or("invalidRequest")?;
    let rows = update_entries(updates);
    let entries: Vec<Entry<'_>> = rows.iter().map(Entry::read).collect();
    Ok(json!({"value":skip_tail(&entries, &request["tail"])}))
}

pub(super) fn replayed_answer_updates(request: &Value) -> Result<Value, String> {
    let updates = request.get("updates").and_then(Value::as_array).ok_or("invalidRequest")?;
    let rows = update_entries(updates);
    let entries: Vec<Entry<'_>> = rows.iter().map(Entry::read).collect();
    super::string_result(replayed(&entries, field_str(request, "messageId").ok_or("invalidRequest")?))
}

pub(super) fn background_final(request: &Value) -> Result<Value, String> {
    let plan = background(request)?;
    let action = field_str(&plan, "action").unwrap_or_default();
    if action == "ignore" {
        return super::string_result("null".to_string());
    }
    if action == "mark" {
        return super::string_result(plan.to_string());
    }
    if action != "replay" {
        return Err("invalidRequest".to_string());
    }
    let updates = request.get("updates").and_then(Value::as_array).ok_or("invalidRequest")?;
    let extra = match plan.get("extra") {
        Some(Value::Null) | None => Value::Null,
        Some(extra) => {
            let message_id = field_str(extra, "messageId").ok_or("invalidRequest")?;
            let text = field_str(extra, "text").ok_or("invalidRequest")?;
            json!({"messageId":message_id,"text":text})
        }
    };
    let raw_entries = plan.get("entries").and_then(Value::as_array).ok_or("invalidRequest")?;
    let mut entries: Vec<Value> = Vec::with_capacity(raw_entries.len());
    for item in raw_entries {
        let index = item.get("index").and_then(Value::as_u64).ok_or("invalidRequest")? as usize;
        let update = updates.get(index).ok_or("invalidRequest")?;
        let required = match item.get("required") {
            Some(Value::String(text)) => Value::String(text.clone()),
            Some(Value::Null) => Value::Null,
            _ => return Err("invalidRequest".to_string()),
        };
        let generated = match item.get("generated") {
            Some(Value::Null) => Value::Null,
            Some(Value::String(id)) => {
                let kind = field_str(update, "sessionUpdate").unwrap_or_default();
                if kind != "agent_message_chunk" && kind != "agent_thought_chunk" {
                    return Err("invalidRequest".to_string());
                }
                Value::String(id.clone())
            }
            _ => return Err("invalidRequest".to_string()),
        };
        entries.push(json!({"index":index,"generated":generated,"required":required}));
    }
    super::string_result(json!({"action":"replay","extra":extra,"entries":entries}).to_string())
}

pub(super) fn observe_step_final(request: &Value) -> Result<Value, String> {
    super::string_result(observe_step(request)?.to_string())
}

pub(super) fn observe_text_final(request: &Value) -> Result<Value, String> {
    let text = field_str(request, "text").ok_or("invalidRequest")?;
    let key = text.trim_matches(is_js_whitespace);
    let previous_key = field_opt_str(request, "previousKey").ok_or("invalidRequest")?;
    let previous_count = request.get("previousCount").and_then(Value::as_u64);
    let length = key.encode_utf16().count() as u64;
    if length < TEXT_LENGTH {
        return super::string_result(json!({"key":key,"count":0,"stop":false}).to_string());
    }
    let count = if previous_key == Some(key) {
        previous_count.ok_or("invalidRequest")?.saturating_add(1)
    } else {
        1
    };
    super::string_result(json!({"key":key,"count":count,"stop":count >= REPEATED as u64}).to_string())
}
