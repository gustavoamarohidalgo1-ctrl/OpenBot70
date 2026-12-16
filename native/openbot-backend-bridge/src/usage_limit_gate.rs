use indexmap::IndexMap;
use openbot_usage_limit_gate::{backup_deadline, backup_wait_end, failure_delay, failure_end, future_reset, limit_key, refused_hold};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

static INSTANCES: LazyLock<Mutex<HashMap<u64, GateState>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

fn instances() -> Result<MutexGuard<'static, HashMap<u64, GateState>>, String> {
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

fn number(input: &Map<String, Value>, key: &str) -> Result<f64, String> {
    input.get(key).and_then(Value::as_f64).ok_or_else(invalid)
}

fn optional_number(value: &Value) -> Result<Option<f64>, String> {
    if value.is_null() { Ok(None) } else { value.as_f64().map(Some).ok_or_else(invalid) }
}

fn flag(input: &Map<String, Value>, key: &str) -> Result<bool, String> {
    input.get(key).and_then(Value::as_bool).ok_or_else(invalid)
}

fn account_id(input: &Map<String, Value>) -> Result<Option<&str>, String> {
    match input.get("accountId") {
        Some(Value::Null) => Ok(None),
        Some(Value::String(id)) => Ok(Some(id)),
        _ => Err(invalid()),
    }
}

struct Failure {
    provider: String,
    account_id: Option<String>,
    model: String,
    ends_at: f64,
    spent: bool,
    refused: bool,
    not_offered: bool,
    unlicensed: bool,
    usage_limit: bool,
}

impl Failure {
    fn refused_for(&self, provider: &str, account: Option<&str>) -> bool {
        self.refused && self.provider == provider && self.account_id.as_deref() == account
    }
}

#[derive(Default)]
struct GateState {
    tries: IndexMap<String, String>,
    read_released: IndexMap<String, Value>,
    seen: IndexMap<String, bool>,
    announced: IndexMap<String, bool>,
    failures: IndexMap<String, Failure>,
    refusals: HashMap<String, (f64, f64)>,
}

impl GateState {
    fn record_failure(&mut self, input: &Map<String, Value>) -> Result<Value, String> {
        let provider = text_field(input, "provider")?;
        let account = account_id(input)?;
        let model = text_field(input, "model")?;
        let agent = text_field(input, "agentId")?;
        let key = limit_key(provider, account, model);
        let now = number(input, "nowMs")?;
        let reset_delay = optional_number(input.get("resetDelayMs").ok_or_else(invalid)?)?;
        let spent = flag(input, "spent")?;
        let refused = flag(input, "refused")?;
        let not_offered = flag(input, "notOffered")?;
        let unlicensed = flag(input, "unlicensed")?;
        let usage_limit = flag(input, "usageLimit")?;
        let previous = self.failures.get(&key);
        let hold = refused.then(|| {
            let active = previous.is_some_and(|f| f.refused && f.ends_at > now);
            let (count, until, delay) = refused_hold(now, self.refusals.get(&key).copied(), active);
            self.refusals.insert(key.clone(), (count, until));
            delay
        });
        let ends_at = failure_end(now, previous.map_or(0.0, |f| f.ends_at), reset_delay, hold, not_offered || unlicensed);
        let failure = Failure {
            provider: provider.to_owned(),
            account_id: account.map(str::to_owned),
            model: model.to_owned(),
            ends_at,
            spent: spent || previous.is_some_and(|f| f.spent),
            refused: refused || previous.is_some_and(|f| f.refused),
            not_offered: not_offered || previous.is_some_and(|f| f.not_offered),
            unlicensed: unlicensed || previous.is_some_and(|f| f.unlicensed),
            usage_limit,
        };
        self.failures.insert(key.clone(), failure);
        self.seen.insert(key.clone(), true);
        self.consume_try(agent, &key);
        Ok(json!({"key": key, "delayMs": failure_delay(ends_at, now)}))
    }

    fn consume_try(&mut self, agent_id: &str, key: &str) {
        if self.tries.get(agent_id).is_some_and(|saved| saved == key) {
            self.tries.shift_remove(agent_id);
        }
    }

    fn failure_check(&self, input: &Map<String, Value>) -> Result<Value, String> {
        let provider = text_field(input, "provider")?;
        let account = account_id(input)?;
        let key = limit_key(provider, account, text_field(input, "model")?);
        let failure = self.failures.get(&key);
        let matched = match text_field(input, "check")? {
            "spent" => failure.is_some_and(|f| f.spent),
            "unlicensed" => failure.is_some_and(|f| f.unlicensed),
            "usageLimit" => failure.is_some_and(|f| f.usage_limit),
            "failed" => {
                let ignored = input.get("agentId").and_then(Value::as_str)
                    .is_some_and(|id| self.tries.get(id) == Some(&key));
                !ignored && (failure.is_some() || (flag(input, "coversAccount")? &&
                    self.failures.values().any(|f| f.refused_for(provider, account))))
            }
            _ => return Err(invalid()),
        };
        Ok(Value::Bool(matched))
    }

