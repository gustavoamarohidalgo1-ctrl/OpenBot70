use super::{
    BridgeToolInput, calls_bridge_decision, field_str_array, mcp_target, names_bridge_tool,
    runs_titled_decision, tool_namespace_tools,
};
use fancy_regex::Regex;
use serde_json::{Map, Value};

fn flag(value: &Value, key: &str) -> bool {
    value.get(key) == Some(&Value::Bool(true))
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn opt_string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

fn opt_i64(value: &Value, key: &str) -> Option<i64> {
    value.get(key).and_then(Value::as_i64)
}

fn chunk_text_stage(input: &Value) -> Result<Value, String> {
    let update_text = text(input, "text").unwrap_or("");
    let turn_text = text(input, "turnText").unwrap_or("");
    let text_empty = turn_text.trim().is_empty();
    let answer_optional = flag(input, "answerOptional");
    let quota = input.get("quota").and_then(Value::as_str).filter(|value| !value.is_empty());
    let action = if flag(input, "isNoise") {
        "ignore"
    } else if flag(input, "isSignInLost") {
        "signInLost"
    } else if flag(input, "isPlanUsedUp") {
        "planUsedUp"
    } else if flag(input, "isConnectionLost") {
        "connectionLost"
    } else if text_empty && flag(input, "isEmptyReply") && answer_optional {
        "ignore"
    } else if text_empty && flag(input, "isEmptyReply") {
        "emptyReply"
    } else if quota.is_some() {
        "quota"
    } else {
        "continue"
    };
    let mut out = Map::new();
    if action == "continue" {
        let harness = Regex::new(r"^\s*API Error: [^\n]*The response above may be incomplete\.\s*$")
            .map_err(|_| "invalidRequest".to_string())?
            .is_match(update_text)
            .unwrap_or(false);
        let next = if harness {
            "harnessError"
        } else if flag(input, "resumesReport") {
            "resumesThought"
        } else {
            "continue"
        };
        out.insert("action".to_string(), Value::String(next.to_string()));
        return Ok(Value::Object(out));
    }
    out.insert("action".to_string(), Value::String(action.to_string()));
    if action == "quota" {
        out.insert(
            "quota".to_string(),
            quota.map_or(Value::Null, |value| Value::String(value.to_string())),
        );
    }
    Ok(Value::Object(out))
}

fn chunk_apply_plan(input: &Value) -> Result<Value, String> {
    let effective_text = text(input, "effectiveText").unwrap_or("").to_string();
    let turn_text = text(input, "turnText").unwrap_or("").to_string();
    let message_id = opt_string(input, "messageId");
    let turn_text_message_id = opt_string(input, "turnTextMessageId");
    let message_per_id = flag(input, "messagePerId");
    let resends_answer = flag(input, "resendsAnswer");
    let stream_answer = flag(input, "streamAnswer");
    let failure_cause_network = flag(input, "failureCauseNetwork");
    let answer_paused = flag(input, "answerPaused");
    let clear_network_failure = failure_cause_network && flag(input, "textTrimNonEmpty");
    let complete_thought = flag(input, "originalTextPresent");
    let chunk = effective_text.clone();
    let mut text = effective_text.clone();
    let mut hold_reply = false;
    let mut text_message_start: Option<i64> = None;
    let turn_text_message_id_matches = message_id.is_some()
        && turn_text_message_id.is_some()
        && message_id == turn_text_message_id
        && !turn_text.is_empty();
    if message_per_id
        && !text.is_empty()
        && message_id.is_some()
        && turn_text_message_id.is_some()
        && message_id != turn_text_message_id
        && !turn_text.is_empty()
    {
        let steered_reply_id = opt_string(input, "steeredReplyId");
        let sdk_failure_at_before = opt_i64(input, "turnSdkFailureAt");
        let text_tool_call_at_before = opt_i64(input, "textToolCallAtBefore");
        let answers_steer = steered_reply_id.is_some()
            && steered_reply_id == turn_text_message_id
            && sdk_failure_at_before.is_none()
            && text_tool_call_at_before.is_none();
        if answers_steer {
            hold_reply = true;
        } else {
            let separator = if turn_text.ends_with("\n\n") {
                ""
            } else if turn_text.ends_with('\n') {
                "\n"
            } else {
                "\n\n"
            };
            text_message_start = Some(
                turn_text.len() as i64 + separator.len() as i64 + text.len() as i64 - chunk.len() as i64,
            );
            text = format!("{separator}{text}");
        }
    }
    let mut out = Map::new();
    out.insert("clearNetworkFailure".to_string(), Value::Bool(clear_network_failure));
    out.insert("completeThought".to_string(), Value::Bool(complete_thought));
    out.insert("holdReply".to_string(), Value::Bool(hold_reply));
    let set_text_message_start = !hold_reply && text_message_start.is_some();
    out.insert("setTextMessageStart".to_string(), Value::Bool(set_text_message_start));
    out.insert(
        "textMessageStart".to_string(),
        text_message_start.map_or(Value::Null, Value::from),
    );
    let mut set_message_chunks = false;
    let mut message_chunks = 0i64;
    let mut last_chunk_at: Option<i64> = None;
    if resends_answer && !text.is_empty() {
        let chunks = opt_i64(input, "turnMessageChunks").unwrap_or(0);
        let next_chunks = if turn_text_message_id_matches { chunks + 1 } else { 1 };
        set_message_chunks = true;
        message_chunks = next_chunks;
        if next_chunks > 2 {
            last_chunk_at = Some(turn_text.len() as i64);
        }
    }
    out.insert("setMessageChunks".to_string(), Value::Bool(set_message_chunks));
    out.insert("messageChunks".to_string(), Value::from(message_chunks));
    out.insert(
        "lastChunkAt".to_string(),
        last_chunk_at.map_or(Value::Null, Value::from),
    );
    let set_text_message_id = message_id
        .as_ref()
        .is_some_and(|_| !text.is_empty() || turn_text_message_id.is_none());
    out.insert("setTextMessageId".to_string(), Value::Bool(set_text_message_id));
    out.insert(
        "textMessageId".to_string(),
        message_id.clone().map_or(Value::Null, Value::String),
    );
    let sdk_failure_at_before = opt_i64(input, "turnSdkFailureAt");
    let sdk_failure_at_set = sdk_failure_at_before.is_none() && flag(input, "sdkFailureHit");
    let sdk_failure_at_after = if sdk_failure_at_set {
        Some(turn_text.len() as i64)
    } else {
        sdk_failure_at_before
    };
    out.insert("sdkFailureAtSet".to_string(), Value::Bool(sdk_failure_at_set));
    let sdk_failure_value = if hold_reply {
        0
    } else {
        turn_text.encode_utf16().count() as i64
    };
    out.insert("sdkFailureAt".to_string(), Value::from(sdk_failure_value));
    let starts: Vec<String> = input
        .get("textToolCallStarts")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let text_tool_call_active = flag(input, "textToolCallActive") && sdk_failure_at_after.is_none();
    let mut text_tool_call_at = opt_i64(input, "textToolCallAtBefore");
    let mut released = String::new();
    let mut has_text_tool_call_at = false;
    if text_tool_call_active {
        if text_tool_call_at.is_none()
            && starts
                .iter()
                .any(|start| text.trim_start().starts_with(start.as_str()))
        {
            text_tool_call_at = Some(turn_text.len() as i64);
            has_text_tool_call_at = true;
        } else if text_tool_call_at == Some(0)
            || (text_tool_call_at.is_none() && turn_text.is_empty())
        {
            let message = format!("{turn_text}{text}").trim_start().to_string();
            if starts
                .iter()
                .any(|start| message.starts_with(start.as_str()) || start.starts_with(message.as_str()))
            {
                text_tool_call_at = Some(0);
                has_text_tool_call_at = true;
            } else if text_tool_call_at == Some(0) {
                text_tool_call_at = None;
                has_text_tool_call_at = true;
                released = turn_text.clone();
            }
        }
    }
    out.insert("setTextToolCallAt".to_string(), Value::Bool(has_text_tool_call_at));
    out.insert(
        "textToolCallAt".to_string(),
        text_tool_call_at.map_or(Value::Null, Value::from),
    );
    let held = sdk_failure_at_after.is_some() || text_tool_call_at.is_some();
    let mut clear_paused = false;
    let mut paused_separator = false;
    if answer_paused && !text.is_empty() {
        clear_paused = true;
        let turn_ends_space = turn_text.chars().last().is_some_and(char::is_whitespace);
        let text_starts_space = text.chars().next().is_some_and(char::is_whitespace);
        if !turn_ends_space && !text_starts_space {
            text = format!("\n{text}");
            paused_separator = true;
        }
    }
    out.insert("clearPaused".to_string(), Value::Bool(clear_paused));
    out.insert("pausedSeparator".to_string(), Value::Bool(paused_separator));
    let received_output = (!chunk.trim().is_empty() || !released.trim().is_empty()) && !held;
    out.insert("receivedOutput".to_string(), Value::Bool(received_output));
    let attempt_text = !text.trim().is_empty() && !held;
    out.insert("attemptText".to_string(), Value::Bool(attempt_text));
    let stream = stream_answer && !text.is_empty() && !held;
    out.insert(
        "emitStarted".to_string(),
        Value::Bool(stream && (hold_reply || turn_text.is_empty() || !released.is_empty())),
    );
    out.insert("emitDelta".to_string(), Value::Bool(stream));
    out.insert(
        "deltaText".to_string(),
        Value::String(format!("{released}{text}")),
    );
    let base = if hold_reply { String::new() } else { turn_text };
    out.insert("newText".to_string(), Value::String(format!("{base}{text}")));
    Ok(Value::Object(out))
}

fn leading_thought_items(input: &Value) -> Result<Value, String> {
    let item = input
        .get("item")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| "invalidRequest".to_string())?;
    let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");
    let phase = item.get("phase").and_then(Value::as_str).unwrap_or("");
    let item_text = item.get("text").and_then(Value::as_str).unwrap_or("");
    let thought = input.get("thought").and_then(Value::as_str);
    let answer = input.get("answer").and_then(Value::as_str);
    let split = item_type == "agentMessage"
        && phase == "final_answer"
        && !item_text.is_empty()
        && thought.is_some();
    if !split {
        return Ok(Value::Array(vec![Value::Object(item)]));
    }
    let mut items: Vec<Value> = Vec::new();
    if let Some(thought_text) = thought.filter(|value| !value.is_empty()) {
        let mut thought_item = Map::new();
        match item.get("id") {
            Some(Value::String(id)) => {
                thought_item.insert("id".to_string(), Value::String(format!("{id}:thought")));
            }
            Some(Value::Null) => {
                thought_item.insert("id".to_string(), Value::String("null:thought".to_string()));
            }
            Some(other) => {
                let rendered = match other {
                    Value::Bool(flag) => flag.to_string(),
                    Value::Number(number) => number.to_string(),
                    _ => String::new(),
                };
                thought_item.insert("id".to_string(), Value::String(format!("{rendered}:thought")));
            }
            None => {}
        }
        thought_item.insert("type".to_string(), Value::String("agentMessage".to_string()));
        thought_item.insert("phase".to_string(), Value::String("commentary".to_string()));
        thought_item.insert("text".to_string(), Value::String(thought_text.to_string()));
        items.push(Value::Object(thought_item));
    }
    if let Some(answer_text) = answer.filter(|value| !value.is_empty()) {
        let mut answer_item = item;
        answer_item.insert("text".to_string(), Value::String(answer_text.to_string()));
        items.push(Value::Object(answer_item));
    }
    Ok(Value::Array(items))
}

