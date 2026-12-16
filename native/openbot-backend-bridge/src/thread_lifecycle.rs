use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, LifecycleState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, LifecycleState>>, String> {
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

fn flag(input: &Map<String, Value>, key: &str) -> Result<bool, String> {
    input.get(key).and_then(Value::as_bool).ok_or_else(invalid)
}

#[derive(Default)]
struct LifecycleState {
    session_starts: IndexMap<String, i64>,
    pending_handoffs: IndexMap<String, String>,
    failed_turn_images: IndexMap<String, Vec<String>>,
    given_turn_context: IndexMap<String, String>,
    pending_runtime_refreshes: HashSet<String>,
    mcp_runtime_refreshes: HashSet<String>,
    thread_runtime_refreshes: IndexMap<String, i64>,
    pending_starts: IndexMap<String, i64>,
    pending_main_starts: IndexMap<String, i64>,
}

impl LifecycleState {
    fn refresh_plan(&mut self, input: &Map<String, Value>) -> Result<Value, String> {
        let agent = text_field(input, "agentId")?;
        let reset = flag(input, "settingsReset")?;
        let reloadable = flag(input, "reloadable")?;
        if reset {
            self.pending_runtime_refreshes.insert(agent.to_owned());
        }
        if !self.pending_runtime_refreshes.contains(agent) || self.pending_starts.contains_key(agent) {
            return Ok(Value::Null);
        }
        Ok(json!({
            "reload": reloadable,
            "waitForBackground": reloadable && !self.mcp_runtime_refreshes.contains(agent)
        }))
    }

    fn mark(&self, thread_id: &str) -> i64 {
        self.thread_runtime_refreshes.get(thread_id).copied().unwrap_or(0)
    }

    fn increment_mark(&mut self, thread_id: &str) -> i64 {
        let mark = self.thread_runtime_refreshes.entry(thread_id.to_owned()).or_default();
        *mark += 1;
        *mark
    }

    fn refresh_sessions(&mut self, input: &Map<String, Value>) -> Result<Value, String> {
        let thread_id = text_field(input, "threadId")?;
        let sessions = input.get("sessions").and_then(Value::as_array).ok_or_else(invalid)?;
        let reload_provider = match input.get("reloadProvider") {
            Some(Value::Null) => None,
            Some(Value::String(provider)) => Some(provider.as_str()),
            _ => return Err(invalid()),
        };
        let mut reload = reload_provider.is_some();
        let mut active = Vec::new();
        for session in sessions {
            let row = object(session)?;
            if text_field(row, "state")? == "active" {
                reload &= Some(text_field(row, "provider")?) == reload_provider;
                active.push(text_field(row, "externalSessionId")?);
            }
        }
        self.increment_mark(thread_id);
        Ok(json!({ "reload": reload && !active.is_empty(), "active": active }))
    }

    fn context_busy(&self, input: &Map<String, Value>) -> Result<Value, String> {
        let starts = if flag(input, "main")? { &self.pending_main_starts } else { &self.pending_starts };
        Ok(Value::Bool(
            starts.contains_key(text_field(input, "agentId")?)
                || flag(input, "compacting")?
                || flag(input, "starting")?
                || flag(input, "active")?,
        ))
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "threadLifecycle.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, LifecycleState::default());
        return value_result(json!({ "instance": instance }));
    }
    if op == "threadLifecycle.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "threadLifecycle.incrementSessionStart" => {
            let key = text_field(input, "key")?;
            let count = state.session_starts.get(key).copied().unwrap_or(0) + 1;
            state.session_starts.insert(key.to_string(), count);
            Value::from(count)
        }
        "threadLifecycle.pendingHandoffGet" => state
            .pending_handoffs
            .get(text_field(input, "threadId")?)
            .map_or(Value::Null, |text| Value::String(text.clone())),
        "threadLifecycle.pendingHandoffSet" => {
            state.pending_handoffs.insert(
                text_field(input, "threadId")?.to_string(),
                text_field(input, "handoff")?.to_string(),
            );
            Value::Null
        }
        "threadLifecycle.pendingHandoffDelete" => {
            state.pending_handoffs.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "threadLifecycle.pendingHandoffClear" => {
            state.pending_handoffs.clear();
            Value::Null
        }
        "threadLifecycle.pendingHandoffEntries" => Value::Array(
            state
                .pending_handoffs
                .iter()
                .map(|(key, value)| json!([key, value]))
                .collect(),
        ),
        "threadLifecycle.failedImagesGet" => state
            .failed_turn_images
            .get(text_field(input, "threadId")?)
            .map_or(Value::Null, |images| Value::Array(images.iter().cloned().map(Value::String).collect())),
        "threadLifecycle.failedImagesSet" => {
            let images = input
                .get("images")
                .and_then(Value::as_array)
                .ok_or_else(invalid)?
                .iter()
                .map(|value| value.as_str().map(str::to_string).ok_or_else(invalid))
                .collect::<Result<Vec<_>, _>>()?;
            state.failed_turn_images.insert(
                text_field(input, "threadId")?.to_string(),
                images,
            );
            Value::Null
        }
        "threadLifecycle.failedImagesDelete" => {
            state.failed_turn_images.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "threadLifecycle.failedImagesClear" => {
            state.failed_turn_images.clear();
            Value::Null
        }
        "threadLifecycle.givenContextGet" => state
            .given_turn_context
            .get(text_field(input, "threadId")?)
            .map_or(Value::Null, |text| Value::String(text.clone())),
        "threadLifecycle.givenContextChanged" => {
            let current = text_field(input, "current")?;
            Value::Bool(state.given_turn_context.get(text_field(input, "threadId")?).is_some_and(|given| given != current))
        }
        "threadLifecycle.givenContextSet" => {
            state.given_turn_context.insert(
                text_field(input, "threadId")?.to_string(),
                text_field(input, "value")?.to_string(),
            );
            Value::Null
        }
        "threadLifecycle.givenContextDelete" => {
            state.given_turn_context.shift_remove(text_field(input, "threadId")?);
            Value::Null
        }
        "threadLifecycle.givenContextClear" => {
            state.given_turn_context.clear();
            Value::Null
        }
        "threadLifecycle.refreshAdd" => {
            let agent = text_field(input, "agentId")?;
            state.pending_runtime_refreshes.insert(agent.to_owned());
            if input.get("immediate") == Some(&Value::Bool(true)) {
                state.mcp_runtime_refreshes.insert(agent.to_owned());
            }
            Value::Null
        }
        "threadLifecycle.refreshPlan" => state.refresh_plan(input)?,
        "threadLifecycle.refreshSessions" => state.refresh_sessions(input)?,
        "threadLifecycle.refreshComplete" => {
            let agent = text_field(input, "agentId")?;
            state.pending_runtime_refreshes.remove(agent);
            state.mcp_runtime_refreshes.remove(agent);
            Value::Null
        }
        "threadLifecycle.contextBusy" => state.context_busy(input)?,
        "threadLifecycle.refreshHas" => Value::Bool(
            state.pending_runtime_refreshes.contains(text_field(input, "agentId")?),
        ),
        "threadLifecycle.refreshDelete" => {
            state.pending_runtime_refreshes.remove(text_field(input, "agentId")?);
            Value::Null
        }
        "threadLifecycle.mcpRefreshAdd" => {
            state.mcp_runtime_refreshes.insert(text_field(input, "agentId")?.to_string());
            Value::Null
        }
        "threadLifecycle.mcpRefreshHas" => Value::Bool(
            state.mcp_runtime_refreshes.contains(text_field(input, "agentId")?),
        ),
        "threadLifecycle.mcpRefreshDelete" => {
            state.mcp_runtime_refreshes.remove(text_field(input, "agentId")?);
            Value::Null
        }
        "threadLifecycle.threadMarkGet" => Value::from(state.mark(text_field(input, "threadId")?)),
        "threadLifecycle.threadMarkIncrement" => Value::from(state.increment_mark(text_field(input, "threadId")?)),
        "threadLifecycle.activeMarks" => {
            let ids = input.get("threadIds").and_then(Value::as_array).ok_or_else(invalid)?;
            let mut marks = Vec::with_capacity(ids.len());
            for value in ids {
                let id = value.as_str().ok_or_else(invalid)?;
                marks.push(json!([id, state.mark(id)]));
            }
            Value::Array(marks)
        }
        "threadLifecycle.runtimeUnchanged" => Value::Bool(
            flag(input, "hasActiveSession")?
                && input.get("mark").and_then(Value::as_i64) == Some(state.mark(text_field(input, "threadId")?)),
        ),
        "threadLifecycle.threadMarks" => {
            let mut marks = Map::new();
            for (thread_id, mark) in &state.thread_runtime_refreshes {
                marks.insert(thread_id.clone(), Value::from(*mark));
            }
            Value::Object(marks)
        }
        "threadLifecycle.startHold" => {
            let agent_id = text_field(input, "agentId")?;
            let side = input.get("sideThread").and_then(Value::as_bool).unwrap_or(false);
            let count = state.pending_starts.get(agent_id).copied().unwrap_or(0) + 1;
            state.pending_starts.insert(agent_id.to_string(), count);
            if !side {
                let main = state.pending_main_starts.get(agent_id).copied().unwrap_or(0) + 1;
                state.pending_main_starts.insert(agent_id.to_string(), main);
            }
            Value::Null
        }
        "threadLifecycle.startRelease" => {
            let agent_id = text_field(input, "agentId")?;
            let side = input.get("sideThread").and_then(Value::as_bool).unwrap_or(false);
            if let Some(count) = state.pending_starts.get(agent_id).copied() {
                if count > 1 {
                    state.pending_starts.insert(agent_id.to_string(), count - 1);
                } else {
                    state.pending_starts.shift_remove(agent_id);
                }
            }
            if !side
                && let Some(count) = state.pending_main_starts.get(agent_id).copied()
            {
                if count > 1 {
                    state.pending_main_starts.insert(agent_id.to_string(), count - 1);
                } else {
                    state.pending_main_starts.shift_remove(agent_id);
                }
            }
            Value::Null
        }
        "threadLifecycle.startHas" => Value::Bool(
            state.pending_starts.contains_key(text_field(input, "agentId")?),
        ),
        "threadLifecycle.mainStartHas" => Value::Bool(
            state.pending_main_starts.contains_key(text_field(input, "agentId")?),
        ),
        "threadLifecycle.clear" => {
            *state = LifecycleState::default();
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
