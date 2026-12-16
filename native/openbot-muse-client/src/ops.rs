use crate::mc_value_result;
use crate::schema;
use serde_json::{Map, Value, json};
use std::collections::HashMap;

fn required_string(request: &Value, key: &str) -> Result<String, String> {
    request
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| "invalidRequest".to_string())
}

fn required_bool(request: &Value, key: &str) -> Result<bool, String> {
    request
        .get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| "invalidRequest".to_string())
}

fn inherit_request(request: &Value, key: &str) -> Result<Value, String> {
    match request.get(key) {
        Some(value) => Ok(value.clone()),
        None => Ok(Value::Null),
    }
}

fn is_word(character: char) -> bool {
    character.is_ascii_alphanumeric() || character == '_' || character == 'ſ' || character == 'K'
}

fn fold(character: char) -> char {
    match character {
        'A'..='Z' => character.to_ascii_lowercase(),
        'ſ' => 's',
        'K' => 'k',
        _ => character.to_lowercase().next().unwrap_or(character),
    }
}

fn starts_with_ci(chars: &[char], index: usize, pattern: &str) -> bool {
    let mut offset = index;
    for expected in pattern.chars() {
        let Some(actual) = chars.get(offset) else {
            return false;
        };
        if fold(*actual) != expected {
            return false;
        }
        offset += 1;
    }
    true
}

fn word_boundary_before(chars: &[char], index: usize) -> bool {
    index == 0 || !is_word(chars[index - 1])
}

fn word_boundary_after(chars: &[char], index: usize) -> bool {
    index >= chars.len() || !is_word(chars[index])
}

fn word_at(chars: &[char], index: usize, word: &str) -> bool {
    starts_with_ci(chars, index, word) && word_boundary_after(chars, index + word.chars().count())
}

fn find_word(chars: &[char], word: &str, from: usize) -> Option<(usize, usize)> {
    let length = word.chars().count();
    if length == 0 || chars.len() < length {
        return None;
    }
    let mut index = from;
    while index + length <= chars.len() {
        if word_boundary_before(chars, index) && word_at(chars, index, word) {
            return Some((index, index + length));
        }
        index += 1;
    }
    None
}

