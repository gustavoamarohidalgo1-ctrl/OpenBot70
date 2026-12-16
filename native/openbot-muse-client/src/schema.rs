use serde_json::{Map, Value, json};

pub fn get_string(value: &Value, key: &str) -> Option<String> {
    value
        .as_object()?
        .get(key)?
        .as_str()
        .map(str::to_owned)
}

fn is_nonempty(value: &Value) -> bool {
    matches!(value, Value::String(text) if !text.is_empty())
}

fn is_int(value: &Value) -> bool {
    match value {
        Value::Number(number) => {
            number.is_i64()
                || number.is_u64()
                || number
                    .as_f64()
                    .is_some_and(|number| number.is_finite() && number.fract() == 0.0)
        }
        _ => false,
    }
}

fn int_text(value: &Value) -> Option<String> {
    if let Some(number) = value.as_i64() {
        return Some(number.to_string());
    }
    if let Some(number) = value.as_u64() {
        return Some(number.to_string());
    }
    value
        .as_f64()
        .filter(|number| number.is_finite() && number.fract() == 0.0)
        .map(|number| format!("{}", number as i64))
}

fn optional_text(object: &Map<String, Value>, key: &str) -> bool {
    match object.get(key) {
        None => true,
        Some(Value::String(_)) => true,
        Some(_) => false,
    }
}

fn optional_nullable_text(object: &Map<String, Value>, key: &str) -> bool {
    match object.get(key) {
        None | Some(Value::Null) | Some(Value::String(_)) => true,
        Some(_) => false,
    }
}

fn only_strings(value: &Value) -> bool {
    value
        .as_array()
        .is_some_and(|items| items.iter().all(Value::is_string))
}

pub fn item_valid(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    matches!(object.get("itemId"), Some(item) if is_nonempty(item))
        && matches!(object.get("kind"), Some(item) if is_nonempty(item))
        && matches!(object.get("revision"), Some(item) if is_int(item))
        && matches!(object.get("status"), Some(Value::String(_)))
        && optional_nullable_text(object, "turnId")
        && optional_text(object, "text")
        && match object.get("summary") {
            None => true,
            Some(value) => only_strings(value),
        }
        && optional_text(object, "tool")
        && optional_text(object, "args")
        && optional_text(object, "visibleOutput")
        && optional_text(object, "commandText")
        && match object.get("exitCode") {
            None => true,
            Some(value) => is_int(value),
        }
        && optional_text(object, "failureReason")
        && optional_text(object, "outcome")
}

pub fn item_envelope_valid(params: &Value) -> bool {
    params
        .as_object()
        .and_then(|object| object.get("item"))
        .is_some_and(item_valid)
}

pub struct HistoryView {
    pub mode: String,
    pub items_present: bool,
    pub snapshot_version_one: bool,
}

pub struct SessionView {
    pub session_id: String,
    pub history: Option<HistoryView>,
}

pub fn session_view(value: &Value) -> Option<SessionView> {
    let object = value.as_object()?;
    let session = object.get("session")?.as_object()?;
    let session_id = session.get("sessionId")?;
    if !is_nonempty(session_id) {
        return None;
    }
    let session_id = session_id.as_str()?.to_owned();
    let history = match object.get("history") {
        None => None,
        Some(Value::Object(history)) => Some(history_view(history)?),
        Some(_) => return None,
    };
    Some(SessionView {
        session_id,
        history,
    })
}

fn history_view(object: &Map<String, Value>) -> Option<HistoryView> {
    let mode = object.get("mode")?.as_str()?.to_owned();
    let items_present = match object.get("items")? {
        Value::Null => false,
        Value::Array(items) => {
            if !items.iter().all(item_valid) {
                return None;
            }
            true
        }
        _ => return None,
    };
    let snapshot_version_one = match object.get("snapshot")? {
        Value::Null => false,
        Value::Object(snapshot) => {
            let version = snapshot.get("schemaVersion")?;
            if !is_int(version) {
                return None;
            }
            let state = snapshot.get("state")?.as_object()?;
            let items = state.get("items")?.as_array()?;
            if !items.iter().all(item_valid) {
                return None;
            }
            version.as_i64() == Some(1) || version.as_u64() == Some(1)
        }
        _ => return None,
    };
    Some(HistoryView {
        mode,
        items_present,
        snapshot_version_one,
    })
}

