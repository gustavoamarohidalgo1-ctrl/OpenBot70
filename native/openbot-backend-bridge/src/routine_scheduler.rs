use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, SchedulerState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, SchedulerState>>, String> {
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

struct SchedulerState {
    deletion_agents: IndexMap<String, bool>,
    delivery_timezones: IndexMap<String, String>,
    checking_routines: IndexMap<String, bool>,
}

impl SchedulerState {
    fn new() -> Self {
        Self {
            deletion_agents: IndexMap::new(),
            delivery_timezones: IndexMap::new(),
            checking_routines: IndexMap::new(),
        }
    }
}

fn due_action(state: &SchedulerState, input: &Map<String, Value>) -> Result<Value, String> {
    let action = if input.get("active").and_then(Value::as_bool) != Some(true)
        || text_field(input, "triggerId")? != text_field(input, "expectedId")?
        || text_field(input, "nextRunAt")? != text_field(input, "expectedAt")?
    {
        "stale"
    } else if text_field(input, "kind")? == "once" {
        "once"
    } else if state.checking_routines.contains_key(text_field(input, "key")?) {
        "open"
    } else {
        "inspect"
    };
    Ok(Value::from(action))
}

fn recurring_action(input: &Map<String, Value>) -> Result<Value, String> {
    let deliveries = input.get("deliveries").and_then(Value::as_array).ok_or_else(invalid)?;
    let live = deliveries.iter().any(|status| {
        matches!(status.as_str(), Some("queued" | "starting" | "running"))
    });
    Ok(Value::from(if live {
        "open"
    } else if input.get("limitPolicy").and_then(Value::as_str) == Some("skip") {
        "checkLimit"
    } else {
        "run"
    }))
}

fn skipped_report(input: &Map<String, Value>) -> Result<Value, String> {
    let rows = input.get("rows").and_then(Value::as_array).ok_or_else(invalid)?;
    if rows.is_empty() {
        return Ok(Value::Null);
    }
    let mut count = 0.0;
    let mut reasons = indexmap::IndexSet::new();
    let unknown = text_field(input, "unknownReason")?;
    for row in rows {
        count += row.get("count").and_then(Value::as_f64).ok_or_else(invalid)?;
        reasons.insert(row.get("reason").and_then(Value::as_str).unwrap_or(unknown));
    }
    let complete = input.get("complete").and_then(Value::as_bool).ok_or_else(invalid)?;
    Ok(json!({"count": count, "complete": complete, "reasons": reasons.into_iter().collect::<Vec<_>>()}))
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "routineScheduler.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, SchedulerState::new());
        return value_result(json!({ "instance": instance }));
    }
    if op == "routineScheduler.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "routineScheduler.dueAction" => due_action(state, input)?,
        "routineScheduler.recurringAction" => recurring_action(input)?,
        "routineScheduler.skippedReport" => skipped_report(input)?,
        "routineScheduler.deletionAgentHas" => Value::Bool(
            state.deletion_agents.contains_key(text_field(input, "agentId")?),
        ),
        "routineScheduler.deletionAgentAdd" => {
            state
                .deletion_agents
                .insert(text_field(input, "agentId")?.to_string(), true);
            Value::Null
        }
        "routineScheduler.deletionAgentDelete" => {
            state
                .deletion_agents
                .shift_remove(text_field(input, "agentId")?);
            Value::Null
        }
        "routineScheduler.deliveryTimezoneSet" => {
            let delivery_id = text_field(input, "deliveryId")?.to_string();
            let timezone = text_field(input, "timezone")?.to_string();
            let limit = input.get("limit").and_then(Value::as_i64).ok_or_else(invalid)?;
            state.delivery_timezones.insert(delivery_id, timezone);
            if state.delivery_timezones.len() as i64 > limit {
                state.delivery_timezones.shift_remove_index(0);
            }
            Value::Null
        }
        "routineScheduler.deliveryTimezoneGet" => state
            .delivery_timezones
            .get(text_field(input, "deliveryId")?)
            .map_or(Value::Null, |timezone| Value::String(timezone.clone())),
        "routineScheduler.deliveryTimezoneKeys" => Value::Array(
            state
                .delivery_timezones
                .keys()
                .cloned()
                .map(Value::String)
                .collect(),
        ),
        "routineScheduler.checkingRoutineHas" => Value::Bool(
            state.checking_routines.contains_key(text_field(input, "key")?),
        ),
        "routineScheduler.checkingRoutineAdd" => {
            state
                .checking_routines
                .insert(text_field(input, "key")?.to_string(), true);
            Value::Null
        }
        "routineScheduler.checkingRoutineDelete" => {
            state.checking_routines.shift_remove(text_field(input, "key")?);
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