fn line_terminator(character: char) -> bool {
    matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

fn model_unavailable(message: &str) -> bool {
    let chars: Vec<char> = message.chars().collect();
    let mut from = 0;
    while let Some((start, end)) = find_word(&chars, "model", from) {
        for offset in 0..=80 {
            if offset > 0 {
                let consumed = end + offset - 1;
                if consumed >= chars.len() || line_terminator(chars[consumed]) {
                    break;
                }
            }
            let candidate = end + offset;
            if candidate > chars.len() {
                break;
            }
            let phrase = "does not exist or you lack access";
            let phrase_length = phrase.chars().count();
            if candidate + phrase_length <= chars.len()
                && word_boundary_before(&chars, candidate)
                && starts_with_ci(&chars, candidate, phrase)
                && word_boundary_after(&chars, candidate + phrase_length)
            {
                return true;
            }
        }
        from = start + 1;
    }
    false
}

fn credential_alternative(chars: &[char], index: usize) -> bool {
    for literal in [
        "401",
        "402",
        "403",
        "unauthorized",
        "unauthorised",
        "forbidden",
        "payment required",
        "billing",
    ] {
        let length = literal.chars().count();
        if starts_with_ci(chars, index, literal) && word_boundary_after(chars, index + length) {
            return true;
        }
    }
    for separator in ["", " ", "_", "-"] {
        let api_pattern = format!("api{separator}key");
        let api_length = api_pattern.chars().count();
        if starts_with_ci(chars, index, &api_pattern)
            && word_boundary_after(chars, index + api_length)
        {
            return true;
        }
        let plain_pattern = format!("invalid{separator}key");
        let plain_length = plain_pattern.chars().count();
        if starts_with_ci(chars, index, &plain_pattern)
            && word_boundary_after(chars, index + plain_length)
        {
            return true;
        }
        let full_pattern = format!("invalid{separator}api{separator}key");
        let full_length = full_pattern.chars().count();
        if starts_with_ci(chars, index, &full_pattern)
            && word_boundary_after(chars, index + full_length)
        {
            return true;
        }
    }
    false
}

fn credential_failure(message: &str) -> bool {
    let chars: Vec<char> = message.chars().collect();
    for index in 0..chars.len() {
        if !is_word(chars[index]) || !word_boundary_before(&chars, index) {
            continue;
        }
        if credential_alternative(&chars, index) {
            return true;
        }
    }
    false
}

pub fn op_turn_failure(request: &Value) -> Result<Value, String> {
    let message = required_string(request, "message")?;
    let has_api_key = required_bool(request, "hasApiKey")?;
    let unexplained = required_bool(request, "unexplained")?;
    let kind = if model_unavailable(&message) {
        "modelUnavailable"
    } else if has_api_key && (unexplained || credential_failure(&message)) {
        "savedKeyFailed"
    } else {
        "plain"
    };
    mc_value_result(Value::String(kind.to_string()))
}

fn utf16_units(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn held_units(text: &[u16], secrets: &[String]) -> usize {
    let mut held = 0;
    for secret in secrets {
        let secret_units = utf16_units(secret);
        let mut length = secret_units.len().saturating_sub(1).min(text.len());
        while length > held {
            let suffix = &text[text.len() - length..];
            if secret_units.len() >= length && secret_units[..length] == *suffix {
                held = length;
                break;
            }
            length -= 1;
        }
    }
    held
}

fn secrets_from(request: &Value) -> Vec<String> {
    request
        .get("secrets")
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

pub fn op_stream_delta_held(request: &Value) -> Result<Value, String> {
    let text = utf16_units(
        request
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    );
    let held = held_units(&text, &secrets_from(request));
    let mut out = Map::new();
    out.insert("held".to_string(), Value::from(held));
    mc_value_result(Value::Object(out))
}

fn units_to_string(units: &[u16]) -> String {
    String::from_utf16(units).unwrap_or_else(|_| String::from_utf16_lossy(units))
}

pub fn op_stream_delta_step(request: &Value) -> Result<Value, String> {
    let text_value = request
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let units = utf16_units(text_value);
    let held = held_units(&units, &secrets_from(request));
    let split = units.len().saturating_sub(held);
    let emit = units_to_string(&units[..split]);
    let pending = if held > 0 {
        Value::String(units_to_string(&units[split..]))
    } else {
        Value::Null
    };
    let mut out = Map::new();
    out.insert("emit".to_string(), Value::String(emit));
    out.insert("pending".to_string(), pending);
    mc_value_result(Value::Object(out))
}

fn json_escape_inner(text: &str) -> String {
    let mut out = String::new();
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            character if (character as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", character as u32));
            }
            character => out.push(character),
        }
    }
    out
}

pub fn op_redaction_values(request: &Value) -> Result<Value, String> {
    let secrets = request
        .get("secrets")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut values = Vec::new();
    for secret in secrets {
        let Some(secret) = secret.as_str() else {
            continue;
        };
        let escaped = json_escape_inner(secret);
        for candidate in [secret.to_string(), escaped] {
            if candidate.encode_utf16().count() >= 4 {
                values.push(Value::String(candidate));
            }
        }
    }
    mc_value_result(Value::Array(values))
}

pub fn op_launch_plan(request: &Value) -> Result<Value, String> {
    let profile_generation = required_bool(request, "profileGeneration")?;
    let api_key = request.get("apiKey").and_then(Value::as_str);
    let mut environment = Map::new();
    for source in ["base", "pathEnv", "extraEnv"] {
        if let Some(object) = request.get(source).and_then(Value::as_object) {
            for (key, value) in object {
                if let Some(text) = value.as_str() {
                    environment.insert(key.clone(), Value::String(text.to_string()));
                }
            }
        }
    }
    environment.insert(
        "MUSE_NO_AUTO_UPDATE".to_string(),
        Value::String("1".to_string()),
    );
    let meta_keys: Vec<String> = environment
        .keys()
        .filter(|key| key.to_uppercase() == "META_API_KEY")
        .cloned()
        .collect();
    for key in meta_keys {
        environment.remove(&key);
    }
    if let Some(api_key) = api_key {
        if !api_key.is_empty() {
            environment.insert(
                "META_API_KEY".to_string(),
                Value::String(api_key.to_string()),
            );
        }
    }
    let args = if profile_generation {
        vec![
            "serve",
            "--disable-shell",
            "--disable-write",
            "-c",
            "hooks={}",
            "-c",
            "managed_hooks_path=null",
        ]
    } else {
        vec!["serve", "--trust-workspace", "--disable-sandbox"]
    };
    let mut out = Map::new();
    out.insert("args".to_string(), json!(args));
    out.insert("environment".to_string(), Value::Object(environment));
    mc_value_result(Value::Object(out))
}

pub fn op_session_open_plan(request: &Value) -> Result<Value, String> {
    let resume = required_bool(request, "resume")?;
    let id = required_string(request, "id")?;
    let cwd = required_string(request, "cwd")?;
    let model = request.get("model").and_then(Value::as_str);
    let mcp_servers = inherit_request(request, "mcpServers")?;
    let has_servers = mcp_servers
        .as_object()
        .is_some_and(|object| !object.is_empty());
    let granted = request
        .get("granted")
        .and_then(Value::as_array)
        .is_some_and(|items| {
            items
                .iter()
                .any(|value| value.as_str() == Some("sessionMcp"))
        });
    let mut out = Map::new();
    if has_servers && !granted {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museMcpRequired".to_string()),
        );
        return mc_value_result(Value::Object(out));
    }
    let mut params = Map::new();
    params.insert("sessionId".to_string(), Value::String(id));
    let mut config = Map::new();
    config.insert("mcpServers".to_string(), mcp_servers);
    params.insert("config".to_string(), Value::Object(config));
    if resume {
        params.insert("excludeItems".to_string(), Value::Bool(true));
    } else {
        params.insert("workspaceRoot".to_string(), Value::String(cwd));
        params.insert("providerId".to_string(), Value::String("meta".to_string()));
        params.insert(
            "approvalMode".to_string(),
            Value::String("promptUnmatched".to_string()),
        );
        if let Some(model) = model {
            if !model.is_empty() && model != "default" {
                params.insert("modelId".to_string(), Value::String(model.to_string()));
            }
        }
    }
    out.insert("error".to_string(), Value::Null);
    out.insert(
        "method".to_string(),
        Value::String(if resume {
            "session/resume".to_string()
        } else {
            "session/start".to_string()
        }),
    );
    out.insert("params".to_string(), Value::Object(params));
    mc_value_result(Value::Object(out))
}