    fn backup_wait(&self, input: &Map<String, Value>) -> Result<Value, String> {
        let now = number(input, "nowMs")?;
        let mut reached = HashMap::new();
        for pair in input.get("limits").and_then(Value::as_array).ok_or_else(invalid)? {
            let key = pair.get(0).and_then(Value::as_str).ok_or_else(invalid)?;
            reached.insert(key, optional_number(pair.get(1).ok_or_else(invalid)?)?);
        }
        let mut refused = HashMap::new();
        for failure in self.failures.values().filter(|f| f.refused) {
            let account = (failure.provider.as_str(), failure.account_id.as_deref());
            let end = refused.entry(account).or_insert(failure.ends_at);
            *end = end.max(failure.ends_at);
        }
        let mut ends = Vec::new();
        for backup in input.get("backups").and_then(Value::as_array).ok_or_else(invalid)? {
            let row = object(backup)?;
            let provider = text_field(row, "provider")?;
            let account = account_id(row)?;
            let key = limit_key(provider, account, text_field(row, "model")?);
            let reset = reached.get(key.as_str()).copied();
            let failed = self.failures.get(&key).map(|f| f.ends_at);
            let refusal = if flag(row, "coversAccount")? { refused.get(&(provider, account)).copied() } else { None };
            if reset.is_some() || failed.is_some() || refusal.is_some() {
                ends.push(backup_deadline(reset, failed, refusal));
            }
        }
        Ok(Value::from(backup_wait_end(now, ends.into_iter())))
    }

    fn recover_account(&mut self, input: &Map<String, Value>) -> Result<Value, String> {
        let prefix = limit_key(text_field(input, "provider")?, account_id(input)?, "");
        let credentials_changed = flag(input, "credentialsChanged")?;
        self.refusals.retain(|key, _| !key.starts_with(&prefix));
        let keys = self.failures.iter()
            .filter(|(key, f)| key.starts_with(&prefix) && (f.refused || (credentials_changed && (f.not_offered || f.unlicensed))))
            .map(|(key, _)| Value::String(key.clone()))
            .collect();
        Ok(Value::Array(keys))
    }

    fn release_failure(&mut self, input: &Map<String, Value>) -> Result<Value, String> {
        let key = text_field(input, "key")?;
        let covers_account = flag(input, "coversAccount")?;
        let limited: HashSet<&str> = input.get("limited").and_then(Value::as_array).ok_or_else(invalid)?
            .iter().map(|id| id.as_str().ok_or_else(invalid)).collect::<Result<_, _>>()?;
        let Some(failure) = self.failures.shift_remove(key) else { return Ok(Value::Null) };
        let account = failure.account_id.as_deref();
        let wake = covers_account && failure.refused &&
            !self.failures.values().any(|f| f.refused_for(&failure.provider, account));
        let prefix = limit_key(&failure.provider, account, "");
        self.tries.retain(|_, saved| {
            limited.contains(saved.as_str()) || (saved != key && !(wake && saved.starts_with(&prefix)))
        });
        Ok(json!({
            "limit": {"provider": failure.provider, "accountId": account, "model": failure.model},
            "wake": wake
        }))
    }

    fn reached(&mut self, input: &Map<String, Value>) -> Result<Value, String> {
        let key = text_field(input, "key")?;
        let now = number(input, "nowMs")?;
        let named = future_reset(optional_number(input.get("resetsAt").ok_or_else(invalid)?)?, now);
        let previous = future_reset(optional_number(input.get("previous").ok_or_else(invalid)?)?, now);
        let from_usage = flag(input, "resetFromUsage")?;
        let blind = flag(input, "readBlind")?;
        let released = self.read_released.shift_remove(key).and_then(|v| v.as_f64());
        let reset = named.or(previous);
        self.seen.insert(key.to_owned(), true);
        Ok(json!({
            "resetsAt": reset,
            "resetFromUsage": named.is_none() && from_usage,
            "readBlind": reset.is_some() && (blind || (named.is_some() && future_reset(released, now).is_some()))
        }))
    }
}

