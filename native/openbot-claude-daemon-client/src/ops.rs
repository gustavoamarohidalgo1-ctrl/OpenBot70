use serde_json::{Map, Value};
use std::collections::HashSet;

fn value_result(value: Value) -> Result<Value, String> {
    super::cd_value_result(value)
}

fn field_str<'a>(request: &'a Value, key: &str) -> Option<&'a str> {
    request.get(key).and_then(Value::as_str)
}

fn field_bool(request: &Value, key: &str) -> bool {
    request.get(key) == Some(&Value::Bool(true))
}

fn field_array<'a>(request: &'a Value, key: &str) -> Option<&'a Vec<Value>> {
    request.get(key).and_then(Value::as_array)
}

fn js_trim(text: &str) -> String {
    text.trim_matches(|character: char| character.is_whitespace() || character == '\u{feff}')
        .to_string()
}

fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    let check = bytes.len() == 36
        && bytes.get(8) == Some(&b'-')
        && bytes.get(13) == Some(&b'-')
        && bytes.get(18) == Some(&b'-')
        && bytes.get(23) == Some(&b'-')
        && (1..=8).contains(&bytes[14])
        && b"89abAB".contains(&bytes[19]);
    check
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| matches!(index, 8 | 13 | 18 | 23) || byte.is_ascii_hexdigit())
}

fn op_state_environment(request: &Value) -> Result<Value, String> {
    let mut env = Map::new();
    if let Some(entries) = request.get("processEnv").and_then(Value::as_object) {
        for (key, value) in entries {
            if let Some(text) = value.as_str() {
                env.insert(key.clone(), Value::String(text.to_string()));
            }
        }
    }
    if let Some(path) = field_str(request, "path").filter(|text| !text.is_empty()) {
        env.insert("PATH".to_string(), Value::String(path.to_string()));
    }
    if field_bool(request, "managed") {
        env.insert("DISABLE_AUTOUPDATER".to_string(), Value::String("1".to_string()));
    }
    value_result(Value::Object(env))
}

fn op_state_launch_args(request: &Value) -> Result<Value, String> {
    let mut args: Vec<Value> = [
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
    ]
    .iter()
    .map(|text| Value::String((*text).to_string()))
    .collect();
    let thread_id = field_str(request, "threadId").unwrap_or("").to_string();
    if field_bool(request, "resume") {
        args.push(Value::String("--resume".to_string()));
    } else {
        args.push(Value::String("--session-id".to_string()));
    }
    args.push(Value::String(thread_id));
    if let Some(model) = field_str(request, "model").filter(|text| !text.is_empty()) {
        args.push(Value::String("--model".to_string()));
        args.push(Value::String(model.to_string()));
    }
    if let Some(effort) = field_str(request, "appliedEffort").filter(|text| !text.is_empty()) {
        args.push(Value::String("--effort".to_string()));
        args.push(Value::String(effort.to_string()));
    }
    if !field_bool(request, "persistSession") {
        args.push(Value::String("--no-session-persistence".to_string()));
    }
    let mut disallowed: Vec<String> = Vec::new();
    if let Some(items) = field_array(request, "disallowedTools") {
        for item in items {
            if let Some(text) = item.as_str() {
                disallowed.push(text.to_string());
            }
        }
    }
    args.push(Value::String("--disallowedTools".to_string()));
    args.push(Value::String(disallowed.join(",")));
    args.push(Value::String("--permission-mode".to_string()));
    args.push(Value::String("default".to_string()));
    args.push(Value::String("--strict-mcp-config".to_string()));
    if let Some(config_file) = field_str(request, "mcpConfigFile").filter(|text| !text.is_empty()) {
        args.push(Value::String("--mcp-config".to_string()));
        args.push(Value::String(config_file.to_string()));
    } else if let Some(servers) = request.get("servers").and_then(Value::as_object)
        && !servers.is_empty()
    {
        let mut config = Map::new();
        config.insert("mcpServers".to_string(), Value::Object(servers.clone()));
        args.push(Value::String("--mcp-config".to_string()));
        args.push(Value::String(
            serde_json::to_string(&Value::Object(config)).map_err(|_| "invalidRequest".to_string())?,
        ));
    }
    if field_bool(request, "promptSnapshotFlag") {
        args.push(Value::String("--system-prompt-snapshot".to_string()));
        args.push(Value::String("off".to_string()));
    }
    value_result(Value::Array(args))
}

fn op_state_sdk_model(request: &Value) -> Result<Value, String> {
    if let Some(sdk_value) = field_str(request, "sdkValue") {
        return value_result(Value::String(sdk_value.to_string()));
    }
    let model = field_str(request, "model").unwrap_or("");
    if field_bool(request, "listed") || model.starts_with("claude-") {
        return value_result(Value::String(model.to_string()));
    }
    value_result(Value::String(
        field_str(request, "fallback").unwrap_or("").to_string(),
    ))
}