pub fn op_session_open_check(request: &Value) -> Result<Value, String> {
    let value = inherit_request(request, "value")?;
    let id = required_string(request, "id")?;
    let Some(view) = schema::session_view(&value) else {
        return mc_value_result(Value::String(
            "error.provider.museInvalidProtocol".to_string(),
        ));
    };
    if view.session_id != id {
        return mc_value_result(Value::String(
            "error.provider.museSessionMismatch".to_string(),
        ));
    }
    mc_value_result(Value::Null)
}

pub fn op_model_list(request: &Value) -> Result<Value, String> {
    let value = inherit_request(request, "value")?;
    let mut out = Map::new();
    let Some(catalog) = schema::models_view(&value) else {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museInvalidProtocol".to_string()),
        );
        out.insert("data".to_string(), Value::Array(Vec::new()));
        return mc_value_result(Value::Object(out));
    };
    if catalog.provider_id != "meta" {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museUnexpectedProvider".to_string()),
        );
        out.insert("data".to_string(), Value::Array(Vec::new()));
        return mc_value_result(Value::Object(out));
    }
    let default_variants = ["low", "medium", "high", "xhigh", "max"];
    let mut data = Vec::new();
    for row in catalog.models {
        if row.provider_id != "meta" {
            continue;
        }
        let variants = row.variants.unwrap_or_else(|| {
            default_variants
                .iter()
                .map(|value| (*value).to_string())
                .collect()
        });
        let supported: Vec<Value> = variants
            .into_iter()
            .map(|effort| json!({ "reasoningEffort": effort }))
            .collect();
        data.push(json!({
            "model": row.model_id,
            "displayName": row.display_label,
            "defaultReasoningEffort": row.default_reasoning_effort.unwrap_or_else(|| "high".to_string()),
            "supportedReasoningEfforts": supported,
        }));
    }
    out.insert("error".to_string(), Value::Null);
    out.insert("data".to_string(), Value::Array(data));
    mc_value_result(Value::Object(out))
}

