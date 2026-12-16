use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, ClientState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, ClientState>>, String> {
    INSTANCES.lock().map_err(|_| "internal".to_string())
}

fn invalid() -> String {
    "invalidRequest".to_string()
}

fn value_result(value: Value) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), value);
    Ok(Value::Object(result))
}

fn object(value: &Value) -> Result<&Map<String, Value>, String> {
    value.as_object().ok_or_else(invalid)
}

fn text_field<'a>(input: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    input.get(key).and_then(Value::as_str).ok_or_else(invalid)
}

fn number_field(input: &Map<String, Value>, key: &str) -> Result<i64, String> {
    input.get(key).and_then(Value::as_i64).ok_or_else(invalid)
}

struct ClientState {
    closed_sessions: IndexMap<String, i64>,
    cancelled_permission_calls: IndexMap<String, bool>,
    discarded_sessions: IndexMap<String, bool>,
    opening_turns: IndexMap<String, i64>,
    subagent_threads: IndexMap<String, String>,
    background_active: IndexMap<String, String>,
    background_updates: HashMap<String, Vec<Value>>,
}

impl ClientState {
    fn new() -> Self {
        Self {
            closed_sessions: IndexMap::new(),
            cancelled_permission_calls: IndexMap::new(),
            discarded_sessions: IndexMap::new(),
            opening_turns: IndexMap::new(),
            subagent_threads: IndexMap::new(),
            background_active: IndexMap::new(),
            background_updates: HashMap::new(),
        }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "acpClient.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, ClientState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "acpClient.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "acpClient.closedMark" => {
            let session_id = text_field(input, "sessionId")?.to_string();
            let now = number_field(input, "now")?;
            let ttl = number_field(input, "ttlMs")?;
            state
                .closed_sessions
                .retain(|_, at| now - *at < ttl);
            state.closed_sessions.insert(session_id, now);
            Value::Null
        }
        "acpClient.closedRecently" => {
            let session_id = text_field(input, "sessionId")?;
            let now = number_field(input, "now")?;
            let ttl = number_field(input, "ttlMs")?;
            Value::Bool(
                state
                    .closed_sessions
                    .get(session_id)
                    .is_some_and(|at| now - *at < ttl),
            )
        }
        "acpClient.closedDelete" => {
            state
                .closed_sessions
                .shift_remove(text_field(input, "sessionId")?);
            Value::Null
        }
        "acpClient.permissionCancelAdd" => {
            state
                .cancelled_permission_calls
                .insert(text_field(input, "call")?.to_string(), true);
            Value::Null
        }
        "acpClient.permissionCancelDelete" => Value::Bool(
            state
                .cancelled_permission_calls
                .shift_remove(text_field(input, "call")?)
                .is_some(),
        ),
        "acpClient.permissionCancelClear" => {
            state.cancelled_permission_calls.clear();
            Value::Null
        }
        "acpClient.discardedAdd" => {
            state
                .discarded_sessions
                .insert(text_field(input, "sessionId")?.to_string(), true);
            Value::Null
        }
        "acpClient.discardedTake" => {
            let values = state
                .discarded_sessions
                .keys()
                .cloned()
                .map(Value::String)
                .collect();
            state.discarded_sessions.clear();
            Value::Array(values)
        }
        "acpClient.openingTurnHas" => Value::Bool(
            state.opening_turns.contains_key(text_field(input, "threadId")?),
        ),
        "acpClient.openingTurnBegin" => {
            let thread_id = text_field(input, "threadId")?.to_string();
            let count = state.opening_turns.get(&thread_id).copied().unwrap_or(0) + 1;
            state.opening_turns.insert(thread_id, count);
            Value::Null
        }
        "acpClient.openingTurnEnd" => {
            let thread_id = text_field(input, "threadId")?;
            let remaining = state.opening_turns.get(thread_id).copied().unwrap_or(1) - 1;
            if remaining > 0 {
                state.opening_turns.insert(thread_id.to_string(), remaining);
            } else {
                state.opening_turns.shift_remove(thread_id);
            }
            Value::Null
        }
        "acpClient.openingTurnKeys" => Value::Array(
            state
                .opening_turns
                .keys()
                .cloned()
                .map(Value::String)
                .collect(),
        ),
        "acpClient.subagentSet" => {
            state.subagent_threads.insert(
                text_field(input, "turnId")?.to_string(),
                text_field(input, "threadId")?.to_string(),
            );
            Value::Null
        }
        "acpClient.subagentGet" => state
            .subagent_threads
            .get(text_field(input, "turnId")?)
            .map_or(Value::Null, |thread_id| Value::String(thread_id.clone())),
        "acpClient.subagentDelete" => {
            state
                .subagent_threads
                .shift_remove(text_field(input, "turnId")?);
            Value::Null
        }
        "acpClient.backgroundBegin" => {
            let thread_id = text_field(input, "threadId")?.to_string();
            let token = text_field(input, "token")?.to_string();
            state.background_active.insert(thread_id, token.clone());
            state.background_updates.insert(token, Vec::new());
            Value::Null
        }
        "acpClient.backgroundHas" => Value::Bool(
            state
                .background_active
                .contains_key(text_field(input, "threadId")?),
        ),
        "acpClient.backgroundPush" => {
            let thread_id = text_field(input, "threadId")?;
            let update = input.get("update").cloned().ok_or_else(invalid)?;
            if let Some(token) = state.background_active.get(thread_id).cloned()
                && let Some(updates) = state.background_updates.get_mut(&token)
            {
                updates.push(update);
            }
            Value::Null
        }
        "acpClient.backgroundUpdates" => {
            let token = text_field(input, "token")?;
            state
                .background_updates
                .get(token)
                .cloned()
                .map_or(Value::Null, Value::Array)
        }
        "acpClient.backgroundRelease" => {
            let thread_id = text_field(input, "threadId")?;
            let token = text_field(input, "token")?.to_string();
            state.background_updates.remove(&token);
            if state.background_active.get(thread_id).map(String::as_str) == Some(token.as_str()) {
                state.background_active.shift_remove(thread_id);
            }
            Value::Null
        }
        "acpClient.backgroundDeleteActive" => {
            state
                .background_active
                .shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "acpClient.subagentEntries" => Value::Array(
            state
                .subagent_threads
                .iter()
                .map(|(turn_id, thread_id)| json!([turn_id, thread_id]))
                .collect(),
        ),
        _ => return Err(invalid()),
    };
    value_result(value)
}