fn resolve_effort(model: Option<&str>, effort: Option<&str>, capability: Option<&Value>) -> Option<String> {
    let effort = effort.filter(|text| !text.is_empty())?;
    let normalized = if matches!(effort, "low" | "medium" | "high" | "xhigh" | "max") {
        effort.to_string()
    } else {
        "high".to_string()
    };
    if !model.is_some_and(|text| !text.is_empty()) {
        return Some(normalized);
    }
    if let Some(capability) = capability.and_then(Value::as_object) {
        let supported: Vec<String> = capability
            .get("supported")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        if !supported.iter().any(|level| level == &normalized)
            && let Some(default_effort) = capability.get("defaultEffort").and_then(Value::as_str)
        {
            return Some(default_effort.to_string());
        }
    }
    Some(normalized)
}

fn op_state_effort_plan(request: &Value) -> Result<Value, String> {
    let model = field_str(request, "model");
    let effort = field_str(request, "effort");
    let capability = request.get("capability");
    match resolve_effort(model, effort, capability) {
        Some(value) => value_result(Value::String(value)),
        None => value_result(Value::Null),
    }
}

fn op_list_models_plan(request: &Value) -> Result<Value, String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut models: Vec<(String, Map<String, Value>)> = Vec::new();
    if let Some(discovered) = field_array(request, "discovered") {
        for item in discovered {
            let Some(record) = item.as_object() else {
                continue;
            };
            let resolved = record.get("resolvedModel").and_then(Value::as_str).map(js_trim).unwrap_or_default();
            let raw_value = record.get("value").and_then(Value::as_str).map(js_trim).unwrap_or_default();
            let id = if resolved.is_empty() { raw_value } else { resolved };
            if id.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            models.push((id, record.clone()));
        }
    }
    let allowed = ["low", "medium", "high", "xhigh", "max"];
    let mut output = Vec::new();
    let mut capabilities = Vec::new();
    let mut sdk_values = Vec::new();
    let mut listed = Vec::new();
    for (id, model) in models {
        let mut levels: Vec<String> = Vec::new();
        if let Some(items) = model.get("supportedEffortLevels").and_then(Value::as_array) {
            for item in items {
                if let Some(effort) = item.as_str()
                    && allowed.contains(&effort)
                    && !levels.iter().any(|level| level == effort)
                {
                    levels.push(effort.to_string());
                }
            }
        }
        let supported = if levels.is_empty() {
            vec!["medium".to_string()]
        } else {
            levels
        };
        let default_effort = if supported.iter().any(|level| level == "high") {
            "high".to_string()
        } else {
            supported.first().cloned().unwrap_or_else(|| "medium".to_string())
        };
        let capability = if model.get("supportsEffort") == Some(&Value::Bool(false)) {
            Value::Null
        } else {
            let mut record = Map::new();
            record.insert(
                "supported".to_string(),
                Value::Array(supported.iter().cloned().map(Value::String).collect()),
            );
            record.insert("defaultEffort".to_string(), Value::String(default_effort.clone()));
            Value::Object(record)
        };
        let raw_value = model.get("value").and_then(Value::as_str).map(js_trim).unwrap_or_default();
        let sdk_value = if raw_value == "default" || raw_value.is_empty() {
            id.clone()
        } else {
            raw_value
        };
        let display_name = match model.get("displayName").and_then(Value::as_str) {
            Some(text) => text.to_string(),
            None => id.clone(),
        };
        let mut entry = Map::new();
        entry.insert("model".to_string(), Value::String(id.clone()));
        entry.insert("displayName".to_string(), Value::String(display_name));
        entry.insert("defaultReasoningEffort".to_string(), Value::String(default_effort));
        entry.insert(
            "supportedReasoningEfforts".to_string(),
            Value::Array(
                supported
                    .iter()
                    .map(|level| {
                        let mut row = Map::new();
                        row.insert("reasoningEffort".to_string(), Value::String(level.clone()));
                        Value::Object(row)
                    })
                    .collect(),
            ),
        );
        if model.get("supportsFastMode") == Some(&Value::Bool(true)) {
            let mut fast = Map::new();
            fast.insert("id".to_string(), Value::String("fast".to_string()));
            fast.insert("name".to_string(), Value::String("Fast".to_string()));
            entry.insert("serviceTiers".to_string(), Value::Array(vec![Value::Object(fast)]));
        }
        output.push(Value::Object(entry));
        capabilities.push(Value::Array(vec![Value::String(id.clone()), capability]));
        sdk_values.push(Value::Array(vec![Value::String(id.clone()), Value::String(sdk_value)]));
        listed.push(Value::String(id));
    }
    let mut result = Map::new();
    result.insert("output".to_string(), Value::Array(output));
    result.insert("capabilities".to_string(), Value::Array(capabilities));
    result.insert("sdkValues".to_string(), Value::Array(sdk_values));
    result.insert("listedIds".to_string(), Value::Array(listed));
    value_result(Value::Object(result))
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let adjusted_year = if month <= 2 { year - 1 } else { year };
    let era = if adjusted_year >= 0 { adjusted_year } else { adjusted_year - 399 } / 400;
    let year_of_era = adjusted_year - era * 400;
    let month_prime = (month + 9) % 12;
    let day_of_year = (153 * month_prime + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146097 + day_of_era - 719468
}