pub fn page_events(value: &Value) -> Option<&Vec<Value>> {
    let object = value.as_object()?;
    let events = object.get("events")?.as_array()?;
    for event in events {
        let entry = event.as_object()?;
        entry.get("method")?.as_str()?;
        entry.get("params")?.as_object()?;
    }
    match object.get("nextCursor")? {
        Value::Null | Value::String(_) => Some(events),
        _ => None,
    }
}

pub struct ModelRow {
    pub model_id: String,
    pub display_label: String,
    pub provider_id: String,
    pub variants: Option<Vec<String>>,
    pub default_reasoning_effort: Option<String>,
}

pub struct ModelList {
    pub provider_id: String,
    pub models: Vec<ModelRow>,
}

pub fn models_view(value: &Value) -> Option<ModelList> {
    let object = value.as_object()?;
    let provider_id = object.get("providerId")?.as_str()?.to_owned();
    let rows = object.get("models")?.as_array()?;
    let mut models = Vec::with_capacity(rows.len());
    for row in rows {
        let entry = row.as_object()?;
        let model_id = entry.get("modelId")?.as_str()?.to_owned();
        let display_label = entry.get("displayLabel")?.as_str()?.to_owned();
        let provider = entry.get("providerId")?.as_str()?.to_owned();
        let variants = match entry.get("variants") {
            None => None,
            Some(Value::String(text)) if text == "unknown" => None,
            Some(Value::Array(items)) => {
                let mut values = Vec::with_capacity(items.len());
                for item in items {
                    values.push(item.as_str()?.to_owned());
                }
                Some(values)
            }
            Some(_) => return None,
        };
        let default_reasoning_effort = match entry.get("defaultReasoningEffort") {
            None => None,
            Some(Value::String(text)) => Some(text.clone()),
            Some(_) => return None,
        };
        models.push(ModelRow {
            model_id,
            display_label,
            provider_id: provider,
            variants,
            default_reasoning_effort,
        });
    }
    Some(ModelList {
        provider_id,
        models,
    })
}

pub struct ApprovalParts {
    pub approval: Value,
    pub key: String,
    pub prefix: String,
}

pub fn approval_parts(params: &Value) -> Option<ApprovalParts> {
    let object = params.as_object()?;
    let approval_id = object.get("approvalId")?.as_str()?;
    let requirement = object.get("currentRequirementId")?.as_object()?;
    let requirement_approval = requirement.get("approvalId")?.as_str()?;
    let source_index = requirement.get("sourceIndex")?;
    if !is_int(source_index) {
        return None;
    }
    let choices = object.get("availableChoices")?.as_array()?;
    let mut normalized_choices = Vec::with_capacity(choices.len());
    for choice in choices {
        let entry = choice.as_object()?;
        let choice_id = entry.get("choiceId")?.as_str()?;
        let decision = entry.get("decision")?.as_str()?;
        let scope = entry.get("scope")?.as_str()?;
        normalized_choices.push(json!({
            "choiceId": choice_id,
            "decision": decision,
            "scope": scope,
        }));
    }
    let subject = object.get("subject")?.as_object()?;
    let subject_kind = subject.get("kind")?.as_str()?;
    let command = match subject.get("command") {
        None => None,
        Some(Value::String(text)) => Some(text.as_str()),
        Some(_) => return None,
    };
    let path = match subject.get("path") {
        None => None,
        Some(Value::String(text)) => Some(text.as_str()),
        Some(_) => return None,
    };
    let mut normalized_subject = Map::new();
    normalized_subject.insert("kind".to_string(), Value::String(subject_kind.to_string()));
    if let Some(command) = command {
        normalized_subject.insert("command".to_string(), Value::String(command.to_string()));
    }
    if let Some(path) = path {
        normalized_subject.insert("path".to_string(), Value::String(path.to_string()));
    }
    let approval = json!({
        "approvalId": approval_id,
        "currentRequirementId": {
            "approvalId": requirement_approval,
            "sourceIndex": source_index,
        },
        "availableChoices": normalized_choices,
        "subject": normalized_subject,
    });
    let prefix = format!("{approval_id}:");
    let key = format!("{prefix}{}", int_text(source_index)?);
    Some(ApprovalParts {
        approval,
        key,
        prefix,
    })
}

pub struct UserInputParts {
    pub input: Value,
    pub key: String,
}