pub fn op_thread_params(request: &Value) -> Result<Value, String> {
    let params = inherit_request(request, "params")?;
    let instructions = schema::get_string(&params, "developerInstructions");
    let model = schema::get_string(&params, "model");
    let roots = params
        .as_object()
        .and_then(|object| object.get("runtimeWorkspaceRoots"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let mut out = Map::new();
    out.insert(
        "instructions".to_string(),
        instructions.map_or(Value::Null, Value::String),
    );
    out.insert(
        "model".to_string(),
        model.map_or(Value::Null, Value::String),
    );
    out.insert("roots".to_string(), json!(roots));
    mc_value_result(Value::Object(out))
}

pub fn op_set_model_params(request: &Value) -> Result<Value, String> {
    let session_id = required_string(request, "sessionId")?;
    let model = request.get("model").and_then(Value::as_str);
    let Some(model) = model.filter(|model| !model.is_empty() && *model != "default") else {
        return mc_value_result(Value::Null);
    };
    let mut out = Map::new();
    out.insert("sessionId".to_string(), Value::String(session_id));
    let mut model_object = Map::new();
    model_object.insert("modelId".to_string(), Value::String(model.to_string()));
    model_object.insert("providerId".to_string(), Value::String("meta".to_string()));
    out.insert("model".to_string(), Value::Object(model_object));
    mc_value_result(Value::Object(out))
}

pub fn op_start_turn_params(request: &Value) -> Result<Value, String> {
    let params_input = inherit_request(request, "params")?;
    let session_id = required_string(request, "sessionId")?;
    let compact = required_bool(request, "compact")?;
    let workspace_roots = request
        .get("workspaceRoots")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut params = Map::new();
    params.insert("sessionId".to_string(), Value::String(session_id));
    if !compact {
        params.insert("workspaceRoots".to_string(), Value::Array(workspace_roots));
        params.insert("ifBusy".to_string(), Value::String("queue".to_string()));
        if let Some(effort) = schema::get_string(&params_input, "effort") {
            if !effort.is_empty() {
                params.insert("reasoningEffort".to_string(), Value::String(effort));
            }
        }
    }
    let mut out = Map::new();
    out.insert(
        "method".to_string(),
        Value::String(if compact {
            "session/compact".to_string()
        } else {
            "turn/start".to_string()
        }),
    );
    out.insert("params".to_string(), Value::Object(params));
    mc_value_result(Value::Object(out))
}

pub fn op_turn_ack_error(request: &Value) -> Result<Value, String> {
    let compact = required_bool(request, "compact")?;
    let id = required_string(request, "id")?;
    let result = inherit_request(request, "result")?;
    let error = if compact {
        if schema::get_string(&result, "status").as_deref() != Some("accepted") {
            Some("error.provider.museCompactRejected")
        } else {
            None
        }
    } else if schema::get_string(&result, "turnId").as_deref() != Some(id.as_str()) {
        Some("error.provider.museTurnMismatch")
    } else {
        None
    };
    mc_value_result(error.map_or(Value::Null, |value| Value::String(value.to_string())))
}

pub fn op_approval_choice(request: &Value) -> Result<Value, String> {
    let response = inherit_request(request, "response")?;
    let choices = request
        .get("choices")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let decision = schema::get_string(&response, "decision");
    let accept = decision.as_deref() == Some("accept") || decision.as_deref() == Some("approved");
    let field = |choice: &Value, key: &str| -> Option<String> {
        choice
            .as_object()?
            .get(key)?
            .as_str()
            .map(str::to_owned)
    };
    let find = |predicate: &dyn Fn(&Value) -> bool| -> Option<String> {
        choices.iter().find(|choice| predicate(choice)).and_then(|choice| {
            field(choice, "choiceId")
        })
    };
    let choice = if accept {
        find(&|choice| {
            field(choice, "decision").as_deref() == Some("approved")
                && field(choice, "scope").as_deref() == Some("once")
        })
    } else {
        find(&|choice| field(choice, "decision").as_deref() == Some("denied"))
            .or_else(|| find(&|choice| field(choice, "decision").as_deref() == Some("abort")))
    };
    mc_value_result(choice.map_or(Value::Null, Value::String))
}

pub fn op_user_input_answers(request: &Value) -> Result<Value, String> {
    let questions = request
        .get("questions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let result = inherit_request(request, "result")?;
    let raw = result
        .as_object()
        .and_then(|object| object.get("answers"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut answers = Vec::with_capacity(questions.len());
    for question in questions {
        let entry = question
            .as_object()
            .ok_or_else(|| "invalidRequest".to_string())?;
        let question_id = entry
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| "invalidRequest".to_string())?;
        let mode = entry
            .get("selection")
            .and_then(Value::as_object)
            .and_then(|selection| selection.get("mode"))
            .and_then(Value::as_str)
            .ok_or_else(|| "invalidRequest".to_string())?;
        let labels: Vec<&str> = entry
            .get("options")
            .and_then(Value::as_array)
            .map(|options| {
                options
                    .iter()
                    .filter_map(|option| option.as_object())
                    .filter_map(|option| option.get("label"))
                    .filter_map(Value::as_str)
                    .collect()
            })
            .unwrap_or_default();
        let values: Vec<String> = raw
            .get(question_id)
            .and_then(Value::as_object)
            .and_then(|object| object.get("answers"))
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        let selected: Vec<String> = values
            .iter()
            .filter(|value| labels.iter().any(|label| *label == value.as_str()))
            .cloned()
            .collect();
        let free_text = values
            .iter()
            .filter(|value| !selected.iter().any(|chosen| chosen == *value))
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        let mut answer = Map::new();
        answer.insert(
            "questionId".to_string(),
            Value::String(question_id.to_string()),
        );
        if !selected.is_empty() {
            if mode == "single" {
                answer.insert(
                    "selectedLabel".to_string(),
                    Value::String(selected[0].clone()),
                );
            } else {
                answer.insert("selectedLabels".to_string(), json!(selected));
            }
        }
        if !free_text.is_empty() {
            if !selected.is_empty() {
                answer.insert("note".to_string(), Value::String(free_text));
            } else {
                answer.insert("freeText".to_string(), Value::String(free_text));
            }
        }
        answers.push(Value::Object(answer));
    }
    mc_value_result(Value::Array(answers))
}

pub fn op_history_read_plan(request: &Value) -> Result<Value, String> {
    let value = inherit_request(request, "value")?;
    let id = required_string(request, "id")?;
    let with_terminals = required_bool(request, "withTerminals")?;
    let mut out = Map::new();
    let Some(view) = schema::session_view(&value) else {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museInvalidProtocol".to_string()),
        );
        out.insert("source".to_string(), Value::String("paginate".to_string()));
        return mc_value_result(Value::Object(out));
    };
    if view.session_id != id {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museHistoryOwner".to_string()),
        );
        out.insert("source".to_string(), Value::String("paginate".to_string()));
        return mc_value_result(Value::Object(out));
    }
    let Some(history) = view.history else {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museHistoryMissing".to_string()),
        );
        out.insert("source".to_string(), Value::String("paginate".to_string()));
        return mc_value_result(Value::Object(out));
    };
    let source = if !with_terminals && history.items_present {
        "items"
    } else if !with_terminals && history.snapshot_version_one && history.mode == "snapshot" {
        "snapshot"
    } else {
        "paginate"
    };
    out.insert("error".to_string(), Value::Null);
    out.insert("source".to_string(), Value::String(source.to_string()));
    mc_value_result(Value::Object(out))
}

fn revision_of(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .filter(|number| number.is_finite() && number.fract() == 0.0)
}

pub fn op_history_page_plan(request: &Value) -> Result<Value, String> {
    let page = inherit_request(request, "page")?;
    let id = required_string(request, "id")?;
    let with_terminals = required_bool(request, "withTerminals")?;
    let mut writes = Vec::new();
    let mut terminals = Vec::new();
    let mut out = Map::new();
    let Some(events) = schema::page_events(&page) else {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museInvalidProtocol".to_string()),
        );
        out.insert("writes".to_string(), Value::Array(writes));
        out.insert("terminals".to_string(), Value::Array(terminals));
        return mc_value_result(Value::Object(out));
    };
    let mut revisions: HashMap<String, f64> = HashMap::new();
    if let Some(entries) = request.get("revisions").and_then(Value::as_array) {
        for entry in entries {
            let Some(object) = entry.as_object() else {
                continue;
            };
            let Some(item_id) = object.get("itemId").and_then(Value::as_str) else {
                continue;
            };
            let Some(revision) = object.get("revision").and_then(revision_of) else {
                continue;
            };
            revisions.insert(item_id.to_string(), revision);
        }
    }
    for (index, event) in events.iter().enumerate() {
        let entry = event.as_object().expect("validated page event");
        let method = entry.get("method").and_then(Value::as_str).unwrap_or_default();
        let params = entry.get("params").expect("validated page params");
        if schema::get_string(params, "sessionId").as_deref() != Some(id.as_str()) {
            out.insert(
                "error".to_string(),
                Value::String("error.provider.museHistoryMismatch".to_string()),
            );
            out.insert("writes".to_string(), Value::Array(writes));
            out.insert("terminals".to_string(), Value::Array(terminals));
            return mc_value_result(Value::Object(out));
        }
        if with_terminals && method == "turn/completed" {
            let Some(terminal) = schema::terminal_parts(params) else {
                out.insert(
                    "error".to_string(),
                    Value::String("error.provider.museInvalidProtocol".to_string()),
                );
                out.insert("writes".to_string(), Value::Array(writes));
                out.insert("terminals".to_string(), Value::Array(terminals));
                return mc_value_result(Value::Object(out));
            };
            terminals.push(json!({
                "turnId": terminal.turn_id,
                "status": terminal.status,
            }));
        }
        if matches!(method, "item/started" | "item/updated" | "item/completed") {
            if !schema::item_envelope_valid(params) {
                out.insert(
                    "error".to_string(),
                    Value::String("error.provider.museInvalidProtocol".to_string()),
                );
                out.insert("writes".to_string(), Value::Array(writes));
                out.insert("terminals".to_string(), Value::Array(terminals));
                return mc_value_result(Value::Object(out));
            }
            let item = params.get("item").and_then(Value::as_object).expect("validated item");
            let item_id = item.get("itemId").and_then(Value::as_str).unwrap_or_default();
            let revision_value = item.get("revision").cloned().unwrap_or(Value::Null);
            let revision = revision_of(&revision_value).unwrap_or(0.0);
            if revisions.get(item_id).is_none_or(|previous| revision > *previous) {
                revisions.insert(item_id.to_string(), revision);
                writes.push(json!({
                    "index": index,
                    "itemId": item_id,
                    "revision": revision_value,
                }));
            }
        }
    }
    out.insert("error".to_string(), Value::Null);
    out.insert("writes".to_string(), Value::Array(writes));
    out.insert("terminals".to_string(), Value::Array(terminals));
    mc_value_result(Value::Object(out))
}