fn mcp_target_plan(input: &Value) -> Result<Value, String> {
    let server_name = input
        .get("rawInput")
        .and_then(Value::as_object)
        .and_then(|record| record.get("ServerName"))
        .and_then(Value::as_str);
    let tool_name = input
        .get("rawInput")
        .and_then(Value::as_object)
        .and_then(|record| record.get("ToolName"))
        .and_then(Value::as_str);
    let title = text(input, "title").unwrap_or("").trim_matches(super::is_js_whitespace);
    let server_names = field_str_array(input, "serverNames").ok_or_else(|| "invalidRequest".to_string())?;
    let encoded = mcp_target(server_name, tool_name, title, &server_names);
    if encoded.is_empty() {
        return Ok(Value::Null);
    }
    let parts: Vec<&str> = encoded.split('\0').collect();
    if parts.len() != 3 {
        return Err("invalidRequest".to_string());
    }
    let mut out = Map::new();
    out.insert("named".to_string(), Value::Bool(parts[0] == "named"));
    out.insert("server".to_string(), Value::String(parts[1].to_string()));
    out.insert("tool".to_string(), Value::String(parts[2].to_string()));
    let raw_input = input.get("rawInput").cloned().unwrap_or(Value::Null);
    let call_input = if parts[0] == "named" {
        raw_input
            .as_object()
            .and_then(|record| record.get("Arguments"))
            .cloned()
            .unwrap_or(Value::Null)
    } else {
        raw_input
    };
    out.insert("input".to_string(), call_input);
    Ok(Value::Object(out))
}