pub fn user_input_parts(params: &Value) -> Option<UserInputParts> {
    let object = params.as_object()?;
    let user_input_id = object.get("userInputId")?.as_str()?;
    let questions = object.get("questions")?.as_array()?;
    let mut normalized_questions = Vec::with_capacity(questions.len());
    for question in questions {
        let entry = question.as_object()?;
        let id = entry.get("id")?.as_str()?;
        let header = entry.get("header")?.as_str()?;
        let text = entry.get("question")?.as_str()?;
        let options = entry.get("options")?.as_array()?;
        let mut normalized_options = Vec::with_capacity(options.len());
        for option in options {
            let item = option.as_object()?;
            let label = item.get("label")?.as_str()?;
            let description = match item.get("description") {
                None => None,
                Some(Value::String(text)) => Some(text.as_str()),
                Some(_) => return None,
            };
            let mut normalized = Map::new();
            normalized.insert("label".to_string(), Value::String(label.to_string()));
            if let Some(description) = description {
                normalized.insert(
                    "description".to_string(),
                    Value::String(description.to_string()),
                );
            }
            normalized_options.push(Value::Object(normalized));
        }
        let selection = entry.get("selection")?.as_object()?;
        let mode = selection.get("mode")?.as_str()?;
        if mode != "single" && mode != "multiple" {
            return None;
        }
        normalized_questions.push(json!({
            "id": id,
            "header": header,
            "question": text,
            "options": normalized_options,
            "selection": { "mode": mode },
        }));
    }
    let input = json!({
        "userInputId": user_input_id,
        "questions": normalized_questions,
    });
    let key = format!("input:{user_input_id}");
    Some(UserInputParts { input, key })
}

pub struct UsageParts {
    pub turn_id: String,
    pub input_tokens: Value,
    pub output_tokens: Value,
    pub cached_read_tokens: Value,
    pub cached_write_tokens: Value,
}

pub fn usage_parts(params: &Value) -> Option<UsageParts> {
    let object = params.as_object()?;
    let turn_id = object.get("turnId")?.as_str()?.to_owned();
    let cumulative = object.get("cumulative")?.as_object()?;
    let prompt = cumulative.get("promptTokens")?;
    let total = cumulative.get("totalTokens")?;
    let output = cumulative.get("outputTokens")?;
    if !prompt.is_number() || !total.is_number() || !output.is_number() {
        return None;
    }
    let cache_read = match cumulative.get("cacheReadTokens") {
        None => Value::from(0),
        Some(value) if value.is_number() => value.clone(),
        Some(_) => return None,
    };
    let cache_write = match cumulative.get("cacheWriteTokens") {
        None => Value::from(0),
        Some(value) if value.is_number() => value.clone(),
        Some(_) => return None,
    };
    Some(UsageParts {
        turn_id,
        input_tokens: prompt.clone(),
        output_tokens: output.clone(),
        cached_read_tokens: cache_read,
        cached_write_tokens: cache_write,
    })
}

pub struct TerminalParts {
    pub turn_id: String,
    pub terminal: String,
    pub status: &'static str,
    pub message: Option<String>,
    pub unexplained: bool,
}

pub fn terminal_status(terminal: &str) -> &'static str {
    if terminal == "completed" {
        "completed"
    } else if terminal == "cancelled" {
        "interrupted"
    } else {
        "failed"
    }
}

pub fn terminal_parts(params: &Value) -> Option<TerminalParts> {
    let object = params.as_object()?;
    let turn_id = object.get("turnId")?.as_str()?.to_owned();
    let terminal = object.get("terminal")?.as_str()?.to_owned();
    let reason = match object.get("reason") {
        None => None,
        Some(Value::String(text)) => Some(text.clone()),
        Some(_) => return None,
    };
    let error = match object.get("error") {
        None => None,
        Some(Value::Object(entry)) => Some(entry.get("message")?.as_str()?.to_owned()),
        Some(_) => return None,
    };
    let message = match (&error, &reason) {
        (Some(message), _) => Some(message.clone()),
        (None, Some(reason)) => Some(reason.clone()),
        _ => None,
    };
    let unexplained = error.is_none() && reason.as_deref().is_none_or(str::is_empty);
    Some(TerminalParts {
        status: terminal_status(&terminal),
        turn_id,
        terminal,
        message,
        unexplained,
    })
}