pub fn op_gap_page_plan(request: &Value) -> Result<Value, String> {
    let page = inherit_request(request, "page")?;
    let id = required_string(request, "id")?;
    let next = required_string(request, "next")?;
    let mut actions = Vec::new();
    let mut stop = false;
    let mut out = Map::new();
    let Some(events) = schema::page_events(&page) else {
        out.insert(
            "error".to_string(),
            Value::String("error.provider.museInvalidProtocol".to_string()),
        );
        out.insert("stop".to_string(), Value::Bool(false));
        out.insert("actions".to_string(), Value::Array(actions));
        return mc_value_result(Value::Object(out));
    };
    for (index, event) in events.iter().enumerate() {
        let entry = event.as_object().expect("validated page event");
        let params = entry.get("params").expect("validated page params");
        let cursor = schema::get_string(params, "viewCursor");
        if cursor.as_deref() == Some(next.as_str()) {
            stop = true;
            break;
        }
        if schema::get_string(params, "sessionId").as_deref() != Some(id.as_str()) {
            out.insert(
                "error".to_string(),
                Value::String("error.provider.museHistoryMismatch".to_string()),
            );
            out.insert("stop".to_string(), Value::Bool(false));
            out.insert("actions".to_string(), Value::Array(actions));
            return mc_value_result(Value::Object(out));
        }
        actions.push(json!({
            "index": index,
            "cursor": cursor.map_or(Value::Null, Value::String),
        }));
    }
    out.insert("error".to_string(), Value::Null);
    out.insert("stop".to_string(), Value::Bool(stop));
    out.insert("actions".to_string(), Value::Array(actions));
    mc_value_result(Value::Object(out))
}

