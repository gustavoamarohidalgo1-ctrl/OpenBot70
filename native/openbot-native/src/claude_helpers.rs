use serde_json::{Map, Value};
use std::ffi::{CStr, CString};
use std::os::raw::c_char;

mod activity;
mod stream;

fn field_str<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}


fn field_bool(value: &Value, key: &str) -> Option<bool> {
    value.get(key).and_then(Value::as_bool)
}


fn field_opt_str<'a>(value: &'a Value, key: &str) -> Option<Option<&'a str>> {
    match value.get(key) {
        Some(Value::Null) => Some(None),
        Some(other) => other.as_str().map(Some),
        None => None,
    }
}


fn field_str_array(value: &Value, key: &str) -> Option<Vec<String>> {
    let items = value.get(key)?.as_array()?;
    let mut result = Vec::with_capacity(items.len());
    for item in items {
        result.push(item.as_str()?.to_string());
    }
    Some(result)
}


fn normalize_model(model: &str, default_model: &str) -> String {
    if model.starts_with("claude-") {
        model.to_string()
    } else {
        default_model.to_string()
    }
}


fn normalize_effort(effort: &str) -> String {
    if matches!(effort, "low" | "medium" | "high" | "xhigh" | "max") {
        effort.to_string()
    } else {
        "high".to_string()
    }
}


fn is_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (index, byte) in bytes.iter().enumerate() {
        let valid = match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            14 => matches!(byte, b'1'..=b'8'),
            19 => matches!(byte, b'8' | b'9' | b'a' | b'b' | b'A' | b'B'),
            _ => byte.is_ascii_hexdigit(),
        };
        if !valid {
            return false;
        }
    }
    true
}


fn parse_int_prefix(text: &str) -> Option<i64> {
    let trimmed = text.trim_start();
    let mut chars = trimmed.chars().peekable();
    let mut negative = false;
    if chars.peek() == Some(&'+') || chars.peek() == Some(&'-') {
        negative = chars.next() == Some('-');
    }
    let mut value: i64 = 0;
    let mut seen = false;
    for character in chars {
        match character.to_digit(10) {
            Some(digit) => {
                seen = true;
                value = value * 10 + digit as i64;
            }
            None => break,
        }
    }
    if seen {
        Some(if negative { -value } else { value })
    } else {
        None
    }
}

fn auto_tool_search(value: Option<&str>) -> bool {
    let Some(value) = value else {
        return false;
    };
    if value == "auto" {
        return true;
    }
    let Some(rest) = value.strip_prefix("auto:") else {
        return false;
    };
    match parse_int_prefix(rest) {
        None => true,
        Some(percent) => percent > 0 && percent < 100,
    }
}

fn join_path(base: &str, suffix: &str) -> String {
    if base.is_empty() {
        suffix.to_string()
    } else if base.ends_with('/') {
        format!("{base}{suffix}")
    } else {
        format!("{base}/{suffix}")
    }
}

fn workspace_excludes(cwd: &str, file_names: &[String]) -> Vec<String> {
    file_names
        .iter()
        .map(|name| {
            join_path(cwd, name)
                .chars()
                .map(|character| {
                    if matches!(character, '*' | '?' | '[' | ']' | '{' | '}' | '(' | ')' | '!') {
                        '?'
                    } else {
                        character
                    }
                })
                .collect()
        })
        .collect()
}

fn custom_api_host(base_url: Option<&str>) -> String {
    let Some(raw) = base_url else {
        return String::new();
    };
    let trimmed = raw.trim();
    let Some(rest) = trimmed.split_once("://").map(|(_, rest)| rest) else {
        return String::new();
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let without_user = match authority.rsplit_once('@') {
        Some((_, host)) => host,
        None => authority,
    };
    let host = if without_user.starts_with('[') {
        match without_user.find(']') {
            Some(end) => &without_user[..=end],
            None => without_user,
        }
    } else {
        without_user.split(':').next().unwrap_or("")
    };
    if host.is_empty() || host == "api.anthropic.com" {
        String::new()
    } else {
        host.to_string()
    }
}

fn ended_on_advisor(subtype: &str, errors: &[String]) -> bool {
    subtype != "success"
        && !errors.is_empty()
        && errors.iter().all(|error| error == "[ede_diagnostic] result_type=assistant last_content_type=advisor_tool_result stop_reason=end_turn")
}

fn taken_ids(listed: &[String], single: Option<&str>) -> Vec<String> {
    if !listed.is_empty() {
        return listed.to_vec();
    }
    match single {
        Some(value) => vec![value.to_string()],
        None => Vec::new(),
    }
}

fn string_result(value: String) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(value));
    Ok(Value::Object(result))
}

fn bool_result(value: bool) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Bool(value));
    Ok(Value::Object(result))
}

fn array_result(value: Vec<String>) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert(
        "value".to_string(),
        Value::Array(value.into_iter().map(Value::String).collect()),
    );
    Ok(Value::Object(result))
}

fn number_result(value: f64) -> Result<Value, String> {
    let number = serde_json::Number::from_f64(value).ok_or_else(|| "invalidRequest".to_string())?;
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Number(number));
    Ok(Value::Object(result))
}

fn field_number(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64)
}

fn background_task(task: &Value, limit: f64) -> Option<Value> {
    let record = task.as_object()?;
    let task_id = record.get("task_id")?.as_str()?;
    let description_raw = record.get("description").and_then(Value::as_str).unwrap_or("");
    let description = description_raw.split_whitespace().collect::<Vec<&str>>().join(" ");
    let take = if limit <= 0.0 { 0usize } else { limit as usize };
    let trimmed: String = description.chars().take(take).collect();
    let task_type = record.get("task_type").and_then(Value::as_str).unwrap_or("");
    Some(serde_json::json!({
        "id": task_id,
        "type": task_type,
        "description": trimmed,
    }))
}

fn step_target_json(name: &str, input: &Value, limit: f64) -> String {
    let empty = serde_json::Map::new();
    let record = input.as_object().unwrap_or(&empty);
    let text = |key: &str| -> Option<String> {
        let value = record.get(key)?.as_str()?;
        let take = if limit <= 0.0 { 0usize } else { limit as usize };
        let units: Vec<u16> = value.encode_utf16().take(take).collect();
        Some(String::from_utf16_lossy(&units).to_string())
    };
    let mut result = serde_json::Map::new();
    let mut add = |key: &str, value: Option<String>| {
        if let Some(value) = value
            && !value.is_empty() {
                result.insert(key.to_string(), Value::String(value));
            }
    };
    if name == "Read" {
        add("path", text("file_path"));
    }
    if name == "Grep" || name == "Glob" {
        add("pattern", text("pattern"));
    }
    if name == "WebSearch" {
        add("query", text("query"));
    }
    if name == "WebFetch" {
        add("url", text("url"));
    }
    Value::Object(result).to_string()
}

fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

fn find_word_bounded(haystack: &str, needle: &str) -> Option<usize> {
    let mut offset = 0usize;
    while let Some(pos) = haystack[offset..].find(needle) {
        let start = offset + pos;
        let end = start + needle.len();
        let before_ok = haystack[..start]
            .chars()
            .next_back()
            .is_none_or(|ch| !is_word_char(ch));
        let after_ok = haystack[end..]
            .chars()
            .next()
            .is_none_or(|ch| !is_word_char(ch));
        if before_ok && after_ok {
            return Some(start);
        }
        offset = start + needle.len().max(1);
    }
    None
}

fn has_dot_separated_phrases(lower: &str, left: &str, right: &str) -> bool {
    let mut offset = 0usize;
    while let Some(pos) = find_word_bounded(&lower[offset..], left) {
        let after_left = &lower[offset + pos + left.len()..];
        let trimmed = after_left.trim_start();
        if let Some(after_dot) = trimmed.strip_prefix('·') {
            let after_dot = after_dot.trim_start();
            if let Some(rest) = after_dot.strip_prefix(right)
                && rest.chars().next().is_none_or(|ch| !is_word_char(ch))
            {
                return true;
            }
        }
        offset += pos + left.len();
    }
    false
}

fn has_403_cloudflare_block(lower: &str) -> bool {
    let Some(pos) = find_word_bounded(lower, "403") else {
        return false;
    };
    let tail = &lower[pos + 3..];
    [
        "attention required | cloudflare",
        "attention required! | cloudflare",
        "sorry, you have been blocked",
        "cf-browser-verification",
        "__cf_chl",
        "cdn-cgi/challenge-platform",
    ]
    .iter()
    .any(|marker| tail.contains(marker))
}