pub fn run(request: Value) -> Result<Value, String> {
    let input = object(&request)?;
    let op = text_field(input, "op")?;
    if op == "usageLimitGate.create" {
        let instance = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed);
        instances()?.insert(instance, GateState::default());
        return value_result(json!({ "instance": instance }));
    }
    if op == "usageLimitGate.drop" {
        let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
        instances()?.remove(&instance);
        return value_result(Value::Null);
    }
    let instance = input.get("instance").and_then(Value::as_u64).ok_or_else(invalid)?;
    let mut guard = instances()?;
    let state = guard.get_mut(&instance).ok_or_else(invalid)?;
    let value = match op {
        "usageLimitGate.clear" => {
            *state = GateState::default();
            Value::Null
        }
        "usageLimitGate.failed" => state.record_failure(input)?,
        "usageLimitGate.failureCheck" => state.failure_check(input)?,
        "usageLimitGate.backupWaitEnd" => state.backup_wait(input)?,
        "usageLimitGate.recoverAccount" => state.recover_account(input)?,
        "usageLimitGate.releaseFailure" => state.release_failure(input)?,
        "usageLimitGate.reached" => state.reached(input)?,
        "usageLimitGate.completed" => {
            let key = text_field(input, "key")?;
            state.seen.insert(key.to_owned(), true);
            state.read_released.shift_remove(key);
            state.refusals.remove(key);
            Value::Null
        }
        "usageLimitGate.failureDelay" => {
            let key = text_field(input, "key")?;
            let now = number(input, "nowMs")?;
            match state.failures.get(key) {
                Some(f) if f.ends_at > now => Value::from(failure_delay(f.ends_at, now)),
                _ => Value::Null,
            }
        }
        "usageLimitGate.failedModels" => {
            let count = input.get("count").and_then(Value::as_u64).ok_or_else(invalid)?;
            Value::Array(state.failures.values().take(count as usize).map(|f| {
                let mut row = json!({"provider": f.provider, "model": f.model});
                if let Some(id) = f.account_id.as_ref().filter(|id| !id.is_empty()) {
                    row["providerAccountId"] = json!(id);
                }
                row
            }).collect())
        }
        "usageLimitGate.triesSet" => {
            state.tries.insert(
                text_field(input, "agentId")?.to_string(),
                text_field(input, "key")?.to_string(),
            );
            Value::Null
        }
        "usageLimitGate.triesGet" => state
            .tries
            .get(text_field(input, "agentId")?)
            .map_or(Value::Null, |key| Value::String(key.clone())),
        "usageLimitGate.triesDelete" => {
            state.tries.shift_remove(text_field(input, "agentId")?);
            Value::Null
        }
        "usageLimitGate.triesDeleteIfEquals" => {
            let agent_id = text_field(input, "agentId")?;
            let key = text_field(input, "key")?;
            state.consume_try(agent_id, key);
            Value::Null
        }
        "usageLimitGate.triesDeleteMatchingValue" => {
            let key = text_field(input, "key")?;
            state.tries.retain(|_, try_key| try_key != key);
            Value::Null
        }
        "usageLimitGate.triesEntries" => Value::Array(
            state
                .tries
                .iter()
                .map(|(agent_id, key)| json!([agent_id, key]))
                .collect(),
        ),
        "usageLimitGate.triesClear" => {
            state.tries.clear();
            Value::Null
        }
        "usageLimitGate.readReleasedGet" => state
            .read_released
            .get(text_field(input, "key")?)
            .cloned()
            .unwrap_or(Value::Null),
        "usageLimitGate.readReleasedSet" => {
            let value = input.get("value").ok_or_else(invalid)?;
            if !value.is_number() {
                return Err(invalid());
            }
            state
                .read_released
                .insert(text_field(input, "key")?.to_string(), value.clone());
            Value::Null
        }
        "usageLimitGate.readReleasedDelete" => {
            state.read_released.shift_remove(text_field(input, "key")?);
            Value::Null
        }
        "usageLimitGate.readReleasedDeleteStarting" => {
            let prefix = text_field(input, "prefix")?;
            state
                .read_released
                .retain(|key, _| !key.starts_with(prefix));
            Value::Null
        }
        "usageLimitGate.readReleasedClear" => {
            state.read_released.clear();
            Value::Null
        }
        "usageLimitGate.seenHas" => {
            Value::Bool(state.seen.contains_key(text_field(input, "key")?))
        }
        "usageLimitGate.seenAdd" => {
            state.seen.insert(text_field(input, "key")?.to_string(), true);
            Value::Null
        }
        "usageLimitGate.seenClear" => {
            state.seen.clear();
            Value::Null
        }
        "usageLimitGate.announcedHas" => Value::Bool(
            state.announced.contains_key(text_field(input, "provider")?),
        ),
        "usageLimitGate.announcedAdd" => {
            state
                .announced
                .insert(text_field(input, "provider")?.to_string(), true);
            Value::Null
        }
        "usageLimitGate.announcedDelete" => {
            state
                .announced
                .shift_remove(text_field(input, "provider")?);
            Value::Null
        }
        "usageLimitGate.announcedClear" => {
            state.announced.clear();
            Value::Null
        }
        _ => return Err(invalid()),
    };
    value_result(value)
}
