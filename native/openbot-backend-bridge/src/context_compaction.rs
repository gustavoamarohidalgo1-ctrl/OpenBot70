use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, CompactionState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, CompactionState>>, String> {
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

fn number_field(input: &Map<String, Value>, key: &str) -> Result<Value, String> {
    let value = input.get(key).ok_or_else(invalid)?;
    if value.is_number() {
        Ok(value.clone())
    } else {
        Err(invalid())
    }
}

struct CompactionState {
    awaiting_post_compaction: IndexMap<String, bool>,
    estimating: IndexMap<String, bool>,
    durations: IndexMap<String, Value>,
    deadlines: IndexMap<String, Value>,
    retried_threads: IndexMap<String, bool>,
}

impl CompactionState {
    fn new() -> Self {
        Self {
            awaiting_post_compaction: IndexMap::new(),
            estimating: IndexMap::new(),
            durations: IndexMap::new(),
            deadlines: IndexMap::new(),
            retried_threads: IndexMap::new(),
        }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "contextCompaction.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, CompactionState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "contextCompaction.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "contextCompaction.awaitingPostHas" => {
            Value::Bool(state.awaiting_post_compaction.contains_key(text_field(input, "threadId")?))
        }
        "contextCompaction.awaitingPostAdd" => {
            state
                .awaiting_post_compaction
                .insert(text_field(input, "threadId")?.to_string(), true);
            Value::Null
        }
        "contextCompaction.awaitingPostDelete" => Value::Bool(
            state
                .awaiting_post_compaction
                .shift_remove(text_field(input, "threadId")?)
                .is_some(),
        ),
        "contextCompaction.awaitingPostClear" => {
            state.awaiting_post_compaction.clear();
            Value::Null
        }
        "contextCompaction.estimatingHas" => {
            Value::Bool(state.estimating.contains_key(text_field(input, "threadId")?))
        }
        "contextCompaction.estimatingAdd" => {
            state
                .estimating
                .insert(text_field(input, "threadId")?.to_string(), true);
            Value::Null
        }
        "contextCompaction.estimatingDelete" => {
            state.estimating.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "contextCompaction.estimatingClear" => {
            state.estimating.clear();
            Value::Null
        }
        "contextCompaction.durationGet" => state
            .durations
            .get(text_field(input, "threadId")?)
            .cloned()
            .unwrap_or(Value::Null),
        "contextCompaction.durationSet" => {
            state.durations.insert(
                text_field(input, "threadId")?.to_string(),
                number_field(input, "value")?,
            );
            Value::Null
        }
        "contextCompaction.durationDelete" => {
            state.durations.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "contextCompaction.durationClear" => {
            state.durations.clear();
            Value::Null
        }
        "contextCompaction.deadlineGet" => state
            .deadlines
            .get(text_field(input, "threadId")?)
            .cloned()
            .unwrap_or(Value::Null),
        "contextCompaction.deadlineSet" => {
            state.deadlines.insert(
                text_field(input, "threadId")?.to_string(),
                number_field(input, "value")?,
            );
            Value::Null
        }
        "contextCompaction.deadlineDelete" => {
            state.deadlines.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "contextCompaction.deadlineClear" => {
            state.deadlines.clear();
            Value::Null
        }
        "contextCompaction.retriedHas" => {
            Value::Bool(state.retried_threads.contains_key(text_field(input, "threadId")?))
        }
        "contextCompaction.retriedAdd" => {
            state
                .retried_threads
                .insert(text_field(input, "threadId")?.to_string(), true);
            Value::Null
        }
        "contextCompaction.retriedDelete" => {
            state.retried_threads.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "contextCompaction.retriedClear" => {
            state.retried_threads.clear();
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