fn previous_text(previous: &Map<String, Value>) -> String {
    previous
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn previous_content_text(previous: &Map<String, Value>) -> String {
    if let Some(parts) = previous.get("content").and_then(Value::as_array) {
        for part in parts {
            if let Some(record) = part.as_object()
                && record.get("type").and_then(Value::as_str) == Some("text")
            {
                return record.get("text").and_then(Value::as_str).unwrap_or("").to_string();
            }
        }
    }
    String::new()
}

fn history_action(action: &str, flush_first: bool, item: Option<Value>, user_id: Option<Option<String>>, agent_id: Option<Option<String>>, flush_item_id: Option<String>) -> Value {
    let mut out = Map::new();
    out.insert("action".to_string(), Value::String(action.to_string()));
    out.insert("flushFirst".to_string(), Value::Bool(flush_first));
    if let Some(item) = item {
        out.insert("item".to_string(), item);
    }
    if let Some(user_id) = user_id {
        out.insert(
            "setUserItemId".to_string(),
            user_id.map_or(Value::Null, Value::String),
        );
    }
    if let Some(agent_id) = agent_id {
        out.insert(
            "setAgentItemId".to_string(),
            agent_id.map_or(Value::Null, Value::String),
        );
    }
    if let Some(flush_id) = flush_item_id {
        out.insert("flushItemId".to_string(), Value::String(flush_id));
    }
    Value::Object(out)
}

fn history_update_plan(input: &Value) -> Result<Value, String> {
    let update = input.get("update").and_then(Value::as_object).ok_or_else(|| "invalidRequest".to_string())?;
    let session_update = update.get("sessionUpdate").and_then(Value::as_str).unwrap_or("");
    let content = update.get("content").and_then(Value::as_object);
    let content_type = content.and_then(|record| record.get("type")).and_then(Value::as_str);
    let has_text_content = content_type == Some("text");
    let effective_text = input.get("effectiveText").and_then(Value::as_str);
    let turn_id = input.get("currentTurnId").and_then(Value::as_str);
    let queue_limit = input.get("queueLimit").and_then(Value::as_i64).unwrap_or(256);
    let items_size = input.get("itemsSize").and_then(Value::as_i64).unwrap_or(0);
    let stopped = flag(input, "stopped") || flag(input, "error");
    if session_update == "user_message_chunk"
        && has_text_content
        && flag(input, "hasTurnContextBlock")
        && effective_text.is_none_or(|text| text.is_empty())
    {
        return Ok(history_action("ignore", false, None, None, None, None));
    }
    if (session_update == "agent_message_chunk" || session_update == "user_message_chunk")
        && has_text_content
        && effective_text.is_some_and(|text| !text.is_empty())
    {
        let Some(turn_id) = turn_id else {
            return Ok(history_action("ignore", false, None, None, None, None));
        };
        let is_user = session_update == "user_message_chunk";
        let message_id = update
            .get("messageId")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty());
        let previous_id = if is_user {
            input.get("currentUserItemId").and_then(Value::as_str)
        } else {
            input.get("currentAgentItemId").and_then(Value::as_str)
        };
        let id = message_id
            .map(str::to_string)
            .or_else(|| previous_id.map(str::to_string))
            .unwrap_or_else(|| format!("{turn_id}:{session_update}"));
        let previous = input.get("chunkPrevious").and_then(Value::as_object);
        let flush_first = previous.is_none();
        if stopped {
            return Ok(history_action("ignore", flush_first, None, None, None, None));
        }
        if previous.is_none() && items_size >= queue_limit {
            return Ok(history_action("abort", flush_first, None, None, None, None));
        }
        let text = effective_text.unwrap_or("");
        let mut item = previous.cloned().unwrap_or_default();
        item.insert("id".to_string(), Value::String(id.clone()));
        item.insert(
            "type".to_string(),
            Value::String(if is_user { "userMessage" } else { "agentMessage" }.to_string()),
        );
        if !is_user {
            item.insert("phase".to_string(), Value::String("final_answer".to_string()));
        }
        if is_user {
            let prior = previous.map_or_else(String::new, previous_content_text);
            let mut part = Map::new();
            part.insert("type".to_string(), Value::String("text".to_string()));
            part.insert("text".to_string(), Value::String(format!("{prior}{text}")));
            item.insert("content".to_string(), Value::Array(vec![Value::Object(part)]));
        }
        let prior_text = previous.map_or_else(String::new, previous_text);
        item.insert("text".to_string(), Value::String(format!("{prior_text}{text}")));
        let set_user = is_user.then(|| Some(id.clone()));
        let set_agent = (!is_user).then(|| Some(id.clone()));
        return Ok(history_action(
            "set",
            flush_first,
            Some(Value::Object(item)),
            set_user,
            set_agent,
            None,
        ));
    }
    if session_update == "agent_thought_chunk"
        && has_text_content
        && effective_text.is_some_and(|text| !text.is_empty())
    {
        let Some(turn_id) = turn_id else {
            return Ok(history_action("ignore", false, None, None, None, None));
        };
        let previous = input.get("thoughtPrevious").and_then(Value::as_object);
        let text = effective_text.unwrap_or("");
        let mut item = previous.cloned().unwrap_or_default();
        item.insert("id".to_string(), Value::String(format!("{turn_id}:thought")));
        item.insert("type".to_string(), Value::String("agentMessage".to_string()));
        item.insert("phase".to_string(), Value::String("commentary".to_string()));
        let prior_text = previous.map_or_else(String::new, previous_text);
        item.insert("text".to_string(), Value::String(format!("{prior_text}{text}")));
        return Ok(history_action(
            "set",
            false,
            Some(Value::Object(item)),
            None,
            Some(None),
            None,
        ));
    }
    if session_update == "tool_call" || session_update == "tool_call_update" {
        let Some(_) = turn_id else {
            return Ok(history_action("ignore", false, None, None, None, None));
        };
        let Some(tool_call_id) = update.get("toolCallId").and_then(Value::as_str) else {
            return Ok(history_action("ignore", false, None, None, None, None));
        };
        let previous = input.get("toolPrevious").and_then(Value::as_object);
        let flush_first = previous.is_none();
        if stopped {
            return Ok(history_action("ignore", flush_first, None, None, None, None));
        }
        if previous.is_none() && items_size >= queue_limit {
            return Ok(history_action("abort", flush_first, None, None, None, None));
        }
        let mut item = previous.cloned().unwrap_or_default();
        item.insert("id".to_string(), Value::String(tool_call_id.to_string()));
        item.insert("type".to_string(), Value::String("toolCall".to_string()));
        let name = update
            .get("name")
            .and_then(Value::as_str)
            .or_else(|| update.get("title").and_then(Value::as_str))
            .map(str::to_string)
            .or_else(|| {
                previous
                    .and_then(|record| record.get("name"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            });
        if let Some(name) = name {
            item.insert("name".to_string(), Value::String(name));
        }
        let tool_kind = update
            .get("kind")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| {
                previous
                    .and_then(|record| record.get("toolKind"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            });
        if let Some(kind) = tool_kind {
            item.insert("toolKind".to_string(), Value::String(kind));
        }
        let status = update
            .get("status")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| {
                previous
                    .and_then(|record| record.get("status"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            });
        if let Some(status) = &status {
            item.insert("status".to_string(), Value::String(status.clone()));
        }
        if let Some(value) = update.get("rawInput") {
            item.insert("arguments".to_string(), value.clone());
        }
        if let Some(value) = update.get("rawOutput") {
            item.insert("result".to_string(), value.clone());
        }
        let flush_item = match status.as_deref() {
            Some("completed") | Some("failed") => Some(tool_call_id.to_string()),
            _ => None,
        };
        return Ok(history_action(
            "set",
            flush_first,
            Some(Value::Object(item)),
            None,
            Some(None),
            flush_item,
        ));
    }
    Ok(history_action("ignore", false, None, None, None, None))
}

fn complete_turn_calc(input: &Value) -> Result<Value, String> {
    let status = text(input, "status").unwrap_or("");
    let wakes = flag(input, "wakesAfterPromptEnds");
    let completed = status == "completed";
    let stopped = flag(input, "turnStopped");
    let turn_wake = flag(input, "turnWake");
    let commands = text(input, "commands").unwrap_or("");
    let earlier_commands = text(input, "earlierCommands").unwrap_or("");
    let tool_states: Vec<(String, Option<String>)> = input
        .get("toolStates")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let record = item.as_object()?;
                    let id = record.get("id").and_then(Value::as_str)?.to_string();
                    let state = record
                        .get("status")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    Some((id, state))
                })
                .collect()
        })
        .unwrap_or_default();
    let work_runs = wakes
        && completed
        && !stopped
        && tool_states
            .iter()
            .any(|(_, state)| state.as_deref() == Some("in_progress"));
    let command_wake = !commands.is_empty() && !(turn_wake && commands == earlier_commands);
    let earlier_list: Vec<&str> = earlier_commands
        .split('\n')
        .filter(|entry| !entry.is_empty())
        .collect();
    let ended: Vec<String> = input
        .get("messageToolIds")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let still_running: Vec<&str> = earlier_list
        .iter()
        .filter(|id| {
            if ended.iter().any(|ended_id| ended_id == *id) {
                return false;
            }
            let state = tool_states
                .iter()
                .find(|(state_id, _)| state_id == *id)
                .and_then(|(_, state)| state.as_deref());
            match state {
                None => true,
                Some(value) => value == "in_progress",
            }
        })
        .copied()
        .collect();
    let still_running_text = still_running.join("\n");
    let ended_command_wake = if !turn_wake && !earlier_list.is_empty() && still_running_text.is_empty() {
        1
    } else {
        0
    };
    let interrupt_tools =
        (flag(input, "interruptToolsOnStop") || flag(input, "turnAbandoned")) && !completed;
    let mut out = Map::new();
    out.insert("workRuns".to_string(), Value::Bool(work_runs));
    out.insert("commandWake".to_string(), Value::Bool(command_wake));
    out.insert("stillRunning".to_string(), Value::String(still_running_text));
    out.insert("endedCommandWake".to_string(), Value::from(ended_command_wake));
    out.insert("interruptTools".to_string(), Value::Bool(interrupt_tools));
    Ok(Value::Object(out))
}