fn has_sandbox_unavailable(text: &str) -> bool {
    let prefix = "Sandbox required but unavailable: ";
    let suffix = " Set sandbox.failIfUnavailable=false";
    let Some(start) = text.find(prefix) else {
        return false;
    };
    let rest = &text[start + prefix.len()..];
    let Some(end) = rest.find(suffix) else {
        return false;
    };
    end > 0
}

fn turn_error_code(text: &str, api_key: bool, claude_account: bool, open_bot_key: bool, sign_in_refused: bool) -> &'static str {
    let lower = text.to_lowercase();
    if !open_bot_key && has_dot_separated_phrases(&lower, "invalid api key", "fix external api key") {
        return "externalKey";
    }
    let credit_positive = find_word_bounded(&lower, "credit balance is too low").is_some()
        || find_word_bounded(&lower, "credit balance too low").is_some();
    if api_key && credit_positive {
        return "apiKeyNoCredit";
    }
    if claude_account && credit_positive {
        return "accountNoCredit";
    }
    if has_403_cloudflare_block(&lower) {
        return "blocked";
    }
    if !api_key && (has_dot_separated_phrases(&lower, "not logged in", "please run /login") || (claude_account && sign_in_refused)) {
        return "signInExpired";
    }
    if has_sandbox_unavailable(text) {
        return "noSandbox";
    }
    "raw"
}

fn tool_results_json(message: &Value) -> String {
    let Some(record) = message.as_object() else {
        return "[]".to_string();
    };
    let Some(content) = record.get("content").and_then(Value::as_array) else {
        return "[]".to_string();
    };
    let mut result: Vec<Value> = Vec::new();
    for block in content {
        let Some(block_record) = block.as_object() else {
            continue;
        };
        if block_record.get("type").and_then(Value::as_str) != Some("tool_result") {
            continue;
        }
        let Some(id) = block_record.get("tool_use_id").and_then(Value::as_str) else {
            continue;
        };
        if id.is_empty() {
            continue;
        }
        let text = match block_record.get("content") {
            Some(Value::String(value)) => value.clone(),
            Some(Value::Array(parts)) => parts
                .iter()
                .filter_map(|part| part.as_object())
                .map(|part| part.get("text").and_then(Value::as_str).unwrap_or(""))
                .collect::<Vec<&str>>()
                .join("\n"),
            _ => String::new(),
        };
        result.push(serde_json::json!({
            "id": id,
            "text": text,
            "isError": block_record.get("is_error").and_then(Value::as_bool) == Some(true),
        }));
    }
    Value::Array(result).to_string()
}

fn sign_in_settings(parsed: &serde_json::Map<String, Value>) -> serde_json::Map<String, Value> {
    let mut result = serde_json::Map::new();
    let string_setting = |key: &str| -> Option<String> {
        parsed.get(key).and_then(Value::as_str).filter(|value| !value.is_empty()).map(|value| value.to_string())
    };
    for key in ["apiKeyHelper", "proxyAuthHelper", "awsCredentialExport", "awsAuthRefresh", "gcpAuthRefresh"] {
        if let Some(value) = string_setting(key) {
            result.insert(key.to_string(), Value::String(value));
        }
    }
    if let Some(method) = parsed.get("forceLoginMethod").and_then(Value::as_str)
        && matches!(method, "claudeai" | "console" | "gateway") {
            result.insert("forceLoginMethod".to_string(), Value::String(method.to_string()));
        }
    let org_uuid_ok = match parsed.get("forceLoginOrgUUID") {
        Some(Value::String(_)) => true,
        Some(Value::Array(items)) => items.iter().all(|item| item.is_string()),
        _ => false,
    };
    if org_uuid_ok
        && let Some(value) = parsed.get("forceLoginOrgUUID") {
            result.insert("forceLoginOrgUUID".to_string(), value.clone());
        }
    if let Some(env) = parsed.get("env").and_then(Value::as_object) {
        let kept: serde_json::Map<String, Value> = env
            .iter()
            .filter(|(_, value)| value.is_string())
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        if !kept.is_empty() {
            result.insert("env".to_string(), Value::Object(kept));
        }
    }
    result
}

fn turn_model_usage_json(requests: &[Value]) -> String {
    const FIELDS: [(&str, &str); 4] = [
        ("inputTokens", "input_tokens"),
        ("cacheReadInputTokens", "cache_read_input_tokens"),
        ("cacheCreationInputTokens", "cache_creation_input_tokens"),
        ("outputTokens", "output_tokens"),
    ];
    let mut models = serde_json::Map::new();
    for entry in requests {
        let Some(record) = entry.as_object() else {
            continue;
        };
        let model = record.get("model").and_then(Value::as_str).unwrap_or("").to_string();
        let Some(usage) = record.get("usage").and_then(Value::as_object) else {
            continue;
        };
        let mut total = models
            .get(&model)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_else(|| {
                let mut fresh = serde_json::Map::new();
                for (key, _) in FIELDS {
                    fresh.insert(key.to_string(), Value::from(0));
                }
                fresh.insert("requests".to_string(), Value::Array(Vec::new()));
                fresh
            });
        let mut request_counts = serde_json::Map::new();
        for (key, field) in FIELDS {
            let raw = usage.get(field);
            let value_number = match raw {
                None | Some(Value::Null) => Some(0.0),
                Some(Value::Number(number)) => number.as_f64(),
                Some(_) => None,
            };
            let is_number = matches!(raw, None | Some(Value::Null)) || raw.is_some_and(Value::is_number);
            let request_value = if is_number { value_number.map(Value::from) } else { None };
            request_counts.insert(key.to_string(), request_value.clone().unwrap_or(Value::Null));
            let current = total.get(key).and_then(Value::as_f64);
            let next = match (value_number, current) {
                (Some(value), Some(sum)) if is_number => Some(Value::from(sum + value)),
                _ => None,
            };
            total.insert(key.to_string(), next.unwrap_or(Value::Null));
        }
        let mut request_list = total
            .get("requests")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        request_list.push(Value::Object(request_counts));
        total.insert("requests".to_string(), Value::Array(request_list));
        models.insert(model, Value::Object(total));
    }
    Value::Object(models).to_string()
}

fn thread_config_json(request: &Value) -> String {
    let opt_string = |key: &str| request.get(key).and_then(Value::as_str).map(|text| text.to_string());
    let bool_or = |key: &str| request.get(key).and_then(Value::as_bool).unwrap_or(false);
    let string_array = |key: &str| -> Vec<String> {
        request
            .get(key)
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(|item| item.as_str().map(|text| text.to_string())).collect())
            .unwrap_or_default()
    };
    let cwd = opt_string("cwd").unwrap_or_default();
    let mut directories: Vec<String> = Vec::new();
    for dir in std::iter::once(cwd.clone()).chain(string_array("roots")) {
        if !directories.iter().any(|known| known == &dir) {
            directories.push(dir);
        }
    }
    let mut result = serde_json::Map::new();
    result.insert("cwd".to_string(), Value::String(cwd));
    if let Some(model) = opt_string("model") {
        result.insert("model".to_string(), Value::String(model));
    }
    if let Some(effort) = opt_string("effort") {
        result.insert("effort".to_string(), Value::String(effort));
    }
    result.insert(
        "developerInstructions".to_string(),
        Value::String(opt_string("developerInstructions").unwrap_or_default()),
    );
    result.insert(
        "additionalDirectories".to_string(),
        Value::Array(directories.into_iter().map(Value::String).collect()),
    );
    result.insert("persistSession".to_string(), Value::Bool(bool_or("persistSession")));
    result.insert("shortPromptCache".to_string(), Value::Bool(bool_or("shortPromptCache")));
    result.insert("profileGeneration".to_string(), Value::Bool(bool_or("profileGeneration")));
    result.insert("outputSchema".to_string(), request.get("outputSchema").cloned().unwrap_or(Value::Null));
    result.insert("computerUse".to_string(), Value::Bool(bool_or("computerUse")));
    result.insert("channelTools".to_string(), Value::Bool(bool_or("channelTools")));
    result.insert("workspaceOnly".to_string(), Value::Bool(bool_or("workspaceOnly")));
    result.insert(
        "excludedFolders".to_string(),
        Value::Array(string_array("excludedFolders").into_iter().map(Value::String).collect()),
    );
    result.insert(
        "writeAreas".to_string(),
        Value::Array(string_array("writeAreas").into_iter().map(Value::String).collect()),
    );
    result.insert("excludedInstructionFiles".to_string(), Value::Array(string_array("excludedInstructionFiles").into_iter().map(Value::String).collect()));
    result.insert("agentId".to_string(), request.get("agentId").cloned().unwrap_or(Value::Null));
    Value::Object(result).to_string()
}

