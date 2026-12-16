use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

static CLIENTS: LazyLock<Mutex<HashMap<String, Tracker>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

const MINUTE: i64 = 60_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Notification {
    method: String,
    thread_id: String,
    turn_id: Option<String>,
    key: Option<String>,
    now: i64,
    interrupted: bool,
    retry: bool,
    item: Option<String>,
    item_id: Option<String>,
    text: Option<String>,
    tool: Option<String>,
    receivers: Vec<String>,
    agent: Option<String>,
}

fn input_key(content: Option<&Value>) -> String {
    let mut pieces: Vec<String> = Vec::new();
    if let Some(items) = content.and_then(Value::as_array) {
        for part in items {
            let Some(record) = part.as_object() else {
                continue;
            };
            if record.get("type").and_then(Value::as_str) != Some("text") {
                continue;
            }
            if let Some(text) = record.get("text").and_then(Value::as_str) {
                pieces.push(text.to_string());
            }
        }
    }
    let joined = pieces.join("\n");
    serde_json::to_string(&joined).unwrap_or_else(|_| "\"\"".to_string())
}

fn notification_from(
    method: String,
    thread_id: String,
    params: &Value,
    key: Option<String>,
    interrupted: bool,
    now: i64,
) -> Notification {
    let item = params.get("item").and_then(Value::as_object);
    let item_type = item
        .and_then(|record| record.get("type"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let item_id = item
        .and_then(|record| record.get("id"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let text = if item_type.as_deref() == Some("userMessage") {
        Some(input_key(item.and_then(|record| record.get("content"))))
    } else {
        None
    };
    let receivers = match item
        .and_then(|record| record.get("receiverThreadIds"))
        .and_then(Value::as_array)
    {
        Some(entries) => entries
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
        None => Vec::new(),
    };
    Notification {
        method,
        thread_id,
        turn_id: params
            .get("turn")
            .and_then(Value::as_object)
            .and_then(|turn| turn.get("id"))
            .and_then(Value::as_str)
            .map(str::to_string),
        key,
        now,
        interrupted,
        retry: params.get("willRetry") == Some(&Value::Bool(true)),
        item: item_type,
        item_id,
        text,
        tool: item
            .and_then(|record| record.get("tool"))
            .and_then(Value::as_str)
            .map(str::to_string),
        receivers,
        agent: item
            .and_then(|record| record.get("agentThreadId"))
            .and_then(Value::as_str)
            .map(str::to_string),
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Action {
    Steer {
        id: u64,
        params: Value,
    },
    Settle { id: u64, accepted: bool },
    Notify {
        method: String,
        thread_id: String,
        params: Value,
        key: Option<String>,
        interrupted: bool,
        now: i64,
    },
    Stop { thread: String },
    Request { id: String, thread: String, key: String },
    Respond { id: String, now: i64 },
    Stalls { before: i64, now: i64, interrupted: HashSet<String> },
    Clear,
}

struct Steer {
    id: u64,
    text: String,
    delivery: String,
    accepted: bool,
}

struct Clock {
    key: String,
    thread: String,
    turn: String,
    at: i64,
    retrying: bool,
    items: HashSet<String>,
}

#[derive(Default)]
struct Tracker {
    steers: HashMap<String, Vec<Steer>>,
    inputs: HashMap<String, HashSet<String>>,
    late: HashMap<u64, String>,
    clocks: Vec<Clock>,
    hosts: HashMap<String, (String, String)>,
    parents: HashMap<String, String>,
    children: Vec<String>,
    stopped: HashSet<String>,
}

impl Tracker {
    fn settle(&mut self, id: u64, accepted: bool) -> Option<String> {
        if let Some(delivery) = self.late.remove(&id) {
            return accepted.then_some(delivery);
        }
        for steers in self.steers.values_mut() {
            if let Some(index) = steers.iter().position(|entry| entry.id == id) {
                if accepted {
                    steers[index].accepted = true;
                } else {
                    steers.remove(index);
                }
                break;
            }
        }
        self.steers.retain(|_, entries| !entries.is_empty());
        None
    }

    fn take_input(&mut self, key: &str, item_id: &str, text: &str) {
        let inputs = self.inputs.entry(key.to_owned()).or_default();
        if !inputs.insert(item_id.to_owned()) {
            return;
        }
        let Some(steers) = self.steers.get_mut(key) else {
            return;
        };
        if let Some(index) = steers.iter().position(|entry| entry.text == text) {
            steers.remove(index);
        } else if inputs.len() > 1 && !steers.is_empty() {
            steers.remove(0);
        }
    }

    fn complete(&mut self, key: &str, interrupted: bool) -> Vec<String> {
        self.inputs.remove(key);
        self.clocks.retain(|clock| clock.key != key);
        self.hosts.retain(|_, (_, turn)| turn != key);
        let mut unread = Vec::new();
        if let Some(steers) = self.steers.remove(key)
            && !interrupted
        {
            for steer in steers {
                if steer.accepted {
                    unread.push(steer.delivery);
                } else {
                    self.late.insert(steer.id, steer.delivery);
                }
            }
        }
        unread
    }

    fn ancestors<'a>(&'a self, thread: &'a str) -> impl Iterator<Item = &'a str> {
        std::iter::successors(Some(thread), |current| self.parents.get(*current).map(String::as_str))
    }

    fn activity(&mut self, thread: &str, now: i64, retry: bool) {
        let mut current = Some(thread);
        while let Some(id) = current {
            for clock in &mut self.clocks {
                if clock.thread == id && !(retry && clock.retrying) {
                    clock.retrying = retry;
                    clock.at = now;
                }
            }
            current = self.parents.get(id).map(String::as_str);
        }
    }

    fn stop(&mut self, thread: &str, include_root: bool) -> Vec<String> {
        let mut pending = vec![thread.to_owned()];
        let mut result = Vec::new();
        while let Some(id) = pending.pop() {
            self.stopped.insert(id.clone());
            pending.extend(self.children.iter().rev().filter(|child| self.parents.get(*child) == Some(&id)).cloned());
            if include_root || id != thread {
                result.push(id);
            }
        }
        result
    }

    fn observe(&mut self, event: Notification) -> Value {
        let mut unread = Vec::new();
        let mut stop = Vec::new();
        let mut stop_turn = false;
        let thread = &event.thread_id;
        let key = event.key.as_deref();
        let item_event = matches!(event.method.as_str(), "item/started" | "item/completed");
        let user = event.item.as_deref() == Some("userMessage");
        if event.method == "turn/completed" {
            if let Some(key) = key {
                unread = self.complete(key, event.interrupted);
            }
        } else {
            if item_event && let (Some(key), Some(id)) = (key, &event.item_id) {
                if user {
                    self.take_input(key, id, event.text.as_deref().unwrap_or_default());
                } else if !matches!(event.item.as_deref(), Some("agentMessage" | "reasoning" | "plan"))
                    && let Some(clock) = self.clocks.iter_mut().find(|clock| clock.key == key)
                {
                    if event.method == "item/started" {
                        clock.items.insert(id.clone());
                    } else {
                        clock.items.remove(id);
                    }
                }
            }
            if event.method == "turn/started" && let (Some(key), Some(turn)) = (key, &event.turn_id) {
                let clock = Clock {
                    key: key.to_owned(), thread: thread.clone(), turn: turn.clone(),
                    at: event.now, retrying: false, items: HashSet::new(),
                };
                if let Some(old) = self.clocks.iter_mut().find(|old| old.key == key) {
                    *old = clock;
                } else {
                    self.clocks.push(clock);
                }
                if self.parents.get(thread).is_some_and(|parent| self.stopped.contains(parent)) {
                    stop_turn = true;
                } else if !event.interrupted {
                    self.stopped.remove(thread);
                }
            }
            if !user {
                self.activity(thread, event.now, event.method == "error" && event.retry);
            }
        }
        if item_event {
            let children = match event.item.as_deref() {
                Some("collabAgentToolCall") if matches!(event.tool.as_deref(), Some("spawnAgent" | "resumeAgent" | "sendInput")) => event.receivers,
                Some("subAgentActivity") => event.agent.into_iter().collect(),
                _ => Vec::new(),
            };
            for child in children {
                if self.parents.get(&child) == Some(thread) || self.ancestors(thread).any(|id| id == child) {
                    continue;
                }
                if self.parents.insert(child.clone(), thread.clone()).is_none() {
                    self.children.push(child.clone());
                }
                if self.stopped.contains(thread) {
                    stop.extend(self.stop(&child, true));
                }
            }
        }
        json!({"unread":unread,"stop":stop,"stopTurn":stop_turn,"running":!self.clocks.is_empty()})
    }

    fn stalls(&mut self, before: i64, now: i64, interrupted: &HashSet<String>) -> Vec<Value> {
        let asleep = now.saturating_sub(before).saturating_sub(MINUTE);
        let mut stalled = Vec::new();
        for clock in &mut self.clocks {
            if asleep > MINUTE {
                clock.at = now.min(clock.at.saturating_add(asleep));
            }
        }
        for clock in &self.clocks {
            let silent = now.saturating_sub(clock.at);
            let limit = if !clock.items.is_empty() { 60 } else if clock.retrying { 25 } else { 15 };
            if silent >= limit * MINUTE && !self.parents.contains_key(&clock.thread)
                && !interrupted.contains(&clock.key)
                && !self.hosts.values().any(|(thread, _)| self.ancestors(thread).any(|id| id == clock.thread))
            {
                stalled.push(json!({
                    "threadId":clock.thread,"turnId":clock.turn,"openItems":clock.items.len(),
                    "silentForMinutes":silent.div_euclid(MINUTE)
                }));
            }
        }
        stalled
    }
}

pub(super) fn run(request: Value) -> Result<Value, String> {
    let owner = request["owner"].as_str().ok_or("invalidRequest")?.to_owned();
    let action = serde_json::from_value(request).map_err(|_| "invalidRequest")?;
    let mut clients = CLIENTS.lock().map_err(|_| "internal")?;
    if matches!(action, Action::Clear) {
        clients.remove(&owner);
        return Ok(json!({}));
    }
    let tracker = clients.entry(owner).or_default();
    match action {
        Action::Steer { id, params } => {
            let Some(thread_id) = params.get("threadId").and_then(Value::as_str) else {
                return Ok(json!({}));
            };
            let Some(turn_id) = params.get("expectedTurnId").and_then(Value::as_str) else {
                return Ok(json!({}));
            };
            let Some(delivery) = params.get("clientUserMessageId").and_then(Value::as_str) else {
                return Ok(json!({}));
            };
            let key = serde_json::to_string(&json!([thread_id, turn_id])).map_err(|_| "invalidRequest")?;
            let text = input_key(params.get("input"));
            tracker.steers.entry(key).or_default().push(Steer {
                id,
                delivery: delivery.to_string(),
                text,
                accepted: false,
            });
            return Ok(json!({"threadId": thread_id, "turnId": turn_id}));
        }
        Action::Settle { id, accepted } => return Ok(json!({"unread":tracker.settle(id, accepted)})),
        Action::Notify { method, thread_id, params, key, interrupted, now } => {
            let event = notification_from(method, thread_id, &params, key, interrupted, now);
            return Ok(tracker.observe(event));
        }
        Action::Stop { thread } => return Ok(json!({"stop":tracker.stop(&thread,false)})),
        Action::Request { id, thread, key } => {
            tracker.hosts.insert(id, (thread, key));
        }
        Action::Respond { id, now } => {
            if let Some((thread, _)) = tracker.hosts.remove(&id) {
                tracker.activity(&thread, now, false);
            }
        }
        Action::Stalls { before, now, interrupted } => return Ok(json!({"stalled":tracker.stalls(before,now,&interrupted)})),
        Action::Clear => (),
    }
    Ok(json!({}))
}