fn complete_turn_wake(input: &Value) -> Result<Value, String> {
    let status = text(input, "status").unwrap_or("");
    let stopped = flag(input, "turnStopped");
    let now = input.get("now").and_then(Value::as_i64).unwrap_or(0);
    let wakes_after = flag(input, "wakesAfterPromptEnds");
    let steers_by_prompt = flag(input, "steersByPrompt");
    let self_wakes_started = input.get("selfWakesStarted").and_then(Value::as_i64).unwrap_or(0);
    let command_wake = flag(input, "commandWake");
    let commands = text(input, "commands").unwrap_or("");
    let still_running = text(input, "stillRunning").unwrap_or("");
    let ended_command_wake = input.get("endedCommandWake").and_then(Value::as_i64).unwrap_or(0);
    let work_runs = flag(input, "workRuns");
    let self_wakes = if wakes_after && steers_by_prompt && status == "completed" && !stopped {
        self_wakes_started + if command_wake { 1 } else { 0 }
    } else {
        0
    };
    let earlier = input.get("earlier").and_then(Value::as_object);
    let kept = earlier.filter(|record| {
        let until = record.get("until").and_then(Value::as_i64).unwrap_or(0);
        now < until
    });
    let kept_wakes = std::cmp::max(
        0,
        kept.and_then(|record| record.get("left")).and_then(Value::as_i64).unwrap_or(0)
            - ended_command_wake,
    );
    let left = if status == "completed" && !stopped {
        kept_wakes + self_wakes
    } else {
        0
    };
    let mut out = Map::new();
    out.insert("holdForWork".to_string(), Value::Bool(work_runs || self_wakes > 0));
    out.insert("hasWake".to_string(), Value::Bool(left > 0));
    if left > 0 {
        let until = if self_wakes > 0 {
            now + 1_800_000
        } else {
            kept.and_then(|record| record.get("until")).and_then(Value::as_i64).unwrap_or(0)
        };
        let wake_commands = if command_wake {
            commands
        } else if kept.is_some() {
            still_running
        } else {
            ""
        };
        out.insert("left".to_string(), Value::from(left));
        out.insert("until".to_string(), Value::from(until));
        out.insert("commands".to_string(), Value::String(wake_commands.to_string()));
    } else {
        out.insert("left".to_string(), Value::from(0));
        out.insert("until".to_string(), Value::from(0));
        out.insert("commands".to_string(), Value::String(String::new()));
    }
    Ok(Value::Object(out))
}