fn cd_text_of(record: &Map<String, Value>, key: &str) -> String {
    record.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn cd_days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let adjusted_year = if month <= 2 { year - 1 } else { year };
    let era = if adjusted_year >= 0 { adjusted_year } else { adjusted_year - 399 } / 400;
    let year_of_era = adjusted_year - era * 400;
    let month_prime = (month + 9) % 12;
    let day_of_year = (153 * month_prime + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146097 + day_of_era - 719468
}

fn cd_parse_iso_ms(text: &str) -> Option<i64> {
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
    if bytes.get(4) != Some(&b'-') || bytes.get(7) != Some(&b'-') || bytes.get(10) != Some(&b'T') || bytes.get(13) != Some(&b':') || bytes.get(16) != Some(&b':') {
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
    let days = cd_days_from_civil(year, month, day);
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis - offset_ms)
}

fn cd_to_signal(request: &Value) -> Result<Value, String> {
    let value = field_str(request, "value").unwrap_or("");
    let signals = ["SIGHUP", "SIGINT", "SIGQUIT", "SIGABRT", "SIGKILL", "SIGTERM", "SIGUSR1", "SIGUSR2"];
    if signals.contains(&value) {
        string_result(value.to_string())
    } else {
        string_result("null".to_string())
    }
}

fn cd_is_state_uuid(request: &Value) -> Result<Value, String> {
    let value = field_str(request, "value").unwrap_or("");
    let bytes = value.as_bytes();
    let hex_digit = |byte: u8| byte.is_ascii_hexdigit();
    let check = bytes.len() == 36
        && bytes.get(8) == Some(&b'-')
        && bytes.get(13) == Some(&b'-')
        && bytes.get(18) == Some(&b'-')
        && bytes.get(23) == Some(&b'-')
        && (1..=8).contains(&bytes[14])
        && b"89abAB".contains(&bytes[19]);
    let groups_ok = check
        && bytes.iter().enumerate().all(|(index, byte)| {
            matches!(index, 8 | 13 | 18 | 23) || hex_digit(*byte)
        });
    string_result(if groups_ok { "true".to_string() } else { "false".to_string() })
}

fn cd_normalize_state_model(request: &Value) -> Result<Value, String> {
    let model = field_str(request, "model").unwrap_or("");
    if model.starts_with("claude-") {
        string_result(model.to_string())
    } else {
        string_result(field_str(request, "fallback").unwrap_or("").to_string())
    }
}

fn cd_normalize_state_effort(request: &Value) -> Result<Value, String> {
    let efforts = field_str_array(request, "efforts").unwrap_or_default();
    match field_str(request, "effort") {
        None => string_result("null".to_string()),
        Some("") => string_result("null".to_string()),
        Some(effort) => {
            if efforts.iter().any(|level| level == effort) {
                string_result(effort.to_string())
            } else {
                string_result("high".to_string())
            }
        }
    }
}

fn cd_parse_state_auth_status(request: &Value) -> Result<Value, String> {
    let Some(stdout) = field_str(request, "stdout") else {
        return string_result("null".to_string());
    };
    let parsed: Value = match serde_json::from_str(stdout) {
        Ok(value) => value,
        Err(_) => return string_result("null".to_string()),
    };
    let logged_in = parsed
        .as_object()
        .and_then(|record| record.get("loggedIn"))
        .is_some_and(Value::is_boolean);
    if parsed.is_object() && logged_in {
        string_result(parsed.to_string())
    } else {
        string_result("null".to_string())
    }
}

fn cd_state_usage_window(value: &Value, window_duration_mins: i64) -> Option<Value> {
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
    let resets_at = match reset_text.and_then(cd_parse_iso_ms) {
        Some(ms) => serde_json::Number::from_f64(ms as f64 / 1000.0).map_or(Value::Null, Value::Number),
        None => Value::Null,
    };
    let mut out = Map::new();
    out.insert("usedPercent".to_string(), used_percent);
    out.insert("windowDurationMins".to_string(), Value::from(window_duration_mins));
    out.insert("resetsAt".to_string(), resets_at);
    Some(Value::Object(out))
}

fn cd_op_state_usage_window(request: &Value) -> Result<Value, String> {
    let value = request.get("value").cloned().unwrap_or(Value::Null);
    let mins = request.get("windowDurationMins").and_then(Value::as_i64).unwrap_or(0);
    match cd_state_usage_window(&value, mins) {
        Some(window) => string_result(window.to_string()),
        None => string_result("null".to_string()),
    }
}

fn cd_op_state_rate_limits(request: &Value) -> Result<Value, String> {
    let value = request.get("value").cloned().unwrap_or(Value::Null);
    let model = field_str(request, "model").unwrap_or("");
    let now_seconds = request.get("nowSeconds").and_then(Value::as_f64).unwrap_or(0.0);
    let empty = || -> Result<Value, String> {
        string_result(
            serde_json::json!({ "rateLimits": Value::Null, "rateLimitsByLimitId": Value::Null }).to_string(),
        )
    };
    let Some(record) = value.as_object() else {
        return empty();
    };
    if record.get("rate_limits_available") != Some(&Value::Bool(true)) {
        return empty();
    }
    let Some(limits) = record.get("rate_limits").and_then(Value::as_object) else {
        return empty();
    };
    let primary = limits.get("five_hour").map_or(Value::Null, |entry| {
        cd_state_usage_window(entry, 300).unwrap_or(Value::Null)
    });
    let is_sonnet = model.to_lowercase().contains("sonnet");
    let weekly_keys: &[&str] = if is_sonnet {
        &["seven_day_sonnet", "seven_day"]
    } else {
        &["seven_day"]
    };
    let mut secondary = Value::Null;
    for key in weekly_keys {
        let candidate = limits
            .get(*key)
            .map_or(Value::Null, |entry| cd_state_usage_window(entry, 10_080).unwrap_or(Value::Null));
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
    string_result(Value::Object(out).to_string())
}

fn cd_op_is_state_tool_result(request: &Value) -> Result<Value, String> {
    let value = request.get("value").cloned().unwrap_or(Value::Null);
    let ok = match value.as_object() {
        Some(record) => {
            record.get("success").is_some_and(Value::is_boolean)
                && record.get("contentItems").and_then(Value::as_array).is_some_and(|items| {
                    items.iter().all(|item| {
                        let Some(entry) = item.as_object() else {
                            return false;
                        };
                        let item_type = cd_text_of(entry, "type");
                        (item_type == "inputText" && entry.get("text").is_some_and(Value::is_string))
                            || (item_type == "inputImage"
                                && entry.get("imageUrl").is_some_and(Value::is_string))
                    })
                })
        }
        None => false,
    };
    string_result(if ok { "true".to_string() } else { "false".to_string() })
}

fn cl_string_result(text: String) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(text));
    Ok(Value::Object(result))
}

fn cl_flag(record: &Map<String, Value>, key: &str) -> bool {
    record.get(key) == Some(&Value::Bool(true))
}

