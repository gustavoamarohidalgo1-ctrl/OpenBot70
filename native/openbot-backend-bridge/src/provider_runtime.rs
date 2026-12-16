use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, RuntimeState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, RuntimeState>>, String> {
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

struct RuntimeState {
    sets: HashMap<String, IndexMap<String, bool>>,
    maps: HashMap<String, IndexMap<String, Value>>,
}

impl RuntimeState {
    fn new() -> Self {
        let mut sets = HashMap::new();
        for name in [
            "replacingCli",
            "restartsKeepingTurns",
            "updatesWhenIdle",
            "environmentReloadPending",
            "usageUnreported",
            "usageReadFailed",
            "relisting",
            "lateRelists",
            "reportedMcpFailures",
            "released",
            "firstSignInFailureRechecked",
            "startWaitsForUser",
            "exitRecovery",
        ] {
            sets.insert(name.to_string(), IndexMap::new());
        }
        let mut maps = HashMap::new();
        for name in [
            "restartWaitsSince",
            "environmentReloadWaitsSince",
            "lastUsed",
            "restartAttempts",
            "startFailures",
            "slowStarts",
            "activatedAt",
            "usageForgets",
            "poolInUse",
            "activations",
            "ownResetCredits",
            "lastErrors",
            "cli",
            "cliSources",
            "passedOverClis",
            "accounts",
            "lastUsage",
            "compactionModes",
            "customAgentUsage",
            "signInFiles",
        ] {
            maps.insert(name.to_string(), IndexMap::new());
        }
        Self { sets, maps }
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "providerRuntime.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, RuntimeState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "providerRuntime.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "providerRuntime.setHas" => {
            let name = text_field(input, "name")?;
            let set = state.sets.get(name).ok_or_else(invalid)?;
            Value::Bool(set.contains_key(text_field(input, "value")?))
        }
        "providerRuntime.setAdd" => {
            let name = text_field(input, "name")?;
            let set = state.sets.get_mut(name).ok_or_else(invalid)?;
            set.insert(text_field(input, "value")?.to_string(), true);
            Value::Null
        }
        "providerRuntime.setDelete" => {
            let name = text_field(input, "name")?;
            let set = state.sets.get_mut(name).ok_or_else(invalid)?;
            Value::Bool(
                set.shift_remove(text_field(input, "value")?)
                    .is_some(),
            )
        }
        "providerRuntime.setClear" => {
            let name = text_field(input, "name")?;
            state.sets.get_mut(name).ok_or_else(invalid)?.clear();
            Value::Null
        }
        "providerRuntime.setSize" => {
            let name = text_field(input, "name")?;
            let set = state.sets.get(name).ok_or_else(invalid)?;
            Value::from(set.len())
        }
        "providerRuntime.setKeys" => {
            let name = text_field(input, "name")?;
            let set = state.sets.get(name).ok_or_else(invalid)?;
            Value::Array(set.keys().cloned().map(Value::String).collect())
        }
        "providerRuntime.mapGet" => {
            let name = text_field(input, "name")?;
            let map = state.maps.get(name).ok_or_else(invalid)?;
            map.get(text_field(input, "key")?).cloned().unwrap_or(Value::Null)
        }
        "providerRuntime.mapSet" => {
            let name = text_field(input, "name")?.to_string();
            let key = text_field(input, "key")?.to_string();
            let value = input.get("value").ok_or_else(invalid)?;
            state
                .maps
                .get_mut(&name)
                .ok_or_else(invalid)?
                .insert(key, value.clone());
            Value::Null
        }
        "providerRuntime.mapHas" => {
            let name = text_field(input, "name")?;
            let map = state.maps.get(name).ok_or_else(invalid)?;
            Value::Bool(map.contains_key(text_field(input, "key")?))
        }
        "providerRuntime.mapDelete" => {
            let name = text_field(input, "name")?;
            state
                .maps
                .get_mut(name)
                .ok_or_else(invalid)?
                .shift_remove(text_field(input, "key")?);
            Value::Null
        }
        "providerRuntime.mapEntries" => {
            let name = text_field(input, "name")?;
            let map = state.maps.get(name).ok_or_else(invalid)?;
            Value::Array(
                map.iter()
                    .map(|(key, value)| json!([key, value]))
                    .collect(),
            )
        }
        "providerRuntime.mapSize" => {
            let name = text_field(input, "name")?;
            let map = state.maps.get(name).ok_or_else(invalid)?;
            Value::from(map.len())
        }
        "providerRuntime.mapClear" => {
            let name = text_field(input, "name")?;
            state.maps.get_mut(name).ok_or_else(invalid)?.clear();
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
