use super::background_task;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashSet;

const TASK_LABEL_LENGTH: f64 = 160.0;
const TURN_STALL_MS: i64 = 15 * 60_000;
const GRACE_MS: i64 = 2 * 60_000;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Activity {
    Roster {
        tasks: Vec<Value>,
        previous: Vec<String>,
        count: usize,
        active: bool,
    },
    Quiet {
        persistent: bool,
        count: usize,
        quiet_for: Option<f64>,
        last_output: i64,
        now: i64,
    },
    Watch {
        before: i64,
        now: i64,
        interval: i64,
        tool_limit: i64,
        last_activity: i64,
        stopped_at: Option<i64>,
        waiting: bool,
        current: bool,
        stopping: bool,
        compacting: bool,
        tools: usize,
        hosts: usize,
    },
}

fn roster(tasks: &[Value], previous: &[String], count: usize, active: bool) -> Value {
    let mut visible = 0;
    let mut roster = Vec::new();
    for task in tasks {
        if task.get("ambient").and_then(Value::as_bool) != Some(true) {
            visible += 1;
            roster.extend(background_task(task, TASK_LABEL_LENGTH));
        }
    }
    let mut removed = Vec::new();
    if !active {
        let present: HashSet<_> = roster.iter().filter_map(|task| task["id"].as_str()).collect();
        for (index, id) in previous.iter().enumerate() {
            if !present.contains(id.as_str()) {
                removed.push(index);
            }
        }
    }
    let transition = match (count, visible) {
        (0, 1..) => "hold",
        (1.., 0) => "await",
        _ => "none",
    };
    json!({
        "count":visible,
        "roster":roster,
        "removed":removed,
        "notify":visible > count || transition == "await",
        "transition":transition
    })
}

pub(super) fn run(request: Value) -> Result<Value, String> {
    let state: Activity = serde_json::from_value(request).map_err(|_| "invalidRequest")?;
    Ok(match state {
        Activity::Roster { tasks, previous, count, active } => roster(&tasks, &previous, count, active),
        Activity::Quiet { persistent, count, quiet_for, last_output, now } => {
            let elapsed = now.saturating_sub(last_output);
            json!({"release":persistent && count > 0 && quiet_for.is_some_and(|min| elapsed as f64 >= min)})
        }
        Activity::Watch {
            before, now, interval, tool_limit, mut last_activity, stopped_at,
            waiting, current, stopping, compacting, tools, hosts,
        } => {
            let asleep = now.saturating_sub(before).saturating_sub(interval);
            if waiting {
                last_activity = now;
            } else if asleep > interval {
                last_activity = now.min(last_activity.saturating_add(asleep));
            }
            let silence = now.saturating_sub(last_activity);
            let limit = if tools > 0 || compacting { tool_limit } else { TURN_STALL_MS };
            let action = if waiting || !current || stopping {
                "wait"
            } else {
                match stopped_at {
                    Some(at) if now.saturating_sub(at) < GRACE_MS => "wait",
                    Some(_) => "close",
                    None if silence < limit => "wait",
                    None if hosts > 0 => "abort",
                    None => "close",
                }
            };
            json!({"action":action,"lastActivityAt":last_activity,"silentForMinutes":silence.div_euclid(60_000)})
        }
    })
}