fn cl_op_lost_background_work(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    if cl_flag(&record, "hasActiveTurn") || !cl_flag(&record, "persistSession") || cl_flag(&record, "profileGeneration") {
        return cl_string_result("null".to_string());
    }
    let roster = record.get("backgroundRoster").and_then(Value::as_array).cloned().unwrap_or_default();
    let unreported = record.get("unreportedTasks").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut tasks: Vec<Value> = roster.clone();
    for task in &unreported {
        let id = task.as_object().and_then(|entry| entry.get("id")).and_then(Value::as_str).unwrap_or("");
        let already = roster.iter().any(|entry| {
            entry.as_object().and_then(|record| record.get("id")).and_then(Value::as_str) == Some(id)
        });
        if !already {
            tasks.push(task.clone());
        }
    }
    if tasks.is_empty() {
        return cl_string_result("null".to_string());
    }
    let mut origins: Vec<Value> = record
        .get("endedTaskTurns")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if let Some(Value::Array(pairs)) = record.get("taskTurns") {
        for task in &tasks {
            let task_id = task
                .as_object()
                .and_then(|entry| entry.get("id"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let origin = pairs.iter().find_map(|pair| {
                let pair_record = pair.as_object()?;
                if pair_record.get("taskId").and_then(Value::as_str) == Some(task_id) {
                    pair_record.get("origin").and_then(Value::as_str).map(|text| text.to_string())
                } else {
                    None
                }
            });
            if let Some(origin) = origin {
                origins.push(Value::String(origin));
            }
        }
    }
    let mut out = Map::new();
    out.insert("tasks".to_string(), Value::Array(tasks));
    out.insert("origins".to_string(), Value::Array(origins));
    cl_string_result(Value::Object(out).to_string())
}

fn cl_op_lost_background_work_note(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let tag = record.get("tag").and_then(Value::as_str).unwrap_or("");
    let language_line = record.get("languageLine").and_then(Value::as_str).unwrap_or("");
    let lines = record.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut items: Vec<String> = vec![
        format!("<{}>", tag),
        "OpenBot note, not a message from the user. Your Claude Code process exited unexpectedly while this chat was idle. This background work stopped, or it ended but its result did not reach you, and it does not report back on its own:".to_string(),
    ];
    for line in &lines {
        items.push(line.as_str().unwrap_or("").to_string());
    }
    items.push("Tell the user in one short line what stopped. Then resume or restart only the work that the user's request still needs, and wait for its result. A step possibly finished before the stop: check its result before you do it again. This note does not approve a risky action.".to_string());
    items.push(language_line.to_string());
    items.push(format!("</{}>", tag));
    cl_string_result(items.join("\n"))
}

fn cl_op_message_text(request: &Value) -> Result<Value, String> {
    let message = request.get("message").and_then(Value::as_object).cloned().unwrap_or_default();
    match message.get("content") {
        Some(Value::String(text)) => cl_string_result(text.clone()),
        Some(Value::Array(items)) => {
            let flags = request.get("contextFlags").and_then(Value::as_array).cloned().unwrap_or_default();
            let role_is_user = message.get("role").and_then(Value::as_str) == Some("user");
            let mut texts: Vec<String> = Vec::new();
            let mut record_index = 0usize;
            for item in items {
                let Some(block) = item.as_object() else {
                    continue;
                };
                let flag = flags.get(record_index).and_then(Value::as_bool) == Some(true);
                record_index += 1;
                if block.get("type").and_then(Value::as_str) == Some("text")
                    && let Some(text) = block.get("text").and_then(Value::as_str)
                        && !(role_is_user && flag) {
                            texts.push(text.to_string());
                        }
            }
            cl_string_result(texts.join("\n"))
        }
        _ => cl_string_result(String::new()),
    }
}

fn cl_op_dynamic_content(request: &Value) -> Result<Value, String> {
    let value = request.get("value").and_then(Value::as_object).cloned().unwrap_or_default();
    let value_type = value.get("type").and_then(Value::as_str).unwrap_or("");
    if value_type == "inputText"
        && let Some(text) = value.get("text").and_then(Value::as_str) {
            let mut entry = Map::new();
            entry.insert("type".to_string(), Value::String("text".to_string()));
            entry.insert("text".to_string(), Value::String(text.to_string()));
            return cl_string_result(Value::Array(vec![Value::Object(entry)]).to_string());
        }
    if value_type == "inputImage"
        && let Some(image_url) = value.get("imageUrl").and_then(Value::as_str)
            && let Some(rest) = image_url.strip_prefix("data:")
                && let Some((mime, data)) = rest.split_once(";base64,")
                    && !mime.is_empty() {
                        let mut entry = Map::new();
                        entry.insert("type".to_string(), Value::String("image".to_string()));
                        entry.insert("mimeType".to_string(), Value::String(mime.to_string()));
                        entry.insert("data".to_string(), Value::String(data.to_string()));
                        return cl_string_result(Value::Array(vec![Value::Object(entry)]).to_string());
                    }
    cl_string_result("[]".to_string())
}

fn cl_op_is_other_turn_result(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let taken: Vec<String> = match record.get("taken") {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
        _ => Vec::new(),
    };
    if !taken.is_empty() {
        let ids: Vec<String> = match record.get("messageIds") {
            Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
            _ => Vec::new(),
        };
        let any = taken.iter().any(|id| ids.contains(id));
        return cl_string_result(if any { "false".to_string() } else { "true".to_string() });
    }
    let matched = record.get("originKind").and_then(Value::as_str) == Some("task-notification")
        && record.get("numTurns").and_then(Value::as_i64) == Some(0)
        && record.get("subtype").and_then(Value::as_str) == Some("success")
        && record.get("isError") != Some(&Value::Bool(true))
        && record.get("hasResult") != Some(&Value::Bool(true));
    cl_string_result(if matched { "true".to_string() } else { "false".to_string() })
}

fn cl_op_dropped_claude_mcp_servers(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let now = record.get("now").and_then(Value::as_i64).unwrap_or(0);
    let first_delay = record.get("firstDelay").and_then(Value::as_i64).unwrap_or(60_000);
    let max_delay = record.get("maxDelay").and_then(Value::as_i64).unwrap_or(1_800_000);
    let servers: Vec<String> = match record.get("servers") {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
        _ => Vec::new(),
    };
    let mut retries: Vec<(String, i64, i64)> = match record.get("retries") {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_object)
            .map(|entry| {
                (
                    entry.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                    entry.get("at").and_then(Value::as_i64).unwrap_or(0),
                    entry.get("delay").and_then(Value::as_i64).unwrap_or(0),
                )
            })
            .collect(),
        _ => Vec::new(),
    };
    let rows = record.get("rows").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut names: Vec<Value> = Vec::new();
    for row in &rows {
        let Some(entry) = row.as_object() else {
            continue;
        };
        let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
        if name.is_empty() || !servers.iter().any(|known| known == name) {
            continue;
        }
        let status = entry.get("status").and_then(Value::as_str).unwrap_or("");
        if status == "connected" {
            retries.retain(|(known, _, _)| known != name);
        }
        if status != "failed" && status != "needs-auth" {
            continue;
        }
        let retry = retries.iter().find(|(known, _, _)| known == name).map(|(_, at, delay)| (name, *at, *delay));
        if let Some((_, at, _)) = retry
            && now < at {
                continue;
            }
        let delay = match retry {
            Some((_, _, delay)) => (delay * 2).min(max_delay),
            None => first_delay,
        };
        match retries.iter_mut().find(|(known, _, _)| known == name) {
            Some((_, at, retry_delay)) => {
                *at = now + delay;
                *retry_delay = delay;
            }
            None => retries.push((name.to_string(), now + delay, delay)),
        }
        names.push(Value::String(name.to_string()));
    }
    let retry_values: Vec<Value> = retries
        .iter()
        .map(|(name, at, delay)| {
            let mut entry = Map::new();
            entry.insert("name".to_string(), Value::String(name.clone()));
            entry.insert("at".to_string(), Value::from(*at));
            entry.insert("delay".to_string(), Value::from(*delay));
            Value::Object(entry)
        })
        .collect();
    let mut out = Map::new();
    out.insert("names".to_string(), Value::Array(names));
    out.insert("retries".to_string(), Value::Array(retry_values));
    cl_string_result(Value::Object(out).to_string())
}

fn ch2_op_thread_config_key(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let mut fields = record.get("config").and_then(Value::as_object).cloned().unwrap_or_default();
    let with_model = record.get("withModel") == Some(&Value::Bool(true));
    fields.insert(
        "model".to_string(),
        if with_model {
            fields.get("model").cloned().unwrap_or(Value::Null)
        } else {
            Value::Null
        },
    );
    fields.insert(
        "effort".to_string(),
        if with_model {
            fields.get("effort").cloned().unwrap_or(Value::Null)
        } else {
            Value::Null
        },
    );
    let mut entries: Vec<(String, Value)> = fields.into_iter().collect();
    entries.sort_by(|left, right| {
        if left.0 < right.0 {
            std::cmp::Ordering::Less
        } else {
            std::cmp::Ordering::Greater
        }
    });
    let rendered: Vec<Value> = entries
        .into_iter()
        .map(|(key, value)| Value::Array(vec![Value::String(key), value]))
        .collect();
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(Value::Array(rendered).to_string()));
    Ok(Value::Object(result))
}

fn ch2_op_message_tool_calls(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let Some(message) = record.get("message").and_then(Value::as_object) else {
        let mut result = Map::new();
        result.insert("value".to_string(), Value::String("[]".to_string()));
        return Ok(Value::Object(result));
    };
    let content = message.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut calls: Vec<Value> = Vec::new();
    for block in &content {
        let Some(entry) = block.as_object() else {
            continue;
        };
        let id = entry.get("id").and_then(Value::as_str).unwrap_or("");
        let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
        if entry.get("type").and_then(Value::as_str) == Some("tool_use") && !id.is_empty() && !name.is_empty() {
            let mut call = Map::new();
            call.insert("id".to_string(), Value::String(id.to_string()));
            call.insert("name".to_string(), Value::String(name.to_string()));
            if let Some(input) = entry.get("input") {
                call.insert("input".to_string(), input.clone());
            }
            calls.push(Value::Object(call));
        }
    }
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(Value::Array(calls).to_string()));
    Ok(Value::Object(result))
}

