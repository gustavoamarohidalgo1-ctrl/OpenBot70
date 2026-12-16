use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, ClientState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static AUTH_STATUSES: LazyLock<Mutex<IndexMap<String, Value>>> = LazyLock::new(|| Mutex::new(IndexMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn auth_statuses() -> Result<MutexGuard<'static, IndexMap<String, Value>>, String> {
    AUTH_STATUSES.lock().map_err(|_| "internal".to_string())
}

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

fn pairs<'a>(input: &'a Map<String, Value>, key: &str) -> Result<&'a Vec<Value>, String> {
    input.get(key).and_then(Value::as_array).ok_or_else(invalid)
}

fn string_pair(item: &Value) -> Result<(String, String), String> {
    let pair = item.as_array().ok_or_else(invalid)?;
    if pair.len() != 2 {
        return Err(invalid());
    }
    Ok((
        pair[0].as_str().ok_or_else(invalid)?.to_string(),
        pair[1].as_str().ok_or_else(invalid)?.to_string(),
    ))
}

fn value_pair(item: &Value) -> Result<(String, Value), String> {
    let pair = item.as_array().ok_or_else(invalid)?;
    if pair.len() != 2 {
        return Err(invalid());
    }
    Ok((
        pair[0].as_str().ok_or_else(invalid)?.to_string(),
        pair[1].clone(),
    ))
}

struct ClientState {
    cache_ttls: IndexMap<String, Value>,
    model_effort_capabilities: IndexMap<String, Value>,
    model_sdk_values: IndexMap<String, String>,
    missing_sessions: IndexMap<String, bool>,
    sandboxless_threads: IndexMap<String, bool>,
}

impl ClientState {
    fn new() -> Self {
        Self {
            cache_ttls: IndexMap::new(),
            model_effort_capabilities: IndexMap::new(),
            model_sdk_values: IndexMap::new(),
            missing_sessions: IndexMap::new(),
            sandboxless_threads: IndexMap::new(),
        }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "claudeClient.authStatusGet" {
        let key = text_field(input, "key")?;
        let statuses = auth_statuses()?;
        return value_result(statuses.get(key).cloned().unwrap_or(Value::Null));
    }
    if op == "claudeClient.authStatusSet" {
        let key = text_field(input, "key")?.to_string();
        let value = input.get("value").cloned().ok_or_else(invalid)?;
        if !value.is_object() {
            return Err(invalid());
        }
        auth_statuses()?.insert(key, value);
        return value_result(Value::Null);
    }
    if op == "claudeClient.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, ClientState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "claudeClient.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "claudeClient.cacheTtlGet" => state
            .cache_ttls
            .get(text_field(input, "threadId")?)
            .cloned()
            .unwrap_or(Value::Null),
        "claudeClient.cacheTtlSet" => {
            let value = input.get("value").ok_or_else(invalid)?;
            if !value.is_number() {
                return Err(invalid());
            }
            state
                .cache_ttls
                .insert(text_field(input, "threadId")?.to_string(), value.clone());
            Value::Null
        }
        "claudeClient.cacheTtlDelete" => {
            state.cache_ttls.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "claudeClient.cacheTtlClear" => {
            state.cache_ttls.clear();
            Value::Null
        }
        "claudeClient.replaceModels" => {
            state.model_effort_capabilities.clear();
            state.model_sdk_values.clear();
            for item in pairs(input, "effortCapabilities")? {
                let (id, capability) = value_pair(item)?;
                state.model_effort_capabilities.insert(id, capability);
            }
            for item in pairs(input, "sdkValues")? {
                let (id, value) = string_pair(item)?;
                state.model_sdk_values.insert(id, value);
            }
            Value::Null
        }
        "claudeClient.capabilityGet" => {
            let model = text_field(input, "model")?;
            match state.model_effort_capabilities.get(model) {
                Some(capability) => json!({ "found": true, "value": capability }),
                None => json!({ "found": false }),
            }
        }
        "claudeClient.sdkValueGet" => state
            .model_sdk_values
            .get(text_field(input, "model")?)
            .map_or(Value::Null, |value| Value::String(value.clone())),
        "claudeClient.missingSessionHas" => Value::Bool(
            state.missing_sessions.contains_key(text_field(input, "threadId")?),
        ),
        "claudeClient.missingSessionAdd" => {
            state
                .missing_sessions
                .insert(text_field(input, "threadId")?.to_string(), true);
            Value::Null
        }
        "claudeClient.missingSessionDelete" => {
            state.missing_sessions.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "claudeClient.missingSessionClear" => {
            state.missing_sessions.clear();
            Value::Null
        }
        "claudeClient.sandboxlessHas" => Value::Bool(
            state.sandboxless_threads.contains_key(text_field(input, "threadId")?),
        ),
        "claudeClient.sandboxlessAdd" => {
            state
                .sandboxless_threads
                .insert(text_field(input, "threadId")?.to_string(), true);
            Value::Null
        }
        "claudeClient.sandboxlessDelete" => {
            state
                .sandboxless_threads
                .shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "claudeClient.sandboxlessClear" => {
            state.sandboxless_threads.clear();
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