fn parse_iso_ms(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    if bytes.len() < 19 {
        return None;
    }
    let digits = |start: usize, len: usize, source: &[u8]| -> Option<i64> {
        let part = source.get(start..start + len)?;
        if !part.iter().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        std::str::from_utf8(part).ok()?.parse::<i64>().ok()
    };
    if bytes.get(4) != Some(&b'-')
        || bytes.get(7) != Some(&b'-')
        || bytes.get(10) != Some(&b'T')
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return None;
    }
    let year = digits(0, 4, bytes)?;
    let month = digits(5, 2, bytes)?;
    let day = digits(8, 2, bytes)?;
    let hour = digits(11, 2, bytes)?;
    let minute = digits(14, 2, bytes)?;
    let second = digits(17, 2, bytes)?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let mut cursor = 19usize;
    let mut millis: i64 = 0;
    if bytes.get(cursor) == Some(&b'.') {
        cursor += 1;
        let start = cursor;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() {
            cursor += 1;
        }
        if cursor == start {
            return None;
        }
        let fraction = std::str::from_utf8(&bytes[start..cursor]).ok()?;
        let padded = format!("{:0<3}", &fraction[..fraction.len().min(3)]);
        millis = padded.parse::<i64>().ok()?;
    }
    let offset_ms: i64 = match bytes.get(cursor) {
        Some(b'Z') => 0,
        Some(b'+') | Some(b'-') => {
            let sign: i64 = if bytes[cursor] == b'-' { -1 } else { 1 };
            cursor += 1;
            let off_hour = digits(cursor, 2, bytes)?;
            cursor += 2;
            if bytes.get(cursor) == Some(&b':') {
                cursor += 1;
            }
            let off_minute = digits(cursor, 2, bytes).unwrap_or(0);
            sign * (off_hour * 60 + off_minute) * 60_000
        }
        _ => return None,
    };
    let days = days_from_civil(year, month, day);
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis - offset_ms)
}

fn usage_window(value: &Value, window_duration_mins: i64) -> Option<Value> {
    let record = value.as_object()?;
    let used_percent = match record.get("utilization") {
        Some(number @ Value::Number(_)) => number.clone(),
        _ => match record.get("percent") {
            Some(number @ Value::Number(_)) => number.clone(),
            _ => return None,
        },
    };
    let reset_text = record
        .get("resets_at")
        .and_then(Value::as_str)
        .or_else(|| record.get("resetsAt").and_then(Value::as_str));
    let resets_at = match reset_text.and_then(parse_iso_ms) {
        Some(ms) => serde_json::Number::from_f64(ms as f64 / 1000.0).map_or(Value::Null, Value::Number),
        None => Value::Null,
    };
    let mut out = Map::new();
    out.insert("usedPercent".to_string(), used_percent);
    out.insert("windowDurationMins".to_string(), Value::from(window_duration_mins));
    out.insert("resetsAt".to_string(), resets_at);
    Some(Value::Object(out))
}

