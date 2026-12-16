use serde_json::{Map, Value};
use std::collections::HashSet;
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

fn invalid() -> String {
    "invalidRequest".to_string()
}

fn required_text(parent: &Value, name: &str) -> Result<String, String> {
    match parent.get(name) {
        Some(Value::String(text)) => Ok(text.clone()),
        _ => Err(invalid()),
    }
}

fn nullable_text(parent: &Value, name: &str) -> Result<Option<String>, String> {
    match parent.get(name) {
        Some(Value::String(text)) => Ok(Some(text.clone())),
        Some(Value::Null) | None => Ok(None),
        Some(_) => Err(invalid()),
    }
}

fn required_bool(parent: &Value, name: &str) -> Result<bool, String> {
    match parent.get(name) {
        Some(Value::Bool(value)) => Ok(*value),
        _ => Err(invalid()),
    }
}

fn string_array(parent: &Value, name: &str) -> Result<Vec<String>, String> {
    let raw = match parent.get(name) {
        Some(Value::Array(items)) => items,
        _ => return Err(invalid()),
    };
    let mut out = Vec::with_capacity(raw.len());
    for item in raw {
        match item {
            Value::String(text) => out.push(text.clone()),
            _ => return Err(invalid()),
        }
    }
    Ok(out)
}

fn am_trim(text: &str) -> &str {
    text.trim_matches(|ch: char| ch == '\u{feff}' || (ch != '\u{0085}' && ch.is_whitespace()))
}

fn am_normalize_effort(value: &str, valid: &[String]) -> Option<String> {
    let normalized = value.to_lowercase().replace('-', "_");
    if valid.iter().any(|known| known == &normalized) {
        return Some(normalized);
    }
    match normalized.as_str() {
        "off" => Some("none".to_string()),
        "thinking" | "on" => Some("high".to_string()),
        "extra_high" | "very_high" => Some("xhigh".to_string()),
        _ => None,
    }
}

fn am_wire_entries(values: &[String], valid: &[String]) -> Vec<(String, String)> {
    let mut result: Vec<(String, String)> = Vec::new();
    for value in values {
        let Some(normalized) = am_normalize_effort(value, valid) else {
            continue;
        };
        match result.iter_mut().find(|(key, _)| key == &normalized) {
            Some(entry) => {
                if entry.1 != normalized && value.to_lowercase() == normalized {
                    entry.1 = value.clone();
                }
            }
            None => result.push((normalized, value.clone())),
        }
    }
    result
}

fn available_models_op(record: &Map<String, Value>) -> Result<Value, String> {
    let models = available_models(record.get("response").unwrap_or(&Value::Null), &ac_str_list(record, "validEfforts"));
    ac_string_result(Value::Array(models).to_string())
}