fn permission_paths_full(input: &Value) -> Result<Value, String> {
    let tool_call = input.get("toolCall").and_then(Value::as_object);
    let cwd = input.get("cwd").and_then(Value::as_str);
    let mut paths: Vec<String> = Vec::new();
    if let Some(locations) = tool_call.and_then(|record| record.get("locations")).and_then(Value::as_array) {
        for location in locations {
            paths.push(location.get("path").and_then(Value::as_str).unwrap_or("").to_string());
        }
    }
    if let Some(content) = tool_call.and_then(|record| record.get("content")).and_then(Value::as_array) {
        for item in content {
            if item.get("type").and_then(Value::as_str) == Some("diff") {
                paths.push(item.get("path").and_then(Value::as_str).unwrap_or("").to_string());
            }
        }
    }
    let mut result: Vec<String> = Vec::new();
    for path in paths {
        let resolved = match cwd {
            Some(cwd) => super::resolve_posix_path(cwd, &path),
            None => path,
        };
        if !result.contains(&resolved) {
            result.push(resolved);
        }
    }
    Ok(Value::Array(result.into_iter().map(Value::String).collect()))
}

fn tool_call_paths_full(input: &Value) -> Result<Value, String> {
    let call = input.get("call").and_then(Value::as_object);
    let earlier = input.get("earlierInput").and_then(Value::as_object);
    let mut paths: Vec<String> = Vec::new();
    if let Some(locations) = call.and_then(|record| record.get("locations")).and_then(Value::as_array) {
        for location in locations {
            if let Some(path) = location.get("path").and_then(Value::as_str) {
                paths.push(path.to_string());
            }
        }
    }
    for source in [call.and_then(|record| record.get("rawInput")).and_then(Value::as_object), earlier] {
        if let Some(record) = source {
            for field in ["TargetFile", "file_path", "path"] {
                if let Some(value) = record.get(field).and_then(Value::as_str) {
                    paths.push(value.to_string());
                }
            }
        }
    }
    Ok(Value::Array(
        super::normalized_tool_call_paths(paths)
            .into_iter()
            .map(Value::String)
            .collect(),
    ))
}