fn rate_limits(value: Option<&Value>, model: Option<&str>, now_seconds: f64) -> Value {
    let empty = || {
        let mut out = Map::new();
        out.insert("rateLimits".to_string(), Value::Null);
        out.insert("rateLimitsByLimitId".to_string(), Value::Null);
        Value::Object(out)
    };
    let Some(record) = value.and_then(Value::as_object) else {
        return empty();
    };
    if record.get("rate_limits_available") != Some(&Value::Bool(true)) {
        return empty();
    }
    let Some(limits) = record.get("rate_limits").and_then(Value::as_object) else {
        return empty();
    };
    let primary = limits
        .get("five_hour")
        .map_or(Value::Null, |entry| usage_window(entry, 300).unwrap_or(Value::Null));
    let is_sonnet = model.unwrap_or("").to_lowercase().contains("sonnet");
    let weekly_keys: &[&str] = if is_sonnet {
        &["seven_day_sonnet", "seven_day"]
    } else {
        &["seven_day"]
    };
    let mut secondary = Value::Null;
    for key in weekly_keys {
        let candidate = limits
            .get(*key)
            .map_or(Value::Null, |entry| usage_window(entry, 10_080).unwrap_or(Value::Null));
        let fresh = match candidate.as_object().and_then(|window| window.get("resetsAt")) {
            None => false,
            Some(Value::Null) => true,
            Some(Value::Number(number)) => number.as_f64().is_none_or(|reset| reset > now_seconds),
            Some(_) => true,
        };
        if !candidate.is_null() && fresh {
            secondary = candidate;
            break;
        }
    }
    if primary.is_null() && secondary.is_null() {
        return empty();
    }
    let mut rate_limits = Map::new();
    rate_limits.insert("limitId".to_string(), Value::String("claude".to_string()));
    rate_limits.insert("primary".to_string(), primary);
    rate_limits.insert("secondary".to_string(), secondary);
    let mut out = Map::new();
    out.insert("rateLimits".to_string(), Value::Object(rate_limits));
    out.insert("rateLimitsByLimitId".to_string(), Value::Null);
    Value::Object(out)
}

fn op_usage_plan(request: &Value) -> Result<Value, String> {
    let result = request.get("result");
    let usage = result.and_then(Value::as_object).and_then(|record| record.get("usage"));
    if let Some(usage_record) = usage.and_then(Value::as_object)
        && usage_record.get("rate_limits_available") == Some(&Value::Bool(true))
        && !usage_record.get("rate_limits").is_some_and(Value::is_object)
    {
        let mut out = Map::new();
        out.insert(
            "error".to_string(),
            Value::String("Claude could not read the plan usage.".to_string()),
        );
        out.insert("limits".to_string(), Value::Null);
        return value_result(Value::Object(out));
    }
    let model = field_str(request, "model");
    let now_seconds = request.get("nowSeconds").and_then(Value::as_f64).unwrap_or(0.0);
    let mut limits = rate_limits(usage, model, now_seconds);
    let email = result
        .and_then(Value::as_object)
        .and_then(|record| record.get("initialization"))
        .and_then(Value::as_object)
        .and_then(|initialization| initialization.get("account"))
        .and_then(Value::as_object)
        .and_then(|account| account.get("email"))
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty());
    if let (Some(email), Some(record)) = (email, limits.as_object_mut()) {
        record.insert("signedInEmail".to_string(), Value::String(email.to_string()));
    }
    let mut out = Map::new();
    out.insert("error".to_string(), Value::Null);
    out.insert("limits".to_string(), limits);
    value_result(Value::Object(out))
}

fn parse_auth_status(stdout: Option<&str>) -> Option<Value> {
    let stdout = stdout?;
    let parsed: Value = serde_json::from_str(stdout).ok()?;
    let record = parsed.as_object()?;
    let logged_in = record.get("loggedIn").is_some_and(Value::is_boolean);
    if logged_in {
        Some(parsed)
    } else {
        None
    }
}

fn op_auth_status_plan(request: &Value) -> Result<Value, String> {
    let stdout = field_str(request, "stdout");
    let failure = field_bool(request, "failure");
    let killed = field_bool(request, "killed");
    let with_api_key = field_bool(request, "withApiKey");
    let status = parse_auth_status(stdout);
    let mut out = Map::new();
    if let Some(status) = status {
        let logged_in = status.get("loggedIn");
        let accepted = !failure || logged_in == Some(&Value::Bool(false));
        if accepted {
            out.insert("action".to_string(), Value::String("status".to_string()));
            out.insert("status".to_string(), status);
            out.insert("updateCache".to_string(), Value::Bool(!with_api_key));
            return value_result(Value::Object(out));
        }
    }
    if killed {
        out.insert("action".to_string(), Value::String("timeout".to_string()));
        out.insert("status".to_string(), Value::Null);
        out.insert("updateCache".to_string(), Value::Bool(false));
        return value_result(Value::Object(out));
    }
    if failure {
        out.insert("action".to_string(), Value::String("error".to_string()));
        out.insert("status".to_string(), Value::Null);
        out.insert("updateCache".to_string(), Value::Bool(false));
        return value_result(Value::Object(out));
    }
    let last = if with_api_key { None } else { request.get("last") };
    let cached = last
        .filter(|value| value.is_object())
        .filter(|value| value.get("loggedIn") == Some(&Value::Bool(true)))
        .cloned();
    let fallback = cached.unwrap_or_else(|| {
        let mut record = Map::new();
        record.insert("loggedIn".to_string(), Value::Bool(true));
        Value::Object(record)
    });
    out.insert("action".to_string(), Value::String("default".to_string()));
    out.insert("status".to_string(), fallback);
    out.insert("updateCache".to_string(), Value::Bool(false));
    value_result(Value::Object(out))
}