fn available_models(response: &Value, valid: &[String]) -> Vec<Value> {
    let Some(available) = response
        .get("models")
        .and_then(|models| models.get("availableModels"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let mut seen = HashSet::with_capacity(available.len());
    let mut out_models: Vec<Value> = Vec::new();
    for entry in available {
        let Some(item) = entry.as_object() else {
            continue;
        };
        let Some(model_id) = item.get("modelId").and_then(Value::as_str) else {
            continue;
        };
        let id = am_trim(model_id);
        if id.is_empty() || !seen.insert(id) {
            continue;
        }
        let metadata = item.get("_meta").and_then(Value::as_object);
        let effort_values: Option<Vec<String>> = metadata.and_then(|meta| meta.get("reasoningEfforts")).and_then(Value::as_array).map(|efforts| {
            efforts
                .iter()
                .filter_map(Value::as_object)
                .filter_map(|effort| effort.get("value").and_then(Value::as_str).map(|text| text.to_string()))
                .collect()
        });
        let wire = effort_values.as_ref().map(|values| am_wire_entries(values, valid));
        let supported: Option<Vec<String>> = wire.as_ref().map(|entries| entries.iter().map(|(key, _)| key.clone()).collect());
        let supports = metadata.and_then(|meta| meta.get("supportsReasoningEffort")).and_then(Value::as_bool);
        let uses = if supports == Some(false) {
            Some(false)
        } else if supports == Some(true) || supported.as_ref().is_some_and(|list| !list.is_empty()) {
            Some(true)
        } else {
            None
        };
        let name = item
            .get("name")
            .and_then(Value::as_str)
            .map(am_trim)
            .filter(|text| !text.is_empty())
            .map(|text| text.to_string())
            .unwrap_or_else(|| id.to_owned());
        let description = item
            .get("description")
            .and_then(Value::as_str)
            .map(am_trim)
            .filter(|text| !text.is_empty())
            .map(|text| text.to_string());
        let default_effort = metadata
            .and_then(|meta| meta.get("reasoningEffort"))
            .and_then(Value::as_str)
            .and_then(|text| am_normalize_effort(text, valid));
        let supported_out: Option<Vec<String>> = if supports == Some(false) {
            Some(vec!["medium".to_string()])
        } else {
            supported.filter(|list| !list.is_empty())
        };
        let wire_out: Option<Value> = wire.map(|entries| {
            let mut object = Map::new();
            for (key, value) in entries {
                object.insert(key, Value::String(value));
            }
            Value::Object(object)
        });
        out_models.push(serde_json::json!({
            "id": id,
            "name": name,
            "description": description,
            "defaultReasoningEffort": default_effort,
            "supportedReasoningEfforts": supported_out,
            "reasoningEffortWireValues": wire_out,
            "usesModelReasoningEffort": uses,
        }));
    }
    out_models
}

fn gl_days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn gl_parse_ms(text: &str) -> Option<f64> {
    let bytes = text.as_bytes();
    if bytes.len() < 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: i64 = text.get(0..4)?.parse().ok()?;
    let month: i64 = text.get(5..7)?.parse().ok()?;
    let day: i64 = text.get(8..10)?.parse().ok()?;
    let mut ms = gl_days_from_civil(year, month, day) as f64 * 86_400_000.0;
    if bytes.len() == 10 {
        return Some(ms);
    }
    let rest = text.get(10..)?;
    let rest = rest.strip_prefix('T').or_else(|| rest.strip_prefix(' '))?;
    let (time_part, zone_part) = match rest.find(['Z', 'z', '+', '-']) {
        Some(index) => (&rest[..index], Some(&rest[index..])),
        None => (rest, None),
    };
    let time_bits: Vec<&str> = time_part.split(':').collect();
    if time_bits.len() < 2 || time_bits.len() > 3 {
        return None;
    }
    let hours: f64 = time_bits[0].parse().ok()?;
    let minutes: f64 = time_bits[1].parse().ok()?;
    let mut seconds = 0.0f64;
    if time_bits.len() == 3 {
        seconds = time_bits[2].parse().ok()?;
    }
    ms += (hours * 3600.0 + minutes * 60.0 + seconds) * 1000.0;
    if let Some(zone) = zone_part {
        if zone == "Z" || zone == "z" {
            return Some(ms);
        }
        let sign = if zone.starts_with('-') { 1.0 } else { -1.0 };
        let digits: String = zone[1..].chars().filter(|ch| ch.is_ascii_digit()).collect();
        if digits.len() == 2 {
            let offset_hours: f64 = digits.parse().ok()?;
            return Some(ms + sign * offset_hours * 3_600_000.0);
        }
        if digits.len() == 4 {
            let offset_hours: f64 = digits[..2].parse().ok()?;
            let offset_minutes: f64 = digits[2..].parse().ok()?;
            return Some(ms + sign * (offset_hours * 3_600_000.0 + offset_minutes * 60_000.0));
        }
        return None;
    }
    Some(ms)
}

#[derive(Clone, Copy, PartialEq)]
enum GlCent {
    Null,
    Num(f64),
}

fn gl_cent_value(config: &Map<String, Value>, key: &str) -> GlCent {
    let Some(cent) = config.get(key).and_then(Value::as_object) else {
        return GlCent::Null;
    };
    match cent.get("val") {
        None => GlCent::Num(0.0),
        Some(Value::Number(number)) => match number.as_f64() {
            Some(value) if value.is_finite() => GlCent::Num(value),
            _ => GlCent::Null,
        },
        Some(_) => GlCent::Null,
    }
}

fn grok_rate_limits_op(record: &Map<String, Value>) -> Result<Value, String> {
    let nulls = || -> Result<Value, String> {
        let rendered = serde_json::json!({ "rateLimits": null, "rateLimitsByLimitId": null });
        let mut out = Map::new();
        out.insert("value".to_string(), Value::String(rendered.to_string()));
        Ok(Value::Object(out))
    };
    let Some(value) = record.get("value").and_then(Value::as_object) else {
        return nulls();
    };
    let Some(config) = value.get("config").and_then(Value::as_object) else {
        return nulls();
    };
    let Some(period) = config.get("currentPeriod").and_then(Value::as_object) else {
        return nulls();
    };
    let limit = gl_cent_value(config, "monthlyLimit");
    let used = gl_cent_value(config, "used");
    let used_percent: Option<f64> = if let Some(Value::Number(number)) = config.get("creditUsagePercent") {
        number
            .as_f64()
            .filter(|value| value.is_finite() && *value >= 0.0 && *value <= 100.0)
    } else if limit == GlCent::Num(0.0) {
        Some(0.0)
    } else if let (GlCent::Num(limit_value), GlCent::Num(used_value)) = (limit, used) {
        (limit_value > 0.0).then(|| (used_value / limit_value * 100.0).clamp(0.0, 100.0))
    } else {
        None
    };
    let Some(used_percent) = used_percent else {
        return nulls();
    };
    let start = period
        .get("start")
        .and_then(Value::as_str)
        .and_then(gl_parse_ms);
    let end = period.get("end").and_then(Value::as_str).and_then(gl_parse_ms);
    let duration_mins = match (start, end) {
        (Some(start_ms), Some(end_ms)) => Some((end_ms - start_ms) / 60_000.0),
        _ => None,
    };
    let period_type = period.get("type").and_then(Value::as_str);
    let weekly = match period_type {
        Some(text) => text.to_lowercase().contains("weekly"),
        None => duration_mins.is_some_and(|duration| (duration - 10_080.0).abs() <= 504.0),
    };
    let window = duration_mins.or(weekly.then_some(10_080.0));
    let rendered = serde_json::json!({
        "rateLimits": {
            "limitId": "grok",
            "primary": null,
            "secondary": {
                "usedPercent": used_percent,
                "windowDurationMins": window,
                "resetsAt": end.map(|value| value / 1000.0),
            },
        },
        "rateLimitsByLimitId": null,
    });
    let mut out = Map::new();
    out.insert("value".to_string(), Value::String(rendered.to_string()));
    Ok(Value::Object(out))
}

fn ia_text(record: &Map<String, Value>, key: &str) -> String {
    record.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn ia_opt_text(record: &Map<String, Value>, key: &str) -> Option<String> {
    match record.get(key) {
        Some(Value::String(text)) => Some(text.clone()),
        _ => None,
    }
}

fn ia_select_values(option: &Map<String, Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    if let Some(entries) = option.get("options").and_then(Value::as_array) {
        for entry in entries {
            match entry.as_object().and_then(|record| record.get("options")).and_then(Value::as_array) {
                Some(choices) => out.extend(choices.iter().cloned()),
                None => out.push(entry.clone()),
            }
        }
    }
    out
}

fn ia_is_effort(option: &Map<String, Value>, categories: &[String], valid: &[String]) -> bool {
    if option.get("type").and_then(Value::as_str) != Some("select") {
        return false;
    }
    let Some(category) = ia_opt_text(option, "category") else {
        return false;
    };
    if !categories.contains(&category) {
        return false;
    }
    category == "thought_level"
        || ia_select_values(option).iter().all(|entry| {
            entry
                .as_object()
                .and_then(|record| record.get("value"))
                .and_then(Value::as_str)
                .and_then(|value| am_normalize_effort(value, valid))
                .is_some()
        })
}

fn ia_restricted(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let mut transformed = String::new();
    let mut index = 0usize;
    while index < chars.len() {
        let ch = chars[index];
        transformed.push(if ch == '_' || ch == '-' { ' ' } else { ch });
        if ch.is_ascii_lowercase()
            && index + 1 < chars.len()
            && chars[index + 1].is_ascii_uppercase()
        {
            transformed.push(' ');
            transformed.push(chars[index + 1]);
            index += 2;
        } else {
            index += 1;
        }
    }
    let lowered = transformed.to_lowercase();
    let substrings = [
        "permission",
        "approv",
        "access",
        "sandbox",
        "security",
        "credential",
        "password",
        "secret",
        "token",
        "auth",
        "bypass",
        "unrestricted",
        "yolo",
        "trust",
    ];
    if substrings.iter().any(|word| lowered.contains(word)) {
        return true;
    }
    let has_pattern = |head: &str, tail: &str| -> bool {
        let mut search_from = 0usize;
        while let Some(found) = lowered.get(search_from..).and_then(|slice| slice.find(head)) {
            let after_head = search_from + found + head.len();
            if lowered.get(after_head..after_head + tail.len()) == Some(tail) {
                return true;
            }
            if lowered.get(after_head + 1..after_head + 1 + tail.len()) == Some(tail) {
                return true;
            }
            search_from = after_head;
        }
        false
    };
    if has_pattern("api", "key") || has_pattern("auto", "execut") || has_pattern("allow", "all") {
        return true;
    }
    lowered.split(|ch: char| !(ch.is_alphanumeric() || ch == '_')).any(|word| word == "mode")
}

fn ia_is_additional(option: &Map<String, Value>, categories: &[String], valid: &[String]) -> bool {
    if ia_is_effort(option, categories, valid) {
        return false;
    }
    let category_lower = ia_opt_text(option, "category").map(|text| text.to_lowercase());
    let id_lower = ia_text(option, "id").to_lowercase();
    for text in category_lower.iter().chain(std::iter::once(&id_lower)) {
        if matches!(text.as_str(), "model" | "thought_level" | "mode") {
            return false;
        }
    }
    let combined = format!(
        "{} {} {} {}",
        ia_text(option, "id"),
        ia_text(option, "name"),
        ia_opt_text(option, "description").unwrap_or_default(),
        category_lower.clone().unwrap_or_default()
    );
    if ia_restricted(&combined) {
        return false;
    }
    if option.get("type").and_then(Value::as_str) == Some("boolean") {
        return true;
    }
    let restricted_choice = |entry: &Map<String, Value>| -> bool {
        ia_restricted(&format!(
            "{} {} {}",
            ia_text(entry, "value"),
            ia_text(entry, "name"),
            ia_opt_text(entry, "description").unwrap_or_default()
        ))
    };
    !ia_select_values(option).iter().any(|entry| {
        entry.as_object().is_some_and(|record| {
            if let Some(choices) = record.get("options").and_then(Value::as_array) {
                ia_restricted(&ia_text(record, "name"))
                    || choices.iter().filter_map(Value::as_object).any(restricted_choice)
            } else {
                restricted_choice(record)
            }
        })
    })
}

fn ia_string_list(request: &Map<String, Value>, key: &str) -> Vec<String> {
    request
        .get(key)
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(|item| item.as_str().map(|text| text.to_string())).collect())
        .unwrap_or_default()
}

fn is_additional_setting_op(record: &Map<String, Value>) -> bool {
    let Some(option) = record.get("option").and_then(Value::as_object) else {
        return false;
    };
    ia_is_additional(option, &ia_string_list(record, "categories"), &ia_string_list(record, "validEfforts"))
}

fn session_settings_op(record: &Map<String, Value>) -> Result<Value, String> {
    let categories = ia_string_list(record, "categories");
    let valid = ia_string_list(record, "validEfforts");
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut mapped: Vec<Value> = Vec::new();
    for option_value in &options {
        let Some(option) = option_value.as_object() else {
            continue;
        };
        if !ia_is_additional(option, &categories, &valid) {
            continue;
        }
        let mut base = Map::new();
        base.insert("id".to_string(), option.get("id").cloned().unwrap_or(Value::Null));
        base.insert("name".to_string(), option.get("name").cloned().unwrap_or(Value::Null));
        if let Some(description) = ia_opt_text(option, "description") {
            base.insert("description".to_string(), Value::String(description));
        }
        if let Some(category) = ia_opt_text(option, "category") {
            base.insert("category".to_string(), Value::String(category));
        }
        if option.get("type").and_then(Value::as_str) == Some("boolean") {
            base.insert("type".to_string(), Value::String("boolean".to_string()));
            base.insert(
                "currentValue".to_string(),
                option.get("currentValue").cloned().unwrap_or(Value::Null),
            );
            mapped.push(Value::Object(base));
            continue;
        }
        base.insert("type".to_string(), Value::String("select".to_string()));
        base.insert(
            "currentValue".to_string(),
            option.get("currentValue").cloned().unwrap_or(Value::Null),
        );
        let mut choices_out: Vec<Value> = Vec::new();
        if let Some(entries) = option.get("options").and_then(Value::as_array) {
            for entry in entries {
                let Some(entry_record) = entry.as_object() else {
                    continue;
                };
                let (group, choices): (Option<String>, Vec<Value>) =
                    match entry_record.get("options").and_then(Value::as_array) {
                        Some(inner) => (
                            Some(ia_text(entry_record, "name")),
                            inner.to_vec(),
                        ),
                        None => (None, vec![entry.clone()]),
                    };
                for choice_value in &choices {
                    let Some(choice) = choice_value.as_object() else {
                        continue;
                    };
                    let mut mapped_choice = Map::new();
                    mapped_choice.insert("value".to_string(), choice.get("value").cloned().unwrap_or(Value::Null));
                    mapped_choice.insert("name".to_string(), choice.get("name").cloned().unwrap_or(Value::Null));
                    if let Some(description) = ia_opt_text(choice, "description") {
                        mapped_choice.insert("description".to_string(), Value::String(description));
                    }
                    if let Some(group_name) = &group {
                        mapped_choice.insert("group".to_string(), Value::String(group_name.clone()));
                    }
                    choices_out.push(Value::Object(mapped_choice));
                }
            }
        }
        base.insert("options".to_string(), Value::Array(choices_out));
        mapped.push(Value::Object(base));
    }
    let rendered = serde_json::json!({ "options": mapped });
    let mut out = Map::new();
    out.insert("value".to_string(), Value::String(rendered.to_string()));
    Ok(Value::Object(out))
}

fn models_from_setup_op(record: &Map<String, Value>) -> Result<Value, String> {
    let discovered = record.get("discovered").and_then(Value::as_array);
    let grouped = record.get("grouped").and_then(Value::as_bool) == Some(true);
    let models = match discovered {
        Some(models) if !models.is_empty() && !grouped => {
            let empty = Map::new();
            let reasoning = record.get("configReasoning").and_then(Value::as_object).unwrap_or(&empty);
            merge_models(models, reasoning)
        }
        _ => record.get("fromConfig").and_then(Value::as_array).cloned().unwrap_or_default(),
    };
    ac_string_result(Value::Array(models).to_string())
}

fn merge_models(discovered: &[Value], config_reasoning: &Map<String, Value>) -> Vec<Value> {
    let config_supported: Vec<Value> = config_reasoning
        .get("supportedReasoningEfforts")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let config_default = ia_text(config_reasoning, "defaultReasoningEffort");
    let config_wire = config_reasoning.get("reasoningEffortWireValues").cloned().unwrap_or(Value::Null);
    let config_configurable = config_reasoning.get("reasoningEffortConfigurable").and_then(Value::as_bool) == Some(true);
    let mut out_models = Vec::with_capacity(discovered.len());
    for model_value in discovered {
        let Some(model) = model_value.as_object() else {
            continue;
        };
        let supported_value: Vec<Value> = match model.get("supportedReasoningEfforts") {
            Some(Value::Array(items)) => items.clone(),
            _ => config_supported.clone(),
        };
        let supported_texts: Vec<String> = supported_value
            .iter()
            .filter_map(|value| value.as_str().map(|text| text.to_string()))
            .collect();
        let model_default = ia_opt_text(model, "defaultReasoningEffort");
        let default_effort = match &model_default {
            Some(text) if supported_texts.contains(text) => text.clone(),
            _ if supported_texts.contains(&config_default) => config_default.clone(),
            _ => supported_texts.first().cloned().unwrap_or_else(|| "medium".to_string()),
        };
        let model_wire = model.get("reasoningEffortWireValues").cloned().unwrap_or(Value::Null);
        let wire_value = match &model_wire {
            Value::Object(entries) if !entries.is_empty() => model_wire.clone(),
            _ => config_wire.clone(),
        };
        let configurable = match model.get("usesModelReasoningEffort") {
            Some(Value::Bool(flag)) => *flag,
            _ => {
                if model.get("supportedReasoningEfforts").is_some_and(Value::is_array) {
                    true
                } else {
                    config_configurable
                }
            }
        };
        out_models.push(serde_json::json!({
            "id": ia_text(model, "id"),
            "name": ia_text(model, "name"),
            "description": ia_opt_text(model, "description").unwrap_or_else(|| "Model discovered from ACP CLI through ACP.".to_string()),
            "defaultReasoningEffort": default_effort,
            "supportedReasoningEfforts": supported_value,
            "reasoningEffortConfigurable": configurable,
            "reasoningEffortWireValues": wire_value,
            "usesModelReasoningEffort": model.get("usesModelReasoningEffort").cloned().unwrap_or(Value::Null),
        }));
    }
    out_models
}

fn ac_string_result(text: String) -> Result<Value, String> {
    Ok(serde_json::json!({ "value": text }))
}

fn ac_text(record: &Map<String, Value>, key: &str) -> String {
    record.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn ac_str_list(record: &Map<String, Value>, key: &str) -> Vec<String> {
    match record.get(key) {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
        _ => Vec::new(),
    }
}

fn ac_normalize_effort(value: &str, valid: &[String]) -> Option<String> {
    let normalized = value.to_lowercase().replace('-', "_");
    if valid.contains(&normalized) {
        return Some(normalized);
    }
    match normalized.as_str() {
        "off" => Some("none".to_string()),
        "thinking" | "on" => Some("high".to_string()),
        "extra_high" | "very_high" => Some("xhigh".to_string()),
        _ => None,
    }
}

fn ac_select_values(option: &Map<String, Value>) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(Value::Array(entries)) = option.get("options") {
        for entry in entries {
            match entry.as_object() {
                Some(record) if record.contains_key("options") => {
                    if let Some(Value::Array(group)) = record.get("options") {
                        out.extend(group.iter().cloned());
                    }
                }
                _ => out.push(entry.clone()),
            }
        }
    }
    out
}

fn ac_is_effort_option(option: &Map<String, Value>, categories: &[String], valid: &[String]) -> bool {
    if ac_text(option, "type") != "select" {
        return false;
    }
    let category = match option.get("category").and_then(Value::as_str) {
        Some(category) => category.to_string(),
        None => return false,
    };
    if !categories.contains(&category) {
        return false;
    }
    category == "thought_level"
        || ac_select_values(option)
            .iter()
            .all(|entry| entry.as_object().is_some_and(|record| ac_normalize_effort(&ac_text(record, "value"), valid).is_some()))
}

fn ac_wire_values(values: &[String], valid: &[String]) -> Vec<(String, String)> {
    let mut result: Vec<(String, String)> = Vec::new();
    for value in values {
        let Some(normalized) = ac_normalize_effort(value, valid) else {
            continue;
        };
        match result.iter_mut().find(|(known, _)| *known == normalized) {
            Some((_, held)) => {
                if *held != normalized && value.to_lowercase() == normalized {
                    *held = value.clone();
                }
            }
            None => result.push((normalized, value.clone())),
        }
    }
    result
}

fn ac_listed_effort(effort: &str, listed: &[String]) -> Option<String> {
    if listed.iter().any(|level| level == effort) {
        return Some(effort.to_string());
    }
    if effort == "low" {
        for candidate in ["minimal", "none"] {
            if listed.iter().any(|level| level == candidate) {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

fn ac_reasoning_from_config(
    options: &[Value],
    categories: &[String],
    valid: &[String],
) -> Map<String, Value> {
    let thought = options.iter().find_map(|entry| {
        let record = entry.as_object()?;
        if ac_is_effort_option(record, categories, valid) {
            Some(record.clone())
        } else {
            None
        }
    });
    let wire_input: Vec<String> = match &thought {
        Some(record) if ac_text(record, "type") == "select" => ac_select_values(record)
            .iter()
            .filter_map(Value::as_object)
            .map(|entry| ac_text(entry, "value"))
            .collect(),
        _ => vec!["medium".to_string()],
    };
    let wire_values = ac_wire_values(&wire_input, valid);
    let supported: Vec<String> = wire_values.iter().map(|(level, _)| level.clone()).collect();
    let current_effort = match &thought {
        Some(record) if ac_text(record, "type") == "select" => {
            ac_normalize_effort(&ac_text(record, "currentValue"), valid).unwrap_or_else(|| "medium".to_string())
        }
        _ => "medium".to_string(),
    };
    let default_effort = if supported.contains(&current_effort) {
        current_effort
    } else {
        supported.first().cloned().unwrap_or_else(|| "medium".to_string())
    };
    let mut out = Map::new();
    out.insert("defaultReasoningEffort".to_string(), Value::String(default_effort));
    out.insert(
        "supportedReasoningEfforts".to_string(),
        Value::Array(
            if supported.is_empty() {
                vec![Value::String("medium".to_string())]
            } else {
                supported.iter().map(|level| Value::String(level.clone())).collect()
            },
        ),
    );
    let configurable = thought
        .as_ref()
        .is_some_and(|record| ac_text(record, "type") == "select")
        && !supported.is_empty();
    out.insert("reasoningEffortConfigurable".to_string(), Value::Bool(configurable));
    let wire_map: Map<String, Value> = if wire_values.is_empty() {
        let mut single = Map::new();
        single.insert("medium".to_string(), Value::String("medium".to_string()));
        single
    } else {
        wire_values
            .iter()
            .map(|(level, wire)| (level.clone(), Value::String(wire.clone())))
            .collect()
    };
    out.insert("reasoningEffortWireValues".to_string(), Value::Object(wire_map));
    out
}

fn ac_models_from_config(
    options: &[Value],
    categories: &[String],
    valid: &[String],
) -> Vec<Value> {
    let model = options.iter().find_map(|entry| {
        let record = entry.as_object()?;
        if ac_text(record, "category") == "model" && ac_text(record, "type") == "select" {
            Some(record.clone())
        } else {
            None
        }
    });
    let Some(model) = model else {
        return Vec::new();
    };
    let reasoning = ac_reasoning_from_config(options, categories, valid);
    ac_select_values(&model)
        .iter()
        .filter_map(Value::as_object)
        .map(|entry| {
            let mut out = Map::new();
            out.insert("id".to_string(), Value::String(ac_text(entry, "value")));
            out.insert("name".to_string(), Value::String(ac_text(entry, "name")));
            let description = entry
                .get("description")
                .and_then(Value::as_str)
                .map(|text| text.to_string())
                .unwrap_or_else(|| "Model discovered from ACP CLI through ACP.".to_string());
            out.insert("description".to_string(), Value::String(description));
            for (key, value) in &reasoning {
                out.insert(key.clone(), value.clone());
            }
            out.insert("usesModelReasoningEffort".to_string(), Value::Null);
            Value::Object(out)
        })
        .collect()
}

fn ac_op_normalize_effort(record: &Map<String, Value>) -> Result<Value, String> {
    let valid = ac_str_list(record, "validEfforts");
    match ac_normalize_effort(&ac_text(record, "value"), &valid) {
        Some(text) => ac_string_result(text),
        None => ac_string_result("null".to_string()),
    }
}

fn ac_op_wire_values(record: &Map<String, Value>) -> Result<Value, String> {
    let valid = ac_str_list(record, "validEfforts");
    let values = ac_str_list(record, "values");
    let wire: Map<String, Value> = ac_wire_values(&values, &valid)
        .into_iter()
        .map(|(level, wire)| (level, Value::String(wire)))
        .collect();
    ac_string_result(Value::Object(wire).to_string())
}

fn ac_op_effort_wire_value(record: &Map<String, Value>) -> Result<Value, String> {
    let valid = ac_str_list(record, "validEfforts");
    let values = ac_str_list(record, "values");
    let effort = ac_text(record, "effort");
    let wire_values = ac_wire_values(&values, &valid);
    let listed: Vec<String> = wire_values.iter().map(|(level, _)| level.clone()).collect();
    match ac_listed_effort(&effort, &listed) {
        Some(level) => {
            let wire = wire_values
                .iter()
                .find(|(known, _)| *known == level)
                .map(|(_, wire)| wire.clone())
                .unwrap_or_default();
            ac_string_result(wire)
        }
        None => ac_string_result("null".to_string()),
    }
}

fn ac_op_listed_effort(record: &Map<String, Value>) -> Result<Value, String> {
    let listed = ac_str_list(record, "listedValues");
    match ac_listed_effort(&ac_text(record, "effort"), &listed) {
        Some(level) => ac_string_result(level),
        None => ac_string_result("null".to_string()),
    }
}

fn ac_op_is_effort_option(record: &Map<String, Value>) -> Result<Value, String> {
    let valid = ac_str_list(record, "validEfforts");
    let categories = ac_str_list(record, "categories");
    let option = record.get("option").and_then(Value::as_object).cloned().unwrap_or_default();
    ac_string_result(if ac_is_effort_option(&option, &categories, &valid) {
        "true".to_string()
    } else {
        "false".to_string()
    })
}

fn ac_op_select_values(record: &Map<String, Value>) -> Result<Value, String> {
    let option = record.get("option").and_then(Value::as_object).cloned().unwrap_or_default();
    ac_string_result(Value::Array(ac_select_values(&option)).to_string())
}

fn ac_op_lists_value(record: &Map<String, Value>) -> Result<Value, String> {
    let config_id = ac_text(record, "configId");
    let value = ac_text(record, "value");
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let found = options.iter().any(|entry| {
        let Some(option) = entry.as_object() else {
            return false;
        };
        ac_text(option, "id") == config_id
            && ac_text(option, "type") == "select"
            && ac_select_values(option)
                .iter()
                .any(|item| item.as_object().is_some_and(|value_record| ac_text(value_record, "value") == value))
    });
    ac_string_result(if found { "true".to_string() } else { "false".to_string() })
}

fn ac_op_with_current_value(record: &Map<String, Value>) -> Result<Value, String> {
    let config_id = ac_text(record, "configId");
    let value = record.get("value").cloned().unwrap_or(Value::Null);
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let mapped: Vec<Value> = options
        .iter()
        .map(|entry| {
            let Some(option) = entry.as_object() else {
                return entry.clone();
            };
            if ac_text(option, "id") != config_id {
                return entry.clone();
            }
            let accepted = if ac_text(option, "type") == "boolean" {
                value.is_boolean()
            } else {
                value.is_string()
            };
            if accepted {
                let mut next = option.clone();
                next.insert("currentValue".to_string(), value.clone());
                Value::Object(next)
            } else {
                entry.clone()
            }
        })
        .collect();
    ac_string_result(Value::Array(mapped).to_string())
}

fn ac_op_reasoning_from_config(record: &Map<String, Value>) -> Result<Value, String> {
    let valid = ac_str_list(record, "validEfforts");
    let categories = ac_str_list(record, "categories");
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    ac_string_result(Value::Object(ac_reasoning_from_config(&options, &categories, &valid)).to_string())
}

fn ac_op_models_from_config(record: &Map<String, Value>) -> Result<Value, String> {
    let valid = ac_str_list(record, "validEfforts");
    let categories = ac_str_list(record, "categories");
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    ac_string_result(Value::Array(ac_models_from_config(&options, &categories, &valid)).to_string())
}

fn ac_op_listed_current_model(record: &Map<String, Value>) -> Result<Value, String> {
    let response = record.get("response").and_then(Value::as_object).cloned().unwrap_or_default();
    let models = response.get("models").and_then(Value::as_object);
    let result = models.and_then(|models| {
        let current = models.get("currentModelId").and_then(Value::as_str)?;
        let trimmed = current.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    });
    match result {
        Some(text) => ac_string_result(text),
        None => ac_string_result("null".to_string()),
    }
}

fn ac_listed_has_effort(listed: &[Value]) -> bool {
    listed.iter().any(|entry| {
        let Some(record) = entry.as_object() else {
            return false;
        };
        record.get("hasSupported") == Some(&Value::Bool(true))
            || record.get("usesModel").is_some_and(|value| !value.is_null())
    })
}

fn ac_op_grouped_model_option(record: &Map<String, Value>) -> Result<Value, String> {
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let listed = record.get("listed").and_then(Value::as_array).cloned().unwrap_or_default();
    let selects: Vec<Value> = options
        .iter()
        .filter(|entry| {
            entry.as_object().is_some_and(|option| {
                ac_text(option, "category") == "model" && ac_text(option, "type") == "select"
            })
        })
        .cloned()
        .collect();
    if selects.len() != 1 || listed.is_empty() || ac_listed_has_effort(&listed) {
        return ac_string_result("null".to_string());
    }
    let option = selects[0].as_object().cloned().unwrap_or_default();
    let values: Vec<String> = ac_select_values(&option)
        .iter()
        .filter_map(Value::as_object)
        .map(|entry| ac_text(entry, "value"))
        .collect();
    let ids: Vec<String> = listed
        .iter()
        .filter_map(Value::as_object)
        .map(|entry| ac_text(entry, "id"))
        .collect();
    let same = values.len() == ids.len() && values.iter().all(|value| ids.contains(value));
    if same {
        ac_string_result("null".to_string())
    } else {
        ac_string_result(selects[0].to_string())
    }
}

fn ac_op_lists_models_without_efforts(record: &Map<String, Value>) -> Result<Value, String> {
    let options = record.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    let listed = record.get("listed").and_then(Value::as_array).cloned().unwrap_or_default();
    let option = record.get("option").and_then(Value::as_object).cloned().unwrap_or_default();
    if ac_listed_has_effort(&listed) {
        return ac_string_result("false".to_string());
    }
    let has_thought = options.iter().any(|entry| {
        entry.as_object().is_some_and(|candidate| {
            ac_text(candidate, "category") == "thought_level" && ac_text(candidate, "type") == "select"
        })
    });
    if has_thought {
        return ac_string_result("false".to_string());
    }
    let values: Vec<String> = ac_select_values(&option)
        .iter()
        .filter_map(Value::as_object)
        .map(|entry| ac_text(entry, "value"))
        .collect();
    let every = listed.iter().all(|entry| {
        entry
            .as_object()
            .is_some_and(|model| values.contains(&ac_text(model, "id")))
    });
    ac_string_result(if every { "true".to_string() } else { "false".to_string() })
}

fn model_ids(option: &Map<String, Value>) -> HashSet<String> {
    ac_select_values(option)
        .iter()
        .filter_map(|entry| entry.get("value")?.as_str().map(str::to_owned))
        .collect()
}

fn session_models(request: &Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(invalid)?;
    let valid = string_array(request, "validEfforts")?;
    let categories = string_array(request, "categories")?;
    let options = request
        .get("options")
        .and_then(Value::as_array)
        .ok_or_else(invalid)?;
    let setup = resolve_session_models(
        &request["response"],
        options,
        &categories,
        &valid,
        record.get("option").and_then(Value::as_object),
    );
    if setup.grouped && setup.current.is_none() {
        return Err(invalid());
    }
    Ok(serde_json::json!({
        "value": {
            "models": setup.models,
            "currentModelId": setup.current,
            "listed": setup.listed,
            "grouped": setup.grouped,
            "withoutEfforts": setup.without_efforts
        }
    }))
}

struct ModelSetup<'a> {
    models: Vec<Value>,
    current: Option<&'a str>,
    listed: bool,
    grouped: bool,
    without_efforts: bool,
}

pub fn catalog_models(response: &Value, options: &[Value], categories: &[String], valid: &[String]) -> Vec<Value> {
    resolve_session_models(response, options, categories, valid, None).models
}

fn resolve_session_models<'a>(
    response: &'a Value,
    options: &'a [Value],
    categories: &[String],
    valid: &[String],
    option: Option<&Map<String, Value>>,
) -> ModelSetup<'a> {
    let discovered = available_models(response, valid);
    let mut selectors = options
        .iter()
        .filter_map(Value::as_object)
        .filter(|option| {
            option.get("type").and_then(Value::as_str) == Some("select")
                && option.get("category").and_then(Value::as_str) == Some("model")
        });
    let first = selectors.next();
    let has_efforts = discovered.iter().any(|model| {
        !model["supportedReasoningEfforts"].is_null()
            || !model["usesModelReasoningEffort"].is_null()
    });
    let selector_ids = first.map(model_ids).unwrap_or_default();
    let contains_all = |ids: &HashSet<String>| {
        discovered
            .iter()
            .all(|row| row["id"].as_str().is_some_and(|id| ids.contains(id)))
    };
    let grouped = first.is_some()
        && selectors.next().is_none()
        && !discovered.is_empty()
        && !has_efforts
        && (selector_ids.len() != discovered.len() || !contains_all(&selector_ids));
    let explicit = option.map(model_ids);
    let without_efforts = !has_efforts
        && (explicit.is_some() || first.is_some())
        && !options
            .iter()
            .any(|option| option["category"] == "thought_level" && option["type"] == "select")
        && contains_all(explicit.as_ref().unwrap_or(&selector_ids));
    let current = if grouped {
        first.and_then(|option| option.get("currentValue")).and_then(Value::as_str)
    } else {
        response["models"]["currentModelId"]
            .as_str()
            .map(am_trim)
            .filter(|id| !id.is_empty())
    };
    let listed = !discovered.is_empty() && !grouped;
    let models = if listed {
        merge_models(&discovered, &ac_reasoning_from_config(options, categories, valid))
    } else {
        ac_models_from_config(options, categories, valid)
    };
    ModelSetup { models, current, listed, grouped, without_efforts }
}

fn run(request: Value) -> Result<Value, String> {
    let record = request.as_object().ok_or_else(invalid)?;
    if record.get("op").and_then(Value::as_str) == Some("sessionModels") {
        return session_models(&request);
    }
    if record.get("op").and_then(Value::as_str) == Some("normalizeEffort") {
        return ac_op_normalize_effort(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("reasoningEffortWireValues") {
        return ac_op_wire_values(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("effortWireValue") {
        return ac_op_effort_wire_value(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("listedEffort") {
        return ac_op_listed_effort(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("isEffortOption") {
        return ac_op_is_effort_option(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("selectValues") {
        return ac_op_select_values(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("listsValue") {
        return ac_op_lists_value(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("withCurrentValue") {
        return ac_op_with_current_value(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("reasoningFromConfig") {
        return ac_op_reasoning_from_config(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("modelsFromConfig") {
        return ac_op_models_from_config(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("listedCurrentModel") {
        return ac_op_listed_current_model(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("groupedModelOption") {
        return ac_op_grouped_model_option(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("listsModelsWithoutEfforts") {
        return ac_op_lists_models_without_efforts(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("isAdditionalSetting") {
        return Ok(serde_json::json!({ "value": is_additional_setting_op(record) }));
    }
    if record.get("op").and_then(Value::as_str) == Some("sessionSettings") {
        return session_settings_op(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("modelsFromSetup") {
        return models_from_setup_op(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("availableModels") {
        return available_models_op(record);
    }
    if record.get("op").and_then(Value::as_str) == Some("grokRateLimits") {
        return grok_rate_limits_op(record);
    }
    if record.get("op").and_then(Value::as_str) != Some("currentModel") {
        return Err(invalid());
    }
    let root = Value::Object(record.clone());
    let options = match record.get("options") {
        Some(Value::Array(values)) => values.clone(),
        _ => return Err(invalid()),
    };
    let listed = match record.get("listed") {
        Some(Value::Array(values)) => values.clone(),
        _ => return Err(invalid()),
    };
    let current_id = nullable_text(&root, "currentModelId")?;

    let mut grouped: Option<String> = None;
    if options.len() == 1 && !listed.is_empty() {
        let mut ids: Vec<String> = Vec::with_capacity(listed.len());
        let mut any_efforts = false;
        for entry in &listed {
            ids.push(required_text(entry, "id")?);
            let has_supported = required_bool(entry, "hasSupported")?;
            let uses_model = match entry.get("usesModel") {
                Some(Value::Bool(_)) => true,
                Some(Value::Null) | None => false,
                Some(_) => return Err(invalid()),
            };
            if has_supported || uses_model {
                any_efforts = true;
            }
        }
        if !any_efforts {
            let first = &options[0];
            let values = string_array(first, "values")?;
            let mut unique_values: Vec<String> = Vec::new();
            for value in &values {
                if !unique_values.contains(value) {
                    unique_values.push(value.clone());
                }
            }
            let equal = unique_values.len() == ids.len() && unique_values.iter().all(|value| ids.contains(value));
            if !equal {
                grouped = Some(required_text(first, "currentValue")?);
            }
        }
    }
    let current = match grouped {
        Some(value) => Some(value),
        None => current_id.and_then(|text| {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }),
    };
    let mut out = Map::new();
    out.insert(
        "current".to_string(),
        current.map(Value::String).unwrap_or(Value::Null),
    );
    Ok(Value::Object(out))
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_acp_configuration_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_acp_configuration_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return -1;
    }
    let caught = std::panic::catch_unwind(|| -> Result<String, String> {
        let text = unsafe { CStr::from_ptr(request) }.to_str().map_err(|_| invalid())?;
        let value: Value = serde_json::from_str(text).map_err(|_| invalid())?;
        match run(value) {
            Ok(result) => Ok(serde_json::json!({ "ok": true, "result": result }).to_string()),
            Err(code) => Ok(serde_json::json!({ "ok": false, "code": code }).to_string()),
        }
    });
    let answer = match caught {
        Ok(Ok(text)) => text,
        Ok(Err(code)) => serde_json::json!({ "ok": false, "code": code }).to_string(),
        Err(_) => serde_json::json!({ "ok": false, "code": "internal".to_string() }).to_string(),
    };
    let bytes = answer.as_bytes();
    if bytes.len() + 1 > out_len {
        return 2;
    }
    let target = unsafe { std::slice::from_raw_parts_mut(out as *mut u8, out_len) };
    target[..bytes.len()].copy_from_slice(bytes);
    target[bytes.len()] = 0;
    0
}