fn error_plan() -> Value {
    json!({
        "kind": "error",
        "error": "error.provider.museInvalidProtocol",
    })
}

fn ignore_plan() -> Value {
    json!({ "kind": "ignore" })
}

fn null_or_string(value: Option<String>) -> Value {
    value.map_or(Value::Null, Value::String)
}

pub fn op_notification_plan(request: &Value) -> Result<Value, String> {
    let method = request.get("method").and_then(Value::as_str).unwrap_or_default();
    let params = inherit_request(request, "params")?;
    let plan = match method {
        "view/gap" => json!({ "kind": "gap" }),
        "approval/requested" | "approval/updated" => match schema::approval_parts(&params) {
            Some(parts) => json!({
                "kind": "approval",
                "approval": parts.approval,
                "key": parts.key,
                "prefix": parts.prefix,
            }),
            None => error_plan(),
        },
        "approval/resolved" => {
            let approval_id = schema::get_string(&params, "approvalId")
                .unwrap_or_else(|| "null".to_string());
            json!({
                "kind": "approvalResolved",
                "prefix": format!("{approval_id}:"),
            })
        }
        "userInput/requested" => match schema::user_input_parts(&params) {
            Some(parts) => json!({
                "kind": "userInput",
                "input": parts.input,
                "key": parts.key,
            }),
            None => error_plan(),
        },
        "userInput/settled" => {
            let user_input_id = schema::get_string(&params, "userInputId")
                .unwrap_or_else(|| "null".to_string());
            json!({
                "kind": "userInputSettled",
                "key": format!("input:{user_input_id}"),
            })
        }
        "item/started" | "item/updated" | "item/completed" => {
            if !schema::item_envelope_valid(&params) {
                error_plan()
            } else {
                let item = params
                    .get("item")
                    .and_then(Value::as_object)
                    .expect("validated item");
                let kind = item.get("kind").and_then(Value::as_str).unwrap_or_default();
                let status = item.get("status").and_then(Value::as_str).unwrap_or_default();
                let outcome = item
                    .get("outcome")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                json!({
                    "kind": "item",
                    "compaction": kind == "compaction",
                    "status": status,
                    "outcome": null_or_string(outcome),
                })
            }
        }
        "item/delta" => match (
            schema::get_string(&params, "itemId"),
            schema::get_string(&params, "delta"),
        ) {
            (Some(item_id), Some(delta)) if !item_id.is_empty() => {
                let field = schema::get_string(&params, "field")
                    .unwrap_or_else(|| "text".to_string());
                let output_field = if field == "visibleOutput" {
                    "output".to_string()
                } else {
                    field.clone()
                };
                json!({
                    "kind": "delta",
                    "itemId": item_id,
                    "delta": delta,
                    "field": field,
                    "outputField": output_field,
                })
            }
            _ => ignore_plan(),
        },
        "session/tokenUsage" => match schema::usage_parts(&params) {
            Some(usage) => json!({
                "kind": "usage",
                "turnId": usage.turn_id,
                "usage": {
                    "inputTokens": usage.input_tokens,
                    "outputTokens": usage.output_tokens,
                    "cachedReadTokens": usage.cached_read_tokens,
                    "cachedWriteTokens": usage.cached_write_tokens,
                },
            }),
            None => error_plan(),
        },
        "turn/completed" => match schema::terminal_parts(&params) {
            Some(terminal) => json!({
                "kind": "turnCompleted",
                "turnId": terminal.turn_id,
                "terminal": terminal.terminal,
                "status": terminal.status,
                "message": null_or_string(terminal.message),
                "unexplained": terminal.unexplained,
            }),
            None => error_plan(),
        },
        _ => ignore_plan(),
    };
    mc_value_result(plan)
}

