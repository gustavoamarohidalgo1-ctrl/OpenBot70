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
    cache_ttls: IndexMap<String, i64>,
}

impl ClientState {
    fn new() -> Self {
        Self {
            secrets: IndexMap::new(),
            cache_ttls: IndexMap::new(),
        }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    let (prefix, action) = op.split_once('.').ok_or_else(invalid)?;
    if prefix != "piClient" && prefix != "piDaemonClient" {
        return Err(invalid());
    }
    if action == "create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, ClientState::new());
        return value_result(json!({ "instance": instance }));
    }
    if action == "drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match action {
        "secretAdd" => {
            state.secrets.insert(text_field(input, "value")?.to_string(), true);
            Value::Null
        }
        "secretAddMany" => {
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
        "secretHas" => Value::Bool(
            state.secrets.contains_key(text_field(input, "value")?),
        ),
        "secretClear" => {
            state.secrets.clear();
            Value::Null
        }
        "secretList" => Value::Array(
            state
                .secrets
                .keys()
                .cloned()
                .map(Value::String)
                .collect(),
        ),
        "cacheTtlGet" => state
            .cache_ttls
            .get(text_field(input, "threadId")?)
            .map_or(Value::Null, |ttl| Value::from(*ttl)),
        "cacheTtlSet" => {
            state.cache_ttls.insert(
                text_field(input, "threadId")?.to_string(),
                input.get("value").and_then(Value::as_i64).ok_or_else(invalid)?,
            );
            Value::Null
        }
        "cacheTtlDelete" => {
            state.cache_ttls.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
