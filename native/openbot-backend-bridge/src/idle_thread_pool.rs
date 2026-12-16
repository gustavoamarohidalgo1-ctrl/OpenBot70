use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, PoolState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, PoolState>>, String> {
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

struct PoolState {
    starting_turns: IndexMap<String, bool>,
}

impl PoolState {
    fn new() -> Self {
        Self {
            starting_turns: IndexMap::new(),
        }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "idleThreadPool.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, PoolState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "idleThreadPool.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "idleThreadPool.startTurnBegin" => {
            state
                .starting_turns
                .insert(text_field(input, "threadId")?.to_string(), true);
            Value::Null
        }
        "idleThreadPool.startTurnEnd" => {
            state.starting_turns.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "idleThreadPool.startTurnHas" => Value::Bool(
            state.starting_turns.contains_key(text_field(input, "threadId")?),
        ),
        "idleThreadPool.startTurnKeys" => Value::Array(
            state
                .starting_turns
                .keys()
                .cloned()
                .map(Value::String)
                .collect(),
        ),
        _ => return Err(invalid()),
    };
    value_result(value)
}