fn normalize_questions(input: &Value) -> Result<Value, String> {
    let questions = input
        .get("questions")
        .and_then(Value::as_array)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let mut out = Vec::with_capacity(questions.len());
    for (index, question) in questions.iter().enumerate() {
        let mut item = question.as_object().cloned().unwrap_or_default();
        let text = item
            .get("question")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        item.insert("id".to_string(), Value::String(format!("question-{index}")));
        item.insert("question".to_string(), Value::String(text));
        out.push(Value::Object(item));
    }
    Ok(Value::Array(out))
}

fn user_input_answers(input: &Value) -> Result<Value, String> {
    let asked = input
        .get("asked")
        .and_then(Value::as_array)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let answers = input
        .get("result")
        .and_then(Value::as_object)
        .and_then(|result| result.get("answers"))
        .and_then(Value::as_object);
    let mut out = Map::new();
    for question in asked {
        let Some(id) = question.get("id").and_then(Value::as_str) else {
            continue;
        };
        let values: Vec<Value> = answers
            .and_then(|record| record.get(id))
            .and_then(|entry| entry.get("answers"))
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(Value::as_str).map(|text| Value::String(text.to_string())).collect())
            .unwrap_or_default();
        out.insert(id.to_string(), Value::Array(values));
    }
    Ok(Value::Object(out))
}

fn mcp_elicitation_server_calls(input: &Value) -> Result<Value, String> {
    let session_id = text(input, "sessionId");
    let server_name = text(input, "serverName");
    let turn_present = flag(input, "turnPresent");
    let mut calls: Vec<Value> = Vec::new();
    if let (Some(session_id), Some(server_name)) = (session_id, server_name)
        && turn_present
    {
        let prefix = format!("{server_name}__");
        if let Some(items) = input.get("toolItems").and_then(Value::as_array) {
            for entry in items {
                let Some(pair) = entry.as_array() else {
                    continue;
                };
                let Some(id) = pair.first().and_then(Value::as_str) else {
                    continue;
                };
                let Some(name) = pair.get(1).and_then(Value::as_str) else {
                    continue;
                };
                if name.starts_with(&prefix) {
                    let key = Value::Array(vec![
                        Value::String(session_id.to_string()),
                        Value::String(id.to_string()),
                    ])
                    .to_string();
                    calls.push(Value::String(key));
                }
            }
        }
    }
    if calls.len() == 1 {
        Ok(Value::Array(calls))
    } else {
        Ok(Value::Array(Vec::new()))
    }
}