fn ch_utf16_slice(units: &[u16], from: usize, to: usize) -> String {
    let start = from.min(units.len());
    let end = to.min(units.len());
    if start >= end {
        return String::new();
    }
    String::from_utf16_lossy(&units[start..end]).to_string()
}

fn ch_op_emit_thinking(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if !flag("hasTurn") || flag("deltaEmpty") {
        "ignore"
    } else if flag("thinkingStarted") {
        "delta"
    } else {
        "start"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn ch_op_correct_narration(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let text_of = |key: &str| record.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let ignore = || {
        let mut out = Map::new();
        out.insert("action".to_string(), Value::String("ignore".to_string()));
        let mut result = Map::new();
        result.insert("value".to_string(), Value::Object(out));
        Ok(Value::Object(result))
    };
    if record.get("hasTurn") != Some(&Value::Bool(true)) || record.get("hasLast") != Some(&Value::Bool(true)) {
        return ignore();
    }
    let published: Vec<u16> = text_of("publishedText").encode_utf16().collect();
    let last: Vec<u16> = text_of("lastText").encode_utf16().collect();
    let turn_text: Vec<u16> = text_of("turnText").encode_utf16().collect();
    let complete: Vec<u16> = text_of("completeText").encode_utf16().collect();
    let raw_end = published.len() as i64 - last.len() as i64;
    let prefix_end = if raw_end < 0 {
        (published.len() as i64 + raw_end).max(0) as usize
    } else {
        raw_end as usize
    };
    let prefix = ch_utf16_slice(&published, 0, prefix_end);
    let complete_text = text_of("completeText");
    if !complete_text.starts_with(prefix.as_str()) {
        return ignore();
    }
    let held_back = if !turn_text.is_empty() && complete_text.ends_with(text_of("turnText").as_str()) {
        turn_text.len()
    } else {
        0
    };
    let corrected_end = complete.len().saturating_sub(held_back);
    let corrected = ch_utf16_slice(&complete, prefix_end, corrected_end);
    if corrected.is_empty() || corrected == text_of("lastText") {
        return ignore();
    }
    let mut out = Map::new();
    out.insert("action".to_string(), Value::String("apply".to_string()));
    out.insert(
        "publishedText".to_string(),
        Value::String(format!("{prefix}{corrected}")),
    );
    out.insert("corrected".to_string(), Value::String(corrected.clone()));
    let consumed = prefix_end + corrected.encode_utf16().count();
    out.insert(
        "turnText".to_string(),
        Value::String(ch_utf16_slice(&complete, consumed, complete.len())),
    );
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ch_op_note_ended_task(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let code = if !flag("hasTurn") {
        "ended"
    } else if flag("unprompted") && flag("originDiffers") {
        "continue"
    } else {
        "none"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn ch_op_flush_narration(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let text_of = |key: &str| record.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let mut out = Map::new();
    if record.get("hasText") != Some(&Value::Bool(true)) {
        out.insert("action".to_string(), Value::String("ignore".to_string()));
    } else {
        out.insert("action".to_string(), Value::String("flush".to_string()));
        out.insert(
            "id".to_string(),
            Value::String(format!(
                "{}:narration:{}{}",
                text_of("turnId"),
                record.get("narrationCount").and_then(Value::as_i64).unwrap_or(0),
                text_of("idSuffix")
            )),
        );
        out.insert("text".to_string(), Value::String(text_of("text")));
    }
    let mut result = Map::new();
    result.insert("value".to_string(), Value::Object(out));
    Ok(Value::Object(result))
}

fn ch_op_handle_line(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let event = record.get("eventType").and_then(Value::as_str);
    let code = if !flag("parseOk") || !flag("isRecord") {
        "ignore"
    } else if let Some(event_name) = event {
        match event_name {
            "notification" if flag("paramsIsRecord") && flag("methodIsString") => "notification",
            "diagnostic" if flag("paramsIsRecord") && flag("messageIsString") => "diagnostic",
            "callback" if flag("callbackShapeOk") => "callback",
            "threadExit" if flag("threadExitShapeOk") => "threadExit",
            "exit" if !flag("stopping") => "exit",
            _ => "ignore",
        }
    } else if !flag("idIsNumber") || !flag("hasPending") {
        "ignore"
    } else if flag("errorIsRecord") {
        "reject"
    } else {
        "resolve"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn ch_op_process_handle_line(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let flag = |key: &str| record.get(key) == Some(&Value::Bool(true));
    let event = record.get("eventType").and_then(Value::as_str);
    let code = if !flag("parseOk") {
        "parseError"
    } else if !flag("isRecord") {
        "ignore"
    } else if let Some(event_name) = event {
        match event_name {
            "stdout" if flag("paramsIsRecord") && flag("dataIsString") => "stdout",
            "stderr" if flag("paramsIsRecord") && flag("dataIsString") => "stderr",
            "exit" if flag("paramsIsRecord") => "exit",
            _ => "ignore",
        }
    } else if !flag("idIsNumber") || !flag("hasPending") {
        "ignore"
    } else if flag("errorIsRecord") {
        "reject"
    } else {
        "resolve"
    };
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(code.to_string()));
    Ok(Value::Object(result))
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "replyStream" => stream::run(request),
        "activity" => activity::run(request),
        "processHandleLine" => ch_op_process_handle_line(&request),
        "handleLine" => ch_op_handle_line(&request),
        "emitThinking" => ch_op_emit_thinking(&request),
        "correctNarration" => ch_op_correct_narration(&request),
        "noteEndedTask" => ch_op_note_ended_task(&request),
        "flushNarration" => ch_op_flush_narration(&request),
        "threadConfigKey" => ch2_op_thread_config_key(&request),
        "messageToolCalls" => ch2_op_message_tool_calls(&request),
        "toSignal" => cd_to_signal(&request),
        "isStateUuid" => cd_is_state_uuid(&request),
        "normalizeStateModel" => cd_normalize_state_model(&request),
        "normalizeStateEffort" => cd_normalize_state_effort(&request),
        "parseStateAuthStatus" => cd_parse_state_auth_status(&request),
        "stateUsageWindow" => cd_op_state_usage_window(&request),
        "stateRateLimits" => cd_op_state_rate_limits(&request),
        "isStateToolResult" => cd_op_is_state_tool_result(&request),
        "lostBackgroundWork" => cl_op_lost_background_work(&request),
        "lostBackgroundWorkNote" => cl_op_lost_background_work_note(&request),
        "messageText" => cl_op_message_text(&request),
        "dynamicContent" => cl_op_dynamic_content(&request),
        "isOtherTurnResult" => cl_op_is_other_turn_result(&request),
        "droppedClaudeMcpServers" => cl_op_dropped_claude_mcp_servers(&request),
        "stateThreadConfig" => {
            let params = request.get("params").cloned().unwrap_or(Value::Null);
            let record = params.as_object();
            let cwd = field_str(&request, "cwd").unwrap_or("").to_string();
            let string_list = |key: &str| -> Vec<String> {
                record
                    .and_then(|params_record| params_record.get(key))
                    .and_then(Value::as_array)
                    .map(|items| items.iter().filter_map(|item| item.as_str().map(|text| text.to_string())).collect())
                    .unwrap_or_default()
            };
            let get_text = |key: &str| -> Option<String> {
                record.and_then(|params_record| params_record.get(key)).and_then(Value::as_str).map(|text| text.to_string())
            };
            let flag = |key: &str| -> bool {
                record.is_some_and(|params_record| params_record.get(key).and_then(Value::as_bool) == Some(true))
            };
            let mut directories: Vec<String> = vec![cwd.clone()];
            for root in string_list("runtimeWorkspaceRoots") {
                if !directories.contains(&root) {
                    directories.push(root);
                }
            }
            let profile_generation = flag("profileGeneration");
            let output_schema = if profile_generation {
                record
                    .and_then(|params_record| params_record.get("outputSchema"))
                    .filter(|value| value.is_object())
                    .cloned()
                    .unwrap_or(Value::Null)
            } else {
                Value::Null
            };
            let mut rendered = Map::new();
            rendered.insert("cwd".to_string(), Value::String(cwd));
            if let Some(model) = get_text("model") {
                rendered.insert("model".to_string(), Value::String(model));
            }
            if let Some(effort) = get_text("effort") {
                rendered.insert("effort".to_string(), Value::String(effort));
            }
            rendered.insert(
                "developerInstructions".to_string(),
                Value::String(get_text("developerInstructions").unwrap_or_default()),
            );
            rendered.insert(
                "additionalDirectories".to_string(),
                Value::Array(directories.into_iter().map(Value::String).collect()),
            );
            let persist = match record {
                None => true,
                Some(params_record) => params_record.get("persistSession") != Some(&Value::Bool(false)),
            };
            rendered.insert("persistSession".to_string(), Value::Bool(persist));
            rendered.insert("shortPromptCache".to_string(), Value::Bool(flag("shortPromptCache")));
            rendered.insert("profileGeneration".to_string(), Value::Bool(profile_generation));
            rendered.insert("outputSchema".to_string(), output_schema);
            rendered.insert(
                "computerUse".to_string(),
                request.get("computerUse").cloned().unwrap_or(Value::Bool(false)),
            );
            rendered.insert("channelTools".to_string(), Value::Bool(flag("channelTools")));
            rendered.insert("workspaceOnly".to_string(), Value::Bool(flag("workspaceOnly")));
            for key in ["excludedFolders", "writeAreas", "excludedInstructionFiles"] {
                rendered.insert(
                    key.to_string(),
                    Value::Array(string_list(key).into_iter().map(Value::String).collect()),
                );
            }
            rendered.insert("agentId".to_string(), request.get("agentId").cloned().unwrap_or(Value::Null));
            string_result(Value::Object(rendered).to_string())
        }
        "normalizeModel" => {
            let model = field_str(&request, "model").ok_or_else(|| "invalidRequest".to_string())?;
            let default_model = field_str(&request, "defaultModel").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(normalize_model(model, default_model))
        }
        "normalizeEffort" => {
            let effort = field_str(&request, "effort").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(normalize_effort(effort))
        }
        "isUuid" => {
            let value = field_str(&request, "value").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(is_uuid(value))
        }
        "autoToolSearch" => {
            let value = field_opt_str(&request, "value").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(auto_tool_search(value))
        }
        "customApiHost" => {
            let base_url = field_opt_str(&request, "baseUrl").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(custom_api_host(base_url))
        }
        "workspaceExcludes" => {
            let cwd = field_str(&request, "cwd").ok_or_else(|| "invalidRequest".to_string())?;
            let file_names = field_str_array(&request, "fileNames").ok_or_else(|| "invalidRequest".to_string())?;
            array_result(workspace_excludes(cwd, &file_names))
        }
        "endedAdvisor" => {
            let subtype = field_str(&request, "subtype").ok_or_else(|| "invalidRequest".to_string())?;
            let errors = field_str_array(&request, "errors").ok_or_else(|| "invalidRequest".to_string())?;
            bool_result(ended_on_advisor(subtype, &errors))
        }
        "takenIds" => {
            let listed = field_str_array(&request, "listed").ok_or_else(|| "invalidRequest".to_string())?;
            let single = field_opt_str(&request, "single").ok_or_else(|| "invalidRequest".to_string())?;
            array_result(taken_ids(&listed, single))
        }
        "pushedWindow" => {
            let utilization = request.get("utilization").and_then(Value::as_f64);
            let resets_at = request.get("resetsAt").and_then(Value::as_f64);
            let minutes = field_number(&request, "windowDurationMins").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match utilization {
                Some(value) if value >= 0.0 => serde_json::json!({
                    "usedPercent": value * 100.0,
                    "windowDurationMins": minutes,
                    "resetsAt": resets_at,
                })
                .to_string(),
                _ => String::new(),
            };
            string_result(result)
        }
        "usageWindow" => {
            let used_percent = request.get("usedPercent").and_then(Value::as_f64);
            let reset_ms = request.get("resetMs").and_then(Value::as_f64);
            let minutes = field_number(&request, "windowDurationMins").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match used_percent {
                Some(value) => {
                    let resets_at = reset_ms.filter(|ms| ms.is_finite()).map(|ms| ms / 1_000.0);
                    serde_json::json!({
                        "usedPercent": value,
                        "windowDurationMins": minutes,
                        "resetsAt": resets_at,
                    })
                    .to_string()
                }
                None => String::new(),
            };
            string_result(result)
        }
        "limitRefusal" => {
            let api_error = field_str(&request, "apiError").ok_or_else(|| "invalidRequest".to_string())?;
            let info_status = field_opt_str(&request, "infoStatus").ok_or_else(|| "invalidRequest".to_string())?;
            let resets_at = request.get("resetsAt").and_then(Value::as_f64);
            let result = if api_error == "usage_limit_reached" || info_status == Some("rejected") {
                serde_json::json!({ "resetsAt": resets_at }).to_string()
            } else {
                String::new()
            };
            string_result(result)
        }
        "largerOutput" => {
            let usage_is_record = field_bool(&request, "usageIsRecord").ok_or_else(|| "invalidRequest".to_string())?;
            let usage_output = request.get("usageOutput").and_then(Value::as_f64);
            let other_is_record = field_bool(&request, "otherIsRecord").ok_or_else(|| "invalidRequest".to_string())?;
            let other_output = request.get("otherOutput").and_then(Value::as_f64);
            let result = if !usage_is_record {
                "null"
            } else if !other_is_record
                || other_output.is_none()
                || usage_output.is_some_and(|value| value >= other_output.unwrap_or(f64::NEG_INFINITY))
            {
                "usage"
            } else {
                "merged"
            };
            string_result(result.to_string())
        }
        "rateLimits" => {
            let available = field_bool(&request, "available").ok_or_else(|| "invalidRequest".to_string())?;
            let primary_text = field_opt_str(&request, "primary").ok_or_else(|| "invalidRequest".to_string())?;
            let secondary_text = field_opt_str(&request, "secondary").ok_or_else(|| "invalidRequest".to_string())?;
            let primary_value: Value = match primary_text {
                Some(text) => serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?,
                None => Value::Null,
            };
            let secondary_value: Value = match secondary_text {
                Some(text) => serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?,
                None => Value::Null,
            };
            let result = if !available || (primary_text.is_none() && secondary_text.is_none()) {
                String::new()
            } else {
                serde_json::json!({
                    "rateLimits": {
                        "limitId": "claude",
                        "primary": primary_value,
                        "secondary": secondary_value,
                    },
                    "rateLimitsByLimitId": null,
                })
                .to_string()
            };
            string_result(result)
        }
        "mcpStartup" => {
            let raw_rows = request.get("rows").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let names = field_str_array(&request, "names").ok_or_else(|| "invalidRequest".to_string())?;
            let mut pending: i64 = 0;
            let mut failed: Vec<String> = Vec::new();
            for row in raw_rows {
                let Some(row_name) = row.get("name").and_then(Value::as_str) else {
                    continue;
                };
                if !names.iter().any(|name| name == row_name) {
                    continue;
                }
                let status = row.get("status").and_then(Value::as_str).unwrap_or("");
                if status == "pending" {
                    pending += 1;
                } else if status == "failed" && row.get("signInDiagnostic").and_then(Value::as_bool) != Some(true) {
                    failed.push(row_name.to_string());
                }
            }
            string_result(serde_json::json!({ "pending": pending, "failed": failed }).to_string())
        }
        "failedMcpServers" => {
            let raw_rows = request.get("rows").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut failed = Vec::new();
            for row in raw_rows {
                let name = row.get("name").and_then(Value::as_str).unwrap_or("");
                let status = row.get("status").and_then(Value::as_str).unwrap_or("");
                if !name.is_empty() && status == "failed" {
                    failed.push(name.to_string());
                }
            }
            array_result(failed)
        }
        "backgroundLine" => {
            let task_type = field_str(&request, "taskType").ok_or_else(|| "invalidRequest".to_string())?;
            let description = field_opt_str(&request, "description").ok_or_else(|| "invalidRequest".to_string())?;
            let task_id = field_str(&request, "taskId").ok_or_else(|| "invalidRequest".to_string())?;
            let label = description.filter(|value| !value.is_empty()).unwrap_or(task_id);
            let result = match task_type {
                "local_agent" => format!("- Subagent \"{label}\": resume it with SendMessage to '{task_id}'."),
                "local_bash" => format!("- Background command \"{label}\" (task {task_id})."),
                _ => format!("- Background task \"{label}\" (task {task_id})."),
            };
            string_result(result)
        }
        "backgroundReport" => {
            let has_subagent = field_bool(&request, "hasSubagent").ok_or_else(|| "invalidRequest".to_string())?;
            let status = field_str(&request, "status").ok_or_else(|| "invalidRequest".to_string())?;
            let summary = field_str(&request, "summary").ok_or_else(|| "invalidRequest".to_string())?;
            let output_file = field_opt_str(&request, "outputFile").ok_or_else(|| "invalidRequest".to_string())?;
            if has_subagent {
                string_result(String::new())
            } else {
                let middle = if summary.is_empty() {
                    ".".to_string()
                } else {
                    format!(": {summary}")
                };
                let output = match output_file {
                    Some(path) => format!(" Its output is saved in {path}."),
                    None => String::new(),
                };
                string_result(format!("Background task {status}{middle}{output}"))
            }
        }
        "cacheTtl" => {
            let tokens_5m = field_number(&request, "tokens5m").ok_or_else(|| "invalidRequest".to_string())?;
            let tokens_1h = field_number(&request, "tokens1h").ok_or_else(|| "invalidRequest".to_string())?;
            let short_ms = field_number(&request, "shortMs").ok_or_else(|| "invalidRequest".to_string())?;
            let long_ms = field_number(&request, "longMs").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if tokens_5m > 0.0 {
                short_ms
            } else if tokens_1h > 0.0 {
                long_ms
            } else {
                -1.0
            };
            number_result(result)
        }
        "promptUuidChoice" => {
            let requested_valid = field_bool(&request, "requestedValid").ok_or_else(|| "invalidRequest".to_string())?;
            let untaken = field_opt_str(&request, "untaken").ok_or_else(|| "invalidRequest".to_string())?;
            let untaken_valid = field_bool(&request, "untakenValid").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if requested_valid && untaken_valid {
                untaken.unwrap_or("")
            } else {
                ""
            };
            string_result(result.to_string())
        }
        "takePromptKeep" => {
            let ids = field_str_array(&request, "ids").ok_or_else(|| "invalidRequest".to_string())?;
            let new_id = field_str(&request, "newId").ok_or_else(|| "invalidRequest".to_string())?;
            let limit = field_number(&request, "limit").ok_or_else(|| "invalidRequest".to_string())?;
            let mut kept = ids.clone();
            if !kept.iter().any(|existing| existing == new_id) {
                kept.push(new_id.to_string());
            }
            let limit = if limit < 0.0 { 0usize } else { limit as usize };
            while kept.len() > limit {
                kept.remove(0);
            }
            array_result(kept)
        }
        "textEnds" => {
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let limit = field_number(&request, "limit").ok_or_else(|| "invalidRequest".to_string())?;
            let units: Vec<u16> = text.encode_utf16().collect();
            let limit_usize = if limit <= 0.0 { 0usize } else { limit as usize };
            let result = if units.len() <= limit_usize {
                text.to_string()
            } else {
                let half = limit_usize / 2;
                let head = String::from_utf16_lossy(&units[..half]).to_string();
                let tail = String::from_utf16_lossy(&units[units.len() - half..]).to_string();
                format!("{head}\n\u{2026}\n{tail}")
            };
            string_result(result)
        }
        "textBeforeThinking" => {
            let raw_blocks = request.get("blocks").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut blocks: Vec<(String, Option<String>)> = Vec::new();
            for block in raw_blocks {
                let block_type = block.get("type").and_then(Value::as_str).unwrap_or("").to_string();
                let block_text = block.get("text").and_then(Value::as_str).map(|value| value.to_string());
                blocks.push((block_type, block_text));
            }
            let boundary = blocks.iter().position(|(block_type, _)| block_type == "thinking");
            let result = match boundary {
                None => String::new(),
                Some(boundary) => {
                    let before: Vec<String> = blocks[..boundary]
                        .iter()
                        .filter(|(block_type, text)| block_type == "text" && text.is_some())
                        .map(|(_, text)| text.clone().unwrap_or_default())
                        .collect();
                    if before.is_empty() {
                        String::new()
                    } else {
                        let follows = blocks[boundary + 1..]
                            .iter()
                            .any(|(block_type, text)| block_type == "text" && text.is_some());
                        if follows {
                            format!("{}\n", before.join("\n"))
                        } else {
                            before.join("\n")
                        }
                    }
                }
            };
            string_result(result)
        }
        "pushedWindows" => {
            let primary_text = field_opt_str(&request, "primary").ok_or_else(|| "invalidRequest".to_string())?;
            let secondary_text = field_opt_str(&request, "secondary").ok_or_else(|| "invalidRequest".to_string())?;
            if primary_text.is_none() && secondary_text.is_none() {
                string_result(String::new())
            } else {
                let primary_value: Value = match primary_text {
                    Some(text) => serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?,
                    None => Value::Null,
                };
                let secondary_value: Value = match secondary_text {
                    Some(text) => serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?,
                    None => Value::Null,
                };
                let mut result = serde_json::Map::new();
                if primary_text.is_some() {
                    result.insert("primary".to_string(), primary_value);
                }
                if secondary_text.is_some() {
                    result.insert("secondary".to_string(), secondary_value);
                }
                string_result(Value::Object(result).to_string())
            }
        }
        "replyMessageId" => {
            let message_type = field_str(&request, "messageType").ok_or_else(|| "invalidRequest".to_string())?;
            let is_placeholder = field_bool(&request, "isPlaceholder").ok_or_else(|| "invalidRequest".to_string())?;
            let message_id = field_opt_str(&request, "messageId").ok_or_else(|| "invalidRequest".to_string())?;
            let event_id = field_opt_str(&request, "eventId").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if message_type == "assistant" {
                if is_placeholder { "" } else { message_id.unwrap_or("") }
            } else if message_type == "stream_event" {
                event_id.unwrap_or("")
            } else {
                ""
            };
            string_result(result.to_string())
        }
        "trimmedValue" => {
            let value = field_opt_str(&request, "value").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match value {
                Some(text) => {
                    let trimmed = text.trim();
                    if trimmed.is_empty() {
                        String::new()
                    } else {
                        trimmed.to_string()
                    }
                }
                None => String::new(),
            };
            string_result(result)
        }
        "numberValue" => {
            let value = request.get("value").and_then(Value::as_f64);
            let result = match value {
                Some(number) if number.is_finite() => number.to_string(),
                _ => String::new(),
            };
            string_result(result)
        }
        "withoutGateway" => {
            let settings = request.get("settings").and_then(Value::as_object).cloned().ok_or_else(|| "invalidRequest".to_string())?;
            let has_base_url = field_bool(&request, "hasBaseUrl").ok_or_else(|| "invalidRequest".to_string())?;
            let replaced = field_str_array(&request, "replaced").ok_or_else(|| "invalidRequest".to_string())?;
            let env_map = settings.get("env").and_then(Value::as_object).cloned();
            match env_map {
                None => string_result(Value::Object(settings).to_string()),
                Some(_) if !has_base_url => string_result(Value::Object(settings).to_string()),
                Some(env) => {
                    let kept: serde_json::Map<String, Value> = env
                        .into_iter()
                        .filter(|(name, _)| !replaced.iter().any(|candidate| candidate == name))
                        .collect();
                    let mut rest = settings;
                    rest.remove("env");
                    if !kept.is_empty() {
                        rest.insert("env".to_string(), Value::Object(kept));
                    }
                    string_result(Value::Object(rest).to_string())
                }
            }
        }
        "processExited" => {
            let raw_classes = request.get("classes").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            let mut result = false;
            for entry in raw_classes {
                if let Some(text) = entry.as_str()
                    && (text == "process_exited_nonzero" || text == "process_killed_by_signal") {
                        result = true;
                    }
            }
            bool_result(result)
        }
        "backgroundTask" => {
            let task = request.get("task").cloned().ok_or_else(|| "invalidRequest".to_string())?;
            let limit = field_number(&request, "limit").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(Value::Array(background_task(&task, limit).into_iter().collect()).to_string())
        }
        "stepTarget" => {
            let name = field_str(&request, "name").ok_or_else(|| "invalidRequest".to_string())?;
            let input = request.get("input").cloned().ok_or_else(|| "invalidRequest".to_string())?;
            let limit = field_number(&request, "limit").ok_or_else(|| "invalidRequest".to_string())?;
            string_result(step_target_json(name, &input, limit))
        }
        "turnError" => {
            let text = field_str(&request, "text").ok_or_else(|| "invalidRequest".to_string())?;
            let api_key = field_bool(&request, "apiKey").ok_or_else(|| "invalidRequest".to_string())?;
            let claude_account = field_bool(&request, "claudeAccount").ok_or_else(|| "invalidRequest".to_string())?;
            let open_bot_key = field_bool(&request, "openBotKey").ok_or_else(|| "invalidRequest".to_string())?;
            let sign_in_refused = field_bool(&request, "signInRefused").ok_or_else(|| "invalidRequest".to_string())?;
            let result = turn_error_code(text, api_key, claude_account, open_bot_key, sign_in_refused);
            string_result(result.to_string())
        }
        "toolResults" => {
            let message = request.get("message").cloned().ok_or_else(|| "invalidRequest".to_string())?;
            string_result(tool_results_json(&message))
        }
        "fastModeWarning" => {
            let reason = field_str(&request, "reason").ok_or_else(|| "invalidRequest".to_string())?;
            let result = match reason {
                "extra_usage_disabled" => "needsCredits",
                "free" => "notOnPlan",
                "not_first_party" => "notFirstParty",
                "model_not_allowed" => "modelNotAllowed",
                "disabled_by_env" | "preference" => "turnedOff",
                "pending" | "sdk_opt_in_required" => "",
                _ => "unavailable",
            };
            string_result(result.to_string())
        }
        "signInSettings" => {
            let parsed = request.get("parsed").and_then(Value::as_object).cloned().ok_or_else(|| "invalidRequest".to_string())?;
            string_result(Value::Object(sign_in_settings(&parsed)).to_string())
        }
        "turnModelUsage" => {
            let raw_requests = request.get("requests").and_then(Value::as_array).ok_or_else(|| "invalidRequest".to_string())?;
            string_result(turn_model_usage_json(raw_requests))
        }
        "threadConfig" => {
            string_result(thread_config_json(&request))
        }
        "startedTaskOrigin" => {
            let owned = field_bool(&request, "owned").ok_or_else(|| "invalidRequest".to_string())?;
            let parent_kind = field_str(&request, "parentKind").ok_or_else(|| "invalidRequest".to_string())?;
            let parent_value = field_opt_str(&request, "parentValue").ok_or_else(|| "invalidRequest".to_string())?;
            let turn_id = field_opt_str(&request, "turnId").ok_or_else(|| "invalidRequest".to_string())?;
            let result = if owned || parent_kind == "owned" {
                "owned".to_string()
            } else if let Some(value) = parent_value {
                value.to_string()
            } else {
                turn_id.unwrap_or("").to_string()
            };
            string_result(result)
        }
        "parseAuthStatus" => {
            let parsed = request.get("parsed").cloned().unwrap_or(Value::Null);
            let valid = parsed
                .as_object()
                .is_some_and(|record| record.get("loggedIn").and_then(Value::as_bool).is_some());
            string_result(if valid { parsed.to_string() } else { String::new() })
        }
        "readInputText" => {
            let params = request.get("params").cloned().unwrap_or(Value::Null);
            let Some(record) = params.as_object() else {
                return string_result(String::new());
            };
            let Some(input) = record.get("input").and_then(Value::as_array) else {
                return string_result(String::new());
            };
            let texts: Vec<String> = input
                .iter()
                .filter_map(|item| item.as_object())
                .filter(|item| item.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|item| item.get("text").and_then(Value::as_str).map(|text| text.to_string()))
                .collect();
            string_result(texts.join("\n"))
        }
        "settingSources" => {
            let profile_generation = field_bool(&request, "profileGeneration").ok_or_else(|| "invalidRequest".to_string())?;
            let user_setup = field_bool(&request, "userSetup").ok_or_else(|| "invalidRequest".to_string())?;
            let workspace_only = field_bool(&request, "workspaceOnly").ok_or_else(|| "invalidRequest".to_string())?;
            let result: Vec<Value> = if profile_generation {
                Vec::new()
            } else if workspace_only {
                if user_setup {
                    vec![Value::String("user".to_string())]
                } else {
                    Vec::new()
                }
            } else if user_setup {
                vec![
                    Value::String("user".to_string()),
                    Value::String("project".to_string()),
                    Value::String("local".to_string()),
                ]
            } else {
                vec![Value::String("project".to_string()), Value::String("local".to_string())]
            };
            string_result(Value::Array(result).to_string())
        }
        "clientLabels" => {
            let environment = request.get("environment").and_then(Value::as_object).cloned().unwrap_or_default();
            let labels = request.get("labels").and_then(Value::as_object).cloned().unwrap_or_default();
            let has_api_key = request.get("hasApiKey").and_then(Value::as_bool) == Some(true);
            let mut merged = environment.clone();
            for (key, value) in labels {
                merged.insert(key, value);
            }
            if has_api_key {
                merged.insert("CLAUDE_CODE_ENTRYPOINT".to_string(), Value::String("sdk-ts".to_string()));
            }
            string_result(Value::Object(merged).to_string())
        }
        "completedToolInput" => {
            let input = request.get("input").and_then(Value::as_object).cloned().unwrap_or_default();
            let mut result = serde_json::Map::new();
            for key in ["skill", "command", "file_path", "path"] {
                if let Some(Value::String(text)) = input.get(key) {
                    result.insert(key.to_string(), Value::String(text.clone()));
                }
            }
            string_result(Value::Object(result).to_string())
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_claude_helpers_v1(input: *const c_char) -> *mut c_char {
    if input.is_null() {
        return std::ptr::null_mut();
    }
    let caught = std::panic::catch_unwind(|| {
        let text = unsafe { CStr::from_ptr(input) }.to_str().ok()?;
        let request: Value = serde_json::from_str(text).ok()?;
        let response = match run(request) {
            Ok(result) => serde_json::json!({ "ok": true, "result": result }).to_string(),
            Err(code) => serde_json::json!({ "ok": false, "code": code }).to_string(),
        };
        CString::new(response).ok().map(CString::into_raw)
    });
    caught.ok().flatten().unwrap_or(std::ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::run;
    use serde_json::json;

    #[test]
    fn normalizes_models_efforts_uuids_and_signals() {
        let model = run(json!({
            "op": "normalizeModel",
            "model": "claude-sonnet-4-6",
            "defaultModel": "claude-opus-4-6"
        }))
        .expect("normalizeModel");
        assert_eq!(model["value"], "claude-sonnet-4-6");

        let effort = run(json!({
            "op": "normalizeEffort",
            "effort": "invalid"
        }))
        .expect("normalizeEffort");
        assert_eq!(effort["value"], "high");

        let valid_uuid = run(json!({
            "op": "isUuid",
            "value": "550e8400-e29b-41d4-a716-446655440000"
        }))
        .expect("isUuid");
        assert_eq!(valid_uuid["value"], true);

        let sig = run(json!({
            "op": "toSignal",
            "value": "SIGTERM"
        }))
        .expect("toSignal");
        assert_eq!(sig["value"], "SIGTERM");
    }

    #[test]
    fn handles_fast_mode_setting_sources_client_labels_and_tool_input() {
        let warn = run(json!({
            "op": "fastModeWarning",
            "reason": "extra_usage_disabled"
        }))
        .expect("fastModeWarning");
        assert_eq!(warn["value"], "needsCredits");

        let sources = run(json!({
            "op": "settingSources",
            "profileGeneration": false,
            "userSetup": true,
            "workspaceOnly": false
        }))
        .expect("settingSources");
        assert_eq!(sources["value"], r#"["user","project","local"]"#);

        let labels = run(json!({
            "op": "clientLabels",
            "environment": { "A": "1" },
            "labels": { "B": "café" },
            "hasApiKey": true
        }))
        .expect("clientLabels");
        let parsed: serde_json::Value =
            serde_json::from_str(labels["value"].as_str().expect("json")).expect("parse");
        assert_eq!(parsed["B"], "café");
        assert_eq!(parsed["CLAUDE_CODE_ENTRYPOINT"], "sdk-ts");

        let tool_in = run(json!({
            "op": "completedToolInput",
            "input": { "skill": "diseño", "command": "ls", "ignored": "x" }
        }))
        .expect("completedToolInput");
        let parsed_in: serde_json::Value =
            serde_json::from_str(tool_in["value"].as_str().expect("json")).expect("parse");
        assert_eq!(parsed_in["skill"], "diseño");
        assert!(parsed_in.get("ignored").is_none());
    }

    #[test]
    fn classifies_turn_error_codes_without_regex_crate() {
        let ext = run(json!({
            "op": "turnError",
            "text": "Invalid API key · Fix external API key",
            "apiKey": false,
            "claudeAccount": false,
            "openBotKey": false,
            "signInRefused": false
        }))
        .expect("externalKey");
        assert_eq!(ext["value"], "externalKey");

        let blocked = run(json!({
            "op": "turnError",
            "text": "HTTP 403\nAttention Required! | Cloudflare",
            "apiKey": false,
            "claudeAccount": false,
            "openBotKey": false,
            "signInRefused": false
        }))
        .expect("blocked");
        assert_eq!(blocked["value"], "blocked");

        let sandbox = run(json!({
            "op": "turnError",
            "text": "Sandbox required but unavailable: bwrap missing. Set sandbox.failIfUnavailable=false",
            "apiKey": false,
            "claudeAccount": false,
            "openBotKey": false,
            "signInRefused": false
        }))
        .expect("noSandbox");
        assert_eq!(sandbox["value"], "noSandbox");
    }
}