fn windows_namespaced_path(path: &str) -> String {
    if path.is_empty() || path.starts_with("\\\\?\\") {
        return path.to_string();
    }
    let bytes = path.as_bytes();
    let absolute = path.starts_with('\\') || (bytes.len() >= 2 && bytes[1] == b':');
    if !absolute {
        return path.to_string();
    }
    if path.starts_with("\\\\") {
        return format!("\\\\?\\UNC\\{}", &path[2..]);
    }
    format!("\\\\?\\{path}")
}

pub fn op_workspace_roots(request: &Value) -> Result<Value, String> {
    let platform = request
        .get("platform")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let windows = platform == "win32";
    let mut roots: Vec<String> = Vec::new();
    if let Some(paths) = request.get("paths").and_then(Value::as_array) {
        for path in paths {
            let Some(path) = path.as_str() else {
                continue;
            };
            let resolved = std::fs::canonicalize(path)
                .ok()
                .and_then(|resolved| resolved.to_str().map(str::to_owned))
                .unwrap_or_else(|| path.to_string());
            let namespaced = if windows {
                windows_namespaced_path(&resolved)
            } else {
                resolved
            };
            if !roots.contains(&namespaced) {
                roots.push(namespaced);
            }
        }
    }
    mc_value_result(json!(roots))
}