fn create_elicitation_questions(input: &Value) -> Result<Value, String> {
    let params = input.get("params").and_then(Value::as_object);
    let fields = input
        .get("fields")
        .and_then(Value::as_array)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let choices: Vec<String> = fields
        .iter()
        .filter(|field| {
            field
                .get("options")
                .and_then(Value::as_array)
                .is_some_and(|options| !options.is_empty())
        })
        .filter_map(|field| field.get("id").and_then(Value::as_str))
        .map(str::to_string)
        .collect();
    let required: Vec<String> = params
        .and_then(|record| record.get("requestedSchema"))
        .and_then(Value::as_object)
        .and_then(|schema| schema.get("required"))
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let mut questions: Vec<Value> = fields
        .iter()
        .filter(|field| {
            let id = field.get("id").and_then(Value::as_str).unwrap_or("");
            if required.iter().any(|entry| entry == id) {
                return true;
            }
            if id.ends_with("_custom") {
                let base = &id[..id.len() - "_custom".len()];
                !choices.iter().any(|choice| choice == base)
            } else {
                true
            }
        })
        .cloned()
        .collect();
    if questions.is_empty() {
        let mut question = Map::new();
        question.insert("id".to_string(), Value::String("response".to_string()));
        question.insert("header".to_string(), Value::String("ACP".to_string()));
        let message = params
            .and_then(|record| record.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("ACP needs confirmation.");
        question.insert("question".to_string(), Value::String(message.to_string()));
        question.insert("isSecret".to_string(), Value::Bool(false));
        question.insert("options".to_string(), Value::Null);
        questions.push(Value::Object(question));
    }
    Ok(Value::Array(questions))
}

fn permission_open_plan(input: &Value) -> Result<Value, String> {
    let params = input.get("params").and_then(Value::as_object).ok_or_else(|| "invalidRequest".to_string())?;
    let raw_tool_call = params.get("toolCall").and_then(Value::as_object).cloned().unwrap_or_default();
    let fallback_kind = text(input, "fallbackKind");
    let tool_kind = raw_tool_call
        .get("kind")
        .and_then(Value::as_str)
        .or(fallback_kind)
        .map(str::to_string);
    let mut tool_call = raw_tool_call.clone();
    let locations = raw_tool_call
        .get("locations")
        .filter(|value| !value.is_null())
        .cloned()
        .or_else(|| input.get("fallbackLocations").filter(|value| !value.is_null()).cloned())
        .unwrap_or(Value::Null);
    tool_call.insert("locations".to_string(), locations);
    let raw_input = raw_tool_call
        .get("rawInput")
        .filter(|value| !value.is_null())
        .cloned()
        .or_else(|| input.get("fallbackArguments").filter(|value| !value.is_null()).cloned())
        .unwrap_or(Value::Null);
    tool_call.insert("rawInput".to_string(), raw_input);
    let kind = match tool_kind.as_deref() {
        Some("execute") => "command",
        Some("edit") | Some("delete") | Some("move") => "file-change",
        _ => "permissions",
    };
    let mut named_tool_call = tool_call.clone();
    let title = raw_tool_call
        .get("title")
        .and_then(Value::as_str)
        .or_else(|| text(input, "fallbackTitle"))
        .map(|value| Value::String(value.to_string()))
        .unwrap_or(Value::Null);
    named_tool_call.insert("title".to_string(), title);
    let dynamic_tools = input
        .get("dynamicTools")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let bridge_servers = field_str_array(input, "bridgeServers").unwrap_or_default();
    let restore_servers = field_str_array(input, "restoreServers").unwrap_or_default();
    let raw = named_tool_call.get("rawInput").and_then(Value::as_object);
    let has_server_name = raw.is_some_and(|record| record.contains_key("ServerName"));
    let has_command_line = raw.is_some_and(|record| record.contains_key("CommandLine"));
    let server_name = raw.and_then(|record| record.get("ServerName")).and_then(Value::as_str).unwrap_or("");
    let tool_name = raw.and_then(|record| record.get("ToolName")).and_then(Value::as_str).unwrap_or("");
    let title_text = named_tool_call.get("title").and_then(Value::as_str).unwrap_or("");
    let input_names_server = flag(input, "mcpCallInputNamesServer");
    let confine = flag(input, "confine");
    let active = flag(input, "threadPresent")
        && flag(input, "turnPresent")
        && !flag(input, "turnStopped")
        && !flag(input, "turnCompleting");
    let calls_bridge = calls_bridge_decision(
        &BridgeToolInput {
            kind,
            input_names_server,
            has_server_name,
            has_command_line,
            server_name: if has_server_name { server_name } else { "" },
            tool_name,
            title: title_text,
        },
        &dynamic_tools,
    );
    let runs_confined = kind == "command" && !(input_names_server && has_server_name);
    let restore_has_unbridged = restore_servers.iter().any(|name| !bridge_servers.contains(name));
    let runs_titled = kind == "permissions"
        && runs_titled_decision(title_text, restore_has_unbridged, &dynamic_tools);
    let calls_no_update = kind == "permissions"
        && dynamic_tools.iter().any(|namespace| {
            let namespace_name = namespace.get("name").and_then(Value::as_str).unwrap_or("");
            tool_namespace_tools(namespace).iter().any(|tool| tool == "routine_no_update")
                && names_bridge_tool(title_text, namespace_name, "routine_no_update")
        });
    let auto_allowed = active
        && (((flag(input, "confine") || flag(input, "bridgeToolsWithoutCard")) && calls_bridge)
            || (confine && runs_confined)
            || (confine && flag(input, "toolNameInTitle") && runs_titled)
            || (kind == "permissions" && flag(input, "quietNoUpdate") && calls_no_update));
    let allowed_option_id = if auto_allowed {
        params
            .get("options")
            .and_then(Value::as_array)
            .and_then(|options| {
                options.iter().find(|option| {
                    option.get("kind").and_then(Value::as_str) == Some("allow_once")
                })
            })
            .and_then(|option| option.get("optionId"))
            .and_then(Value::as_str)
            .map(str::to_string)
    } else {
        None
    };
    let mut out = Map::new();
    out.insert("toolCall".to_string(), Value::Object(tool_call));
    out.insert("namedToolCall".to_string(), Value::Object(named_tool_call));
    out.insert(
        "toolKind".to_string(),
        tool_kind.map_or(Value::Null, Value::String),
    );
    out.insert("kind".to_string(), Value::String(kind.to_string()));
    out.insert(
        "allowedOptionId".to_string(),
        allowed_option_id.map_or(Value::Null, Value::String),
    );
    Ok(Value::Object(out))
}

fn approved_sweep_plan(input: &Value) -> Result<Value, String> {
    let update = input
        .get("update")
        .and_then(Value::as_object)
        .ok_or_else(|| "invalidRequest".to_string())?;
    let id = update.get("toolCallId").and_then(Value::as_str).unwrap_or("");
    let session_update = update.get("sessionUpdate").and_then(Value::as_str).unwrap_or("");
    let status = update.get("status").and_then(Value::as_str);
    let tool_kind = text(input, "toolKind").unwrap_or("");
    let mut edits: Vec<Value> = input
        .get("approvedEdits")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let runs_has = flag(input, "editsRanHas");
    let approved_run = input.get("runEntry").and_then(Value::as_str).map(str::to_string);
    let claim_condition = session_update == "tool_call"
        && tool_kind == "edit"
        && status != Some("pending")
        && !flag(input, "runsHas")
        && !edits.iter().any(|edit| edit.get("id").and_then(Value::as_str) == Some(id));
    let mut splice_index: Option<usize> = None;
    let mut claimed_approved: Option<String> = None;
    if claim_condition {
        let mut paths: Vec<String> = Vec::new();
        if let Some(locations) = update.get("locations").and_then(Value::as_array) {
            for location in locations {
                if let Some(path) = location.get("path").and_then(Value::as_str) {
                    paths.push(path.to_string());
                }
            }
        }
        if let Some(raw_input) = update.get("rawInput").and_then(Value::as_object) {
            for field in ["TargetFile", "file_path", "path"] {
                if let Some(value) = raw_input.get(field).and_then(Value::as_str) {
                    paths.push(value.to_string());
                }
            }
        }
        let paths = super::normalized_tool_call_paths(paths);
        let mut found: Option<usize> = None;
        for (index, edit) in edits.iter().enumerate() {
            let edit_paths: Vec<String> = edit
                .get("paths")
                .and_then(Value::as_array)
                .map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default();
            if edit_paths.iter().any(|path| paths.contains(path)) {
                found = Some(index);
                break;
            }
        }
        if found.is_none() && edits.len() == 1 {
            let only_paths: Vec<String> = edits[0]
                .get("paths")
                .and_then(Value::as_array)
                .map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default();
            if paths.is_empty() || only_paths.is_empty() {
                found = Some(0);
            }
        }
        if let Some(index) = found {
            splice_index = Some(index);
            let removed = edits.remove(index);
            claimed_approved = removed
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_string);
        }
    }
    let run_approved = claimed_approved.clone().or(approved_run);
    let set_run = claim_condition && claimed_approved.is_some();
    let status_completed = status == Some("completed");
    let add_ran = status_completed && run_approved.is_some();
    let filter_edits = status_completed;
    let ran_has_after = runs_has || (status_completed && run_approved.is_some());
    let sweep_test = flag(input, "sweepTest");
    let result = status == Some("failed") && ran_has_after && sweep_test;
    let _ = &mut edits;
    let mut out = Map::new();
    out.insert(
        "spliceIndex".to_string(),
        splice_index.map_or(Value::Null, |index| Value::from(index as i64)),
    );
    let set_run_id = if set_run {
        claimed_approved.filter(|value| !value.is_empty())
    } else {
        None
    };
    out.insert(
        "setRunId".to_string(),
        set_run_id.map_or(Value::Null, Value::String),
    );
    let add_ran_id = if add_ran {
        run_approved.filter(|value| !value.is_empty())
    } else {
        None
    };
    out.insert(
        "addRanId".to_string(),
        add_ran_id.map_or(Value::Null, Value::String),
    );
    out.insert("filterEdits".to_string(), Value::Bool(filter_edits));
    out.insert("result".to_string(), Value::Bool(result));
    Ok(Value::Object(out))
}