fn op_account_response(request: &Value) -> Result<Value, String> {
    let status = request.get("status").and_then(Value::as_object);
    let logged_in = status.and_then(|record| record.get("loggedIn")) == Some(&Value::Bool(true));
    let text = |key: &str| -> Option<String> {
        status
            .and_then(|record| record.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let account = if logged_in {
        let mut account = Map::new();
        account.insert("type".to_string(), Value::String("claude".to_string()));
        account.insert(
            "email".to_string(),
            text("email").map_or(Value::Null, Value::String),
        );
        account.insert(
            "planType".to_string(),
            text("subscriptionType").map_or(Value::Null, Value::String),
        );
        account.insert(
            "organization".to_string(),
            text("orgId").map_or(Value::Null, Value::String),
        );
        Value::Object(account)
    } else {
        Value::Null
    };
    let mut out = Map::new();
    out.insert("account".to_string(), account);
    out.insert("requiresOpenaiAuth".to_string(), Value::Bool(false));
    value_result(Value::Object(out))
}

fn op_prompt_image_url(request: &Value) -> Result<Value, String> {
    let url = field_str(request, "url").unwrap_or("");
    let mut out = Map::new();
    let mut ok = false;
    if let Some(rest) = url.strip_prefix("data:")
        && let Some((media, data)) = rest.split_once(";base64,")
        && let Some(after_image) = media.strip_prefix("image/")
    {
        let media_ok = !after_image.is_empty()
            && after_image
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'+' | b'-'));
        let data_ok = !data.is_empty()
            && data.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'=' | b'\r' | b'\n')
            });
        if media_ok && data_ok {
            ok = true;
            out.insert("mediaType".to_string(), Value::String(media.to_string()));
            out.insert(
                "dataStart".to_string(),
                Value::from("data:".len() + media.len() + ";base64,".len()),
            );
        }
    }
    out.insert("ok".to_string(), Value::Bool(ok));
    value_result(Value::Object(out))
}

fn op_local_image_mime(request: &Value) -> Result<Value, String> {
    let path = field_str(request, "path").unwrap_or("").to_lowercase();
    let mime = if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".webp") {
        "image/webp"
    } else if path.ends_with(".gif") {
        "image/gif"
    } else {
        "image/jpeg"
    };
    value_result(Value::String(mime.to_string()))
}

fn op_turn_plan(request: &Value) -> Result<Value, String> {
    let model = field_str(request, "effortModel");
    let effort = field_str(request, "effort");
    let capability = request.get("capability");
    let applied_effort = resolve_effort(model, effort, capability);
    let include_effort_level = field_bool(request, "hasEffortLevel") || effort.is_some();
    let effort_level = if include_effort_level {
        applied_effort.clone().map_or(Value::Null, Value::String)
    } else {
        Value::Null
    };
    let has_service_tier = field_bool(request, "hasServiceTier");
    let fast_mode = field_bool(request, "serviceTierIsFast");
    let mut out = Map::new();
    out.insert(
        "appliedEffort".to_string(),
        applied_effort.map_or(Value::Null, Value::String),
    );
    out.insert("includeEffortLevel".to_string(), Value::Bool(include_effort_level));
    out.insert("effortLevel".to_string(), effort_level);
    out.insert("fastModePresent".to_string(), Value::Bool(has_service_tier));
    out.insert("fastMode".to_string(), Value::Bool(fast_mode));
    value_result(Value::Object(out))
}

fn op_steer_turn_plan(request: &Value) -> Result<Value, String> {
    let held_turn_id = field_str(request, "heldTurnId").filter(|text| !text.is_empty());
    let expected_turn_id = field_str(request, "expectedTurnId").unwrap_or("");
    let valid_held = held_turn_id.is_some_and(|turn| turn == expected_turn_id);
    let client_id = field_str(request, "clientId").filter(|id| is_uuid(id));
    let priority_now = !field_bool(request, "waitsForRunningTools");
    let mut out = Map::new();
    out.insert("error".to_string(), Value::Bool(!valid_held));
    out.insert(
        "clientUuid".to_string(),
        client_id.map_or(Value::Null, |id| Value::String(id.to_string())),
    );
    out.insert("priorityNow".to_string(), Value::Bool(priority_now));
    value_result(Value::Object(out))
}

