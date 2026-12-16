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

struct ClientState {
    secrets: IndexMap<String, bool>,
    subagent_threads: IndexMap<String, String>,
}

impl ClientState {
    fn new() -> Self {
        Self {
            secrets: IndexMap::new(),
            subagent_threads: IndexMap::new(),
        }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "acpDaemonClient.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, ClientState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "acpDaemonClient.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "acpDaemonClient.secretAdd" => {
            state.secrets.insert(text_field(input, "value")?.to_string(), true);
            Value::Null
        }
        "acpDaemonClient.secretAddMany" => {
            let values = input
                .get("values")
                .and_then(Value::as_array)
                .ok_or_else(invalid)?;
            for value in values {
                let value = value.as_str().ok_or_else(invalid)?;
                state.secrets.insert(value.to_string(), true);
            }
            Value::Null
        }
        "acpDaemonClient.secretHas" => Value::Bool(
            state.secrets.contains_key(text_field(input, "value")?),
        ),
        "acpDaemonClient.secretList" => Value::Array(
            state
                .secrets
                .keys()
                .cloned()
                .map(Value::String)
                .collect(),
        ),
        "acpDaemonClient.subagentSet" => {
            state.subagent_threads.insert(
                text_field(input, "turnId")?.to_string(),
                text_field(input, "threadId")?.to_string(),
            );
            Value::Null
        }
        "acpDaemonClient.subagentGet" => state
            .subagent_threads
            .get(text_field(input, "turnId")?)
            .map_or(Value::Null, |thread_id| Value::String(thread_id.clone())),
        "acpDaemonClient.subagentEntries" => Value::Array(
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