fn own_reply_step_value(input: &Value) -> Result<Value, String> {
    let kind = text(input, "kind").unwrap_or("");
    let status = input.get("status").and_then(Value::as_str);
    let value = if kind == "tool_call_update" {
        if status == Some("completed") || status == Some("failed") {
            Value::String("reported".to_string())
        } else {
            Value::Null
        }
    } else if matches!(kind, "agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "plan") {
        Value::String("open".to_string())
    } else {
        Value::Null
    };
    Ok(value)
}

pub(super) fn run(op: &str, request: &Value) -> Result<Value, String> {
    let value = match op {
        "chunkTextStage" => chunk_text_stage(request)?,
        "chunkApplyPlan" => chunk_apply_plan(request)?,
        "leadingThoughtItems" => leading_thought_items(request)?,
        "mcpTargetPlan" => mcp_target_plan(request)?,
        "historyUpdatePlan" => history_update_plan(request)?,
        "completeTurnCalc" => complete_turn_calc(request)?,
        "completeTurnWake" => complete_turn_wake(request)?,
        "permissionPathsFull" => permission_paths_full(request)?,
        "toolCallPathsFull" => tool_call_paths_full(request)?,
        "ownReplyStepValue" => own_reply_step_value(request)?,
        "normalizeQuestions" => normalize_questions(request)?,
        "userInputAnswers" => user_input_answers(request)?,
        "mcpElicitationServerCalls" => mcp_elicitation_server_calls(request)?,
        "createElicitationQuestions" => create_elicitation_questions(request)?,
        "permissionOpenPlan" => permission_open_plan(request)?,
        "approvedSweepPlan" => approved_sweep_plan(request)?,
        _ => return Err("invalidRequest".to_string()),
    };
    super::string_result(value.to_string())
}