fn op_interrupt_plan(request: &Value) -> Result<Value, String> {
    let held_present = field_bool(request, "heldPresent");
    let held_turn_id = field_str(request, "heldTurnId");
    let turn_id = field_str(request, "turnId");
    let held_truthy = held_turn_id.filter(|text| !text.is_empty());
    let call_interrupt = held_truthy.is_some() && (turn_id.is_none() || held_truthy == turn_id);
    let stopped = held_present && turn_id.is_some() && held_turn_id == turn_id;
    let response = if stopped || turn_id.is_none() {
        Value::Object(Map::new())
    } else {
        let mut out = Map::new();
        out.insert("turnActive".to_string(), Value::Bool(false));
        Value::Object(out)
    };
    let mut out = Map::new();
    out.insert("callInterrupt".to_string(), Value::Bool(call_interrupt));
    out.insert("response".to_string(), response);
    value_result(Value::Object(out))
}

fn op_map_daemon_failure(request: &Value) -> Result<Value, String> {
    let cause = request.get("cause");
    let record = cause.and_then(Value::as_object);
    let kind = record.and_then(|value| value.get("kind")).and_then(Value::as_str);
    let message = record.and_then(|value| value.get("message")).and_then(Value::as_str);
    let Some(record) = record else {
        let mut out = Map::new();
        out.insert("action".to_string(), Value::String("plain".to_string()));
        return value_result(Value::Object(out));
    };
    let (Some(kind), Some(message)) = (kind, message) else {
        let mut out = Map::new();
        out.insert("action".to_string(), Value::String("plain".to_string()));
        return value_result(Value::Object(out));
    };
    let method = field_str(request, "method").unwrap_or("");
    let data_value = match record.get("data_kind") {
        Some(Value::Null) | None => record.get("dataKind"),
        Some(value) => Some(value),
    };
    let data_text = data_value.and_then(Value::as_str);
    let mut out = Map::new();
    if kind == "timeout" {
        out.insert("action".to_string(), Value::String("timeout".to_string()));
        out.insert(
            "code".to_string(),
            Value::String(data_text.unwrap_or(method).to_string()),
        );
        return value_result(Value::Object(out));
    }
    if kind == "state" {
        let code = data_text.unwrap_or(message);
        if code == "turnActive" {
            out.insert("action".to_string(), Value::String("turnActive".to_string()));
        } else {
            out.insert("action".to_string(), Value::String("stateError".to_string()));
            out.insert("message".to_string(), Value::String(message.to_string()));
        }
        return value_result(Value::Object(out));
    }
    out.insert("action".to_string(), Value::String("redact".to_string()));
    out.insert("message".to_string(), Value::String(message.to_string()));
    value_result(Value::Object(out))
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn op_secret_variants(request: &Value) -> Result<Value, String> {
    let mut out: Vec<Value> = Vec::new();
    if let Some(values) = field_array(request, "values") {
        for item in values {
            let Some(value) = item.as_str() else {
                continue;
            };
            if utf16_len(value) >= 4 {
                out.push(Value::String(value.to_string()));
            }
            if let Ok(quoted) = serde_json::to_string(value) {
                let inner = &quoted[1..quoted.len().saturating_sub(1)];
                if utf16_len(inner) >= 4 {
                    out.push(Value::String(inner.to_string()));
                }
            }
        }
    }
    value_result(Value::Array(out))
}

fn op_plan_tool_outcome(request: &Value) -> Result<Value, String> {
    let result = request.get("result").and_then(Value::as_object);
    let entry = result
        .and_then(|record| record.get("answers"))
        .and_then(Value::as_object)
        .and_then(|answers| answers.get("question-0"))
        .and_then(Value::as_object);
    let chosen = entry
        .and_then(|value| value.get("answers"))
        .and_then(Value::as_array)
        .and_then(|values| values.iter().find_map(Value::as_str));
    let answer = chosen.map(js_trim).unwrap_or_default();
    let note = result
        .and_then(|record| record.get("note"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let approve = field_str(request, "approve").unwrap_or("");
    let stop = field_str(request, "stop").unwrap_or("");
    let plan_mode_off = field_str(request, "planModeOff").unwrap_or("");
    let plan_stopped = field_str(request, "planStopped").unwrap_or("");
    let plan_unanswered = field_str(request, "planUnanswered").unwrap_or("");
    let mut out = Map::new();
    if answer == approve {
        out.insert("action".to_string(), Value::String("allow".to_string()));
        out.insert("message".to_string(), Value::Null);
        out.insert("passthrough".to_string(), Value::Bool(false));
    } else if !answer.is_empty() && answer != stop {
        out.insert("action".to_string(), Value::String("deny".to_string()));
        out.insert(
            "message".to_string(),
            Value::String(format!("The user wants changes to the plan: {answer}")),
        );
        out.insert("passthrough".to_string(), Value::Bool(false));
    } else {
        let message = if !answer.is_empty() {
            plan_stopped.to_string()
        } else if !note.is_empty() {
            format!("{plan_mode_off} {note}")
        } else {
            plan_unanswered.to_string()
        };
        out.insert("action".to_string(), Value::String("deny".to_string()));
        out.insert("message".to_string(), Value::String(message));
        out.insert("passthrough".to_string(), Value::Bool(true));
    }
    value_result(Value::Object(out))
}

fn op_ask_questions_plan(request: &Value) -> Result<Value, String> {
    let raw: Vec<&Map<String, Value>> = request
        .get("questions")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_object).collect())
        .unwrap_or_default();
    let mut out = Vec::new();
    for (index, question) in raw.iter().enumerate() {
        let mut entry = Map::new();
        entry.insert("id".to_string(), Value::String(format!("question-{index}")));
        entry.insert(
            "header".to_string(),
            Value::String(
                question
                    .get("header")
                    .and_then(Value::as_str)
                    .unwrap_or("Question")
                    .to_string(),
            ),
        );
        entry.insert(
            "question".to_string(),
            Value::String(
                question
                    .get("question")
                    .and_then(Value::as_str)
                    .unwrap_or("Claude needs more information.")
                    .to_string(),
            ),
        );
        if let Some(options) = question.get("options").filter(|value| value.is_array()) {
            entry.insert("options".to_string(), options.clone());
        }
        if question.get("multiSelect") == Some(&Value::Bool(true)) {
            entry.insert("multiSelect".to_string(), Value::Bool(true));
        }
        out.push(Value::Object(entry));
    }
    value_result(Value::Array(out))
}

fn op_ask_answers_plan(request: &Value) -> Result<Value, String> {
    let result = request.get("result").and_then(Value::as_object);
    let response_answers = result
        .and_then(|record| record.get("answers"))
        .and_then(Value::as_object);
    let note = result
        .and_then(|record| record.get("note"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let mut answers = Map::new();
    if let Some(questions) = field_array(request, "questions") {
        for item in questions {
            let Some(question) = item.as_object() else {
                continue;
            };
            let id = question.get("id").and_then(Value::as_str).unwrap_or("");
            let text = question.get("question").and_then(Value::as_str).unwrap_or("");
            let values = response_answers
                .and_then(|map| map.get(id))
                .and_then(Value::as_object)
                .and_then(|entry| entry.get("answers"))
                .and_then(Value::as_array);
            let joined = values
                .map(|entries| {
                    entries
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            let answer = if joined.is_empty() {
                note.to_string()
            } else {
                joined
            };
            answers.insert(text.to_string(), Value::String(answer));
        }
    }
    value_result(Value::Object(answers))
}

fn op_elicitation_result_plan(request: &Value) -> Result<Value, String> {
    let result = request.get("result").and_then(Value::as_object);
    let action = result.and_then(|record| record.get("action")).and_then(Value::as_str);
    let mut out = Map::new();
    if action != Some("accept") {
        let name = if action == Some("decline") { "decline" } else { "cancel" };
        out.insert("action".to_string(), Value::String(name.to_string()));
        return value_result(Value::Object(out));
    }
    let mut content = Map::new();
    if let Some(answers) = result.and_then(|record| record.get("content")).and_then(Value::as_object) {
        for (id, value) in answers {
            let keep = value.is_string()
                || value.is_number()
                || value.is_boolean()
                || value.as_array().is_some_and(|items| items.iter().all(Value::is_string));
            if keep {
                content.insert(id.clone(), value.clone());
            }
        }
    }
    out.insert("action".to_string(), Value::String("accept".to_string()));
    out.insert("content".to_string(), Value::Object(content));
    value_result(Value::Object(out))
}

fn op_probe_args(_request: &Value) -> Result<Value, String> {
    let args = [
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
    ];
    value_result(Value::Array(
        args.iter().map(|text| Value::String((*text).to_string())).collect(),
    ))
}

fn op_elicitation_fields(request: &Value) -> Result<Value, String> {
    let source = request.get("request").and_then(Value::as_object);
    let text = |key: &str| -> Option<String> {
        source
            .and_then(|record| record.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let mut out = Map::new();
    out.insert(
        "serverName".to_string(),
        text("serverName").map_or(Value::Null, Value::String),
    );
    out.insert(
        "mode".to_string(),
        Value::String(text("mode").unwrap_or_else(|| "form".to_string())),
    );
    out.insert(
        "message".to_string(),
        Value::String(text("message").unwrap_or_default()),
    );
    out.insert("url".to_string(), text("url").map_or(Value::Null, Value::String));
    out.insert(
        "elicitationId".to_string(),
        text("elicitationId").map_or(Value::Null, Value::String),
    );
    value_result(Value::Object(out))
}

fn op_stdio_relay_spec(request: &Value) -> Result<Value, String> {
    let entry = request.get("entry").and_then(Value::as_object);
    let mut env = Map::new();
    if let Some(environment) = request.get("environment").and_then(Value::as_object) {
        for (key, value) in environment {
            if let Some(text) = value.as_str() {
                env.insert(key.clone(), Value::String(text.to_string()));
            }
        }
    }
    if let Some(entries) = entry
        .and_then(|record| record.get("env"))
        .and_then(Value::as_object)
    {
        for (key, value) in entries {
            if let Some(text) = value.as_str() {
                env.insert(key.clone(), Value::String(text.to_string()));
            }
        }
    }
    let default_cwd = field_str(request, "defaultCwd").unwrap_or("");
    let mut out = Map::new();
    if let Some(command) = entry.and_then(|record| record.get("command")) {
        out.insert("command".to_string(), command.clone());
    }
    let args: Vec<Value> = entry
        .and_then(|record| record.get("args"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(|text| Value::String(text.to_string()))
                .collect()
        })
        .unwrap_or_default();
    out.insert("args".to_string(), Value::Array(args));
    out.insert("env".to_string(), Value::Object(env));
    let cwd = entry
        .and_then(|record| record.get("cwd"))
        .and_then(Value::as_str)
        .unwrap_or(default_cwd);
    out.insert("cwd".to_string(), Value::String(cwd.to_string()));
    value_result(Value::Object(out))
}

fn op_daemon_start_params(request: &Value) -> Result<Value, String> {
    let mut out = Map::new();
    if let Some(command) = request.get("command") {
        out.insert("command".to_string(), command.clone());
    }
    if let Some(args) = request.get("args") {
        out.insert("args".to_string(), args.clone());
    }
    out.insert(
        "cwd".to_string(),
        Value::String(field_str(request, "cwd").unwrap_or("").to_string()),
    );
    let mut env = Map::new();
    if let Some(entries) = request.get("env").and_then(Value::as_object) {
        for (key, value) in entries {
            if let Some(text) = value.as_str() {
                env.insert(key.clone(), Value::String(text.to_string()));
            }
        }
    }
    out.insert("env".to_string(), Value::Object(env));
    value_result(Value::Object(out))
}

fn op_is_state_uuid(request: &Value) -> Result<Value, String> {
    let value = field_str(request, "value").unwrap_or("");
    value_result(Value::Bool(is_uuid(value)))
}

fn op_is_state_tool_result(request: &Value) -> Result<Value, String> {
    let ok = match request.get("value").and_then(Value::as_object) {
        Some(record) => {
            let success = record.get("success").is_some_and(Value::is_boolean);
            let items_ok = record
                .get("contentItems")
                .and_then(Value::as_array)
                .is_some_and(|items| {
                    items.iter().all(|item| {
                        let Some(entry) = item.as_object() else {
                            return false;
                        };
                        let item_type = entry.get("type").and_then(Value::as_str).unwrap_or("");
                        (item_type == "inputText" && entry.get("text").is_some_and(Value::is_string))
                            || (item_type == "inputImage" && entry.get("imageUrl").is_some_and(Value::is_string))
                    })
                });
            success && items_ok
        }
        None => false,
    };
    value_result(Value::Bool(ok))
}

pub(crate) fn run(op: &str, request: &Value) -> Result<Value, String> {
    match op {
        "isStateUuid" => op_is_state_uuid(request),
        "isStateToolResult" => op_is_state_tool_result(request),
        "stateEnvironment" => op_state_environment(request),
        "stateLaunchArgs" => op_state_launch_args(request),
        "stateSdkModel" => op_state_sdk_model(request),
        "stateEffortPlan" => op_state_effort_plan(request),
        "listModelsPlan" => op_list_models_plan(request),
        "usagePlan" => op_usage_plan(request),
        "authStatusPlan" => op_auth_status_plan(request),
        "accountResponse" => op_account_response(request),
        "promptImageUrl" => op_prompt_image_url(request),
        "localImageMime" => op_local_image_mime(request),
        "turnPlan" => op_turn_plan(request),
        "steerTurnPlan" => op_steer_turn_plan(request),
        "interruptPlan" => op_interrupt_plan(request),
        "mapDaemonFailure" => op_map_daemon_failure(request),
        "secretVariants" => op_secret_variants(request),
        "planToolOutcome" => op_plan_tool_outcome(request),
        "askQuestionsPlan" => op_ask_questions_plan(request),
        "askAnswersPlan" => op_ask_answers_plan(request),
        "elicitationResultPlan" => op_elicitation_result_plan(request),
        "elicitationFields" => op_elicitation_fields(request),
        "probeArgs" => op_probe_args(request),
        "stdioRelaySpec" => op_stdio_relay_spec(request),
        "daemonStartParams" => op_daemon_start_params(request),
        _ => Err("invalidRequest".to_string()),
    }
}