pub fn op_publish_decision(request: &Value) -> Result<Value, String> {
    let turn_id = required_string(request, "turnId")?;
    let compact = required_bool(request, "compact")?;
    let item_id = required_string(request, "itemId")?;
    let item_turn_id = request.get("itemTurnId").and_then(Value::as_str);
    let old_revision = request
        .get("oldRevision")
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite());
    let item_revision = request
        .get("itemRevision")
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
        .unwrap_or(0.0);
    let status = required_string(request, "status")?;
    let publish = !(item_turn_id.is_some_and(|id| !id.is_empty() && id != turn_id) && !compact)
        && !old_revision.is_some_and(|revision| revision >= item_revision);
    let event_method = if status == "inProgress" {
        "item/started"
    } else {
        "item/completed"
    };
    let clear_prefix = if status == "inProgress" {
        Value::Null
    } else {
        Value::String(format!("{item_id}:"))
    };
    let mut out = Map::new();
    out.insert("publish".to_string(), Value::Bool(publish));
    out.insert("eventMethod".to_string(), Value::String(event_method.to_string()));
    out.insert("clearPrefix".to_string(), clear_prefix);
    mc_value_result(Value::Object(out))
}

pub fn op_initialize_error(request: &Value) -> Result<Value, String> {
    let stopping = required_bool(request, "stopping")?;
    let schema_version = request.get("schemaVersion");
    let durability = request.get("sessionDurability").and_then(Value::as_str);
    let error = if stopping {
        Some("error.provider.museStartStopped")
    } else if !schema_version.is_some_and(|value| {
        value.as_i64() == Some(1)
            || value.as_u64() == Some(1)
            || value.as_f64() == Some(1.0)
    }) {
        Some("error.provider.museProtocolVersion")
    } else if durability == Some("ephemeral") {
        Some("error.provider.museHistoryRequired")
    } else {
        None
    };
    mc_value_result(error.map_or(Value::Null, |value| Value::String(value.to_string())))
}
