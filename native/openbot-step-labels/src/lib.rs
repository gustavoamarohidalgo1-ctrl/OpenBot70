use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

#[derive(Clone)]
struct Action {
    kind: Option<String>,
    path: Option<String>,
    name: Option<String>,
    query: Option<String>,
}

#[derive(Clone)]
struct Decision {
    kind: Option<&'static str>,
    value: Option<String>,
    quoted: bool,
}

fn decision(kind: &'static str, value: Option<String>) -> Decision {
    Decision { kind: Some(kind), value, quoted: false }
}

fn no_decision() -> Decision {
    Decision { kind: None, value: None, quoted: false }
}

fn strip_one_quote_end(text: &str) -> &str {
    let mut result = text;
    if result.starts_with('\'') || result.starts_with('"') {
        result = &result[1..];
    }
    if result.ends_with('\'') || result.ends_with('"') {
        result = &result[..result.len() - 1];
    }
    result
}

fn url_host(value: &str) -> Option<String> {
    let cleaned = strip_one_quote_end(value);
    let (scheme, rest) = cleaned.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.contains('@') || authority.contains('[') || authority.contains(']') {
        return None;
    }
    let host = match authority.split_once(':') {
        Some((host, port)) => {
            if !port.is_empty() && !port.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            host
        }
        None => authority,
    };
    if host.is_empty() || !host.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-' || byte == b'_') {
        return None;
    }
    Some(host.to_ascii_lowercase())
}

fn is_ws(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\x0c' | b'\r')
}

fn strip_shell_wrapper(command: &str) -> Result<Option<String>, ()> {
    let bytes = command.as_bytes();
    let mut remainders: Vec<&str> = Vec::new();
    for start in 0..=bytes.len() {
        if start > 0 && bytes[start - 1] != b'/' {
            continue;
        }
        if bytes[..start].iter().any(|byte| is_ws(*byte)) {
            break;
        }
        let rest = &command[start..];
        for shell in ["ba", "z", "da", ""] {
            let Some(after_shell) = rest.strip_prefix(shell).and_then(|tail| tail.strip_prefix("sh")) else {
                continue;
            };
            let after = after_shell.as_bytes();
            let mut index = 0usize;
            let mut saw_space = false;
            while index < after.len() && is_ws(after[index]) {
                saw_space = true;
                index += 1;
            }
            if !saw_space {
                continue;
            }
            if index < after.len() && after[index] == b'-' {
                index += 1;
            }
            if index < after.len() && after[index] == b'l' {
                index += 1;
            }
            if index >= after.len() || after[index] != b'c' {
                continue;
            }
            index += 1;
            if index >= after.len() || !is_ws(after[index]) {
                continue;
            }
            while index < after.len() && is_ws(after[index]) {
                index += 1;
            }
            if index < after.len() && (after[index] == b'\'' || after[index] == b'"') {
                index += 1;
            }
            remainders.push(&after_shell[index..]);
        }
    }
    remainders.sort();
    remainders.dedup();
    match remainders.len() {
        0 => Ok(None),
        1 => Ok(Some(remainders[0].to_string())),
        _ => Err(()),
    }
}

fn split_parts(command: &str) -> Vec<&str> {
    let bytes = command.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut index = 0usize;
    while index < bytes.len() {
        if index + 1 < bytes.len()
            && ((bytes[index] == b'&' && bytes[index + 1] == b'&') || (bytes[index] == b'|' && bytes[index + 1] == b'|'))
        {
            parts.push(&command[start..index]);
            index += 2;
            start = index;
        } else if bytes[index] == b';' || bytes[index] == b'\n' {
            parts.push(&command[start..index]);
            index += 1;
            start = index;
        } else {
            index += 1;
        }
    }
    parts.push(&command[start..]);
    parts
}

fn tokenize_words(segment: &str) -> Result<Vec<String>, ()> {
    let bytes = segment.as_bytes();
    let mut words = Vec::new();
    let mut index = 0usize;
    while index < bytes.len() {
        while index < bytes.len() && is_ws(bytes[index]) {
            index += 1;
        }
        if index >= bytes.len() {
            break;
        }
        let start = index;
        while index < bytes.len() && !is_ws(bytes[index]) {
            if bytes[index] == b'\'' || bytes[index] == b'"' {
                if index != start && bytes[index + 1..].contains(&bytes[index]) {
                    return Err(());
                }
                let quote = bytes[index];
                match bytes[index + 1..].iter().position(|byte| *byte == quote) {
                    Some(offset) => index += offset + 2,
                    None => index += 1,
                }
            } else {
                index += 1;
            }
        }
        words.push(segment[start..index].to_string());
    }
    Ok(words)
}

fn is_env_assignment(word: &str) -> bool {
    let bytes = word.as_bytes();
    let Some(equal) = bytes.iter().position(|byte| *byte == b'=') else {
        return false;
    };
    if equal == 0 || !(bytes[0].is_ascii_alphabetic() || bytes[0] == b'_') {
        return false;
    }
    bytes[1..equal].iter().all(|byte| byte.is_ascii_alphanumeric() || *byte == b'_')
}

fn is_dollar_var(word: &str) -> bool {
    let Some(rest) = word.strip_prefix('$') else {
        return false;
    };
    let name_end = rest
        .bytes()
        .position(|byte| !(byte.is_ascii_alphanumeric() || byte == b'_' || byte == b':'))
        .unwrap_or(rest.len());
    name_end > 0 && (name_end == rest.len() || rest.as_bytes()[name_end] == b'=')
}

const PREFIX_WORDS: &[&str] = &["sudo", "time", "nice", "command", "exec", "env", "nohup", "timeout", "&"];
const SETUP_PROGRAMS: &[&str] = &["cd", "export", "set", "source", "set-location", "sl", "push-location", "pushd"];
const READ_PROGRAMS: &[&str] = &["cat", "head", "tail", "less", "more", "bat", "sed", "awk", "jq", "wc", "file", "stat"];
const LIST_PROGRAMS: &[&str] = &["ls", "find", "fd", "tree", "mdfind", "locate"];
const SEARCH_PROGRAMS: &[&str] = &["rg", "grep", "ag", "ack", "git-grep"];
const PROCESS_PROGRAMS: &[&str] = &["ps", "top", "htop", "lsof", "pgrep", "vm_stat", "iostat", "uptime", "pmset"];

fn program_label(program: &str, args: &[String]) -> Decision {
    if program == "du" {
        return decision("folderSizesMeasuring", None);
    }
    if program == "df" {
        return decision("diskSpaceChecking", None);
    }
    if PROCESS_PROGRAMS.contains(&program) {
        return decision("processesChecking", None);
    }
    if SEARCH_PROGRAMS.contains(&program) {
        return decision("filesSearchingText", None);
    }
    if LIST_PROGRAMS.contains(&program) {
        let path = args.iter().find(|arg| !arg.starts_with('-'));
        return match path {
            Some(path) if program != "find" => decision("filesListing", Some(path.clone())),
            _ => decision("filesLooking", None),
        };
    }
    if READ_PROGRAMS.contains(&program) {
        let path = args.iter().rev().find(|arg| !arg.starts_with('-') && arg.bytes().any(|byte| byte == b'.' || byte == b'/'));
        return match path {
            Some(path) => decision("fileReading", Some(path.clone())),
            None => decision("filesReading", None),
        };
    }
    if program == "git" {
        let sub = args.iter().find(|arg| !arg.starts_with('-'));
        if sub.is_some_and(|value| ["status", "log", "diff", "show", "blame", "branch"].contains(&value.as_str())) {
            return decision("gitChecking", None);
        }
        return Decision { kind: Some("commandRunning"), value: Some("git".to_string()), quoted: false };
    }
    if program == "curl" || program == "wget" {
        if let Some(host) = args.iter().find_map(|arg| url_host(arg)) {
            return decision("urlFetching", Some(host));
        }
        return Decision { kind: Some("commandRunning"), value: Some(program.to_string()), quoted: false };
    }
    Decision { kind: Some("commandRunning"), value: Some(program.to_string()), quoted: true }
}

fn command_label(line: &str) -> Result<Decision, ()> {
    let trimmed = line.trim();
    let command = match strip_shell_wrapper(trimmed)? {
        Some(remainder) => remainder,
        None => trimmed.to_string(),
    };
    for part in split_parts(&command) {
        let segment = part.split('|').next().unwrap_or("");
        let mut words = tokenize_words(segment)?;
        while !words.is_empty()
            && (PREFIX_WORDS.contains(&words[0].as_str()) || is_env_assignment(&words[0]))
        {
            words.remove(0);
        }
        let first = words.first().map(String::as_str).unwrap_or("");
        if is_dollar_var(first) || first.starts_with('{') {
            continue;
        }
        if first.contains('\\') {
            return Err(());
        }
        let cleaned: String = first.chars().filter(|ch| *ch != '\'' && *ch != '"').collect();
        if cleaned.ends_with('/') {
            return Err(());
        }
        let program = cleaned.rsplit('/').next().unwrap_or("").to_string();
        if program.is_empty() || SETUP_PROGRAMS.contains(&program.to_ascii_lowercase().as_str()) {
            continue;
        }
        return Ok(program_label(&program, &words[1..]));
    }
    Ok(no_decision())
}

fn field_str<'a>(object: &'a Value, field: &str) -> Option<&'a str> {
    object.get(field).and_then(Value::as_str)
}

fn optional_string(object: &Value, field: &str) -> Result<Option<String>, String> {
    match object.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.clone())),
        Some(_) => Err("invalidRequest".to_string()),
    }
}

fn shell_command_of(item: &Map<String, Value>) -> Option<String> {
    if let Some(command) = item.get("command").and_then(Value::as_str) {
        if !command.is_empty() {
            return Some(command.to_string());
        }
    }
    if item.get("toolKind").and_then(Value::as_str) != Some("execute") {
        return None;
    }
    let input = item.get("arguments").and_then(Value::as_object)?;
    let value = input.get("command").or_else(|| input.get("cmd"))?;
    if let Some(text) = value.as_str() {
        return Some(text.to_string());
    }
    let items = value.as_array()?;
    if items.iter().all(|entry| entry.is_string()) {
        return Some(
            items
                .iter()
                .filter_map(|entry| entry.as_str())
                .collect::<Vec<_>>()
                .join(" "),
        );
    }
    None
}

fn url_gate_ok(url: &str) -> bool {
    let mut cleaned = url;
    if cleaned.starts_with('\'') || cleaned.starts_with('"') {
        cleaned = &cleaned[1..];
    }
    if cleaned.ends_with('\'') || cleaned.ends_with('"') {
        cleaned = &cleaned[..cleaned.len() - 1];
    }
    let lower = cleaned.to_ascii_lowercase();
    let rest = if let Some(rest) = lower.strip_prefix("https://") {
        rest
    } else if let Some(rest) = lower.strip_prefix("http://") {
        rest
    } else {
        return false;
    };
    let bytes = rest.as_bytes();
    let mut index = 0;
    while index < bytes.len()
        && (bytes[index].is_ascii_alphanumeric() || bytes[index] == b'.' || bytes[index] == b'-')
    {
        index += 1;
    }
    if index == 0 {
        return false;
    }
    if index < bytes.len() && bytes[index] == b':' {
        index += 1;
        while index < bytes.len() && bytes[index].is_ascii_digit() {
            index += 1;
        }
    }
    index >= bytes.len() || matches!(bytes[index], b'/' | b'?' | b'#')
}

fn step_label(request: &Value) -> Result<Value, String> {
    let (item_type, name, query, searched_query, url, path, command, action): (
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<Action>,
    ) = match request.get("item") {
        Some(Value::Object(item)) => {
            let text_of = |key: &str| item.get(key).and_then(Value::as_str).map(|s| s.to_string());
            let bridged = text_of("name").or_else(|| text_of("tool"));
            let searched_query = if bridged.as_deref() == Some("openbot.web_search") {
                item
                    .get("arguments")
                    .and_then(|args| args.get("arguments"))
                    .and_then(|args| args.get("query"))
                    .and_then(Value::as_str)
                    .map(|s| s.to_string())
            } else {
                None
            };
            let action = item
                .get("commandActions")
                .and_then(Value::as_array)
                .and_then(|actions| actions.iter().find_map(|entry| entry.as_object()))
                .map(|record| Action {
                    kind: record.get("type").and_then(Value::as_str).map(|s| s.to_string()),
                    path: record.get("path").and_then(Value::as_str).map(|s| s.to_string()),
                    name: record.get("name").and_then(Value::as_str).map(|s| s.to_string()),
                    query: record.get("query").and_then(Value::as_str).map(|s| s.to_string()),
                });
            let extracted = (
                text_of("type").ok_or_else(|| "invalidRequest".to_string())?,
                text_of("name").unwrap_or_default(),
                text_of("query").or_else(|| text_of("pattern")),
                searched_query,
                text_of("url"),
                text_of("path"),
                shell_command_of(item),
                action,
            );
            let forbidden = |value: &str| !value.is_ascii() || value.contains('\\') || value.contains('\u{b}');
            let fields: Vec<Option<&str>> = vec![
                Some(extracted.0.as_str()),
                Some(extracted.1.as_str()),
                extracted.2.as_deref(),
                extracted.3.as_deref(),
                extracted.4.as_deref(),
                extracted.5.as_deref(),
                extracted.6.as_deref(),
                extracted.7.as_ref().and_then(|a| a.kind.as_deref()),
                extracted.7.as_ref().and_then(|a| a.path.as_deref()),
                extracted.7.as_ref().and_then(|a| a.name.as_deref()),
                extracted.7.as_ref().and_then(|a| a.query.as_deref()),
            ];
            if fields.iter().flatten().any(|field| forbidden(field)) {
                return Err("invalidRequest".to_string());
            }
            if let Some(url_value) = &extracted.4 {
                if !url_gate_ok(url_value) {
                    return Err("invalidRequest".to_string());
                }
            }
            extracted
        }
        _ => {
            let item_type = field_str(request, "itemType").ok_or_else(|| "invalidRequest".to_string())?.to_string();
            let name = optional_string(request, "name")?.unwrap_or_default();
            let query = optional_string(request, "query")?;
            let searched_query = optional_string(request, "searchedQuery")?;
            let url = optional_string(request, "url")?;
            let path = optional_string(request, "path")?;
            let command = optional_string(request, "command")?;
            let action: Option<Action> = match request.get("action") {
                None | Some(Value::Null) => None,
                Some(raw) => Some(Action {
                    kind: optional_string(raw, "type")?,
                    path: optional_string(raw, "path")?,
                    name: optional_string(raw, "name")?,
                    query: optional_string(raw, "query")?,
                }),
            };
            (item_type, name, query, searched_query, url, path, command, action)
        }
    };

    let ascii_ok = item_type.is_ascii()
        && name.is_ascii()
        && query.as_ref().is_none_or(|value| value.is_ascii())
        && searched_query.as_ref().is_none_or(|value| value.is_ascii())
        && url.as_ref().is_none_or(|value| value.is_ascii())
        && path.as_ref().is_none_or(|value| value.is_ascii())
        && command.as_ref().is_none_or(|value| value.is_ascii())
        && action.as_ref().is_none_or(|value| {
            value.kind.as_ref().is_none_or(|item| item.is_ascii())
                && value.path.as_ref().is_none_or(|item| item.is_ascii())
                && value.name.as_ref().is_none_or(|item| item.is_ascii())
                && value.query.as_ref().is_none_or(|item| item.is_ascii())
        });
    if !ascii_ok {
        return Err("invalidRequest".to_string());
    }

    let result_decision = (|| -> Result<Decision, String> {
        if item_type == "commandExecution"
            && let Some(action_value) = &action
        {
            match action_value.kind.as_deref() {
                Some("read") => {
                    let chosen = action_value.name.clone().or_else(|| action_value.path.clone());
                    if let Some(value) = chosen {
                        return Ok(decision("fileReading", Some(value)));
                    }
                }
                Some("listFiles") => {
                    return Ok(match &action_value.path {
                        Some(value) => decision("filesListing", Some(value.clone())),
                        None => decision("filesLooking", None),
                    });
                }
                Some("search") => {
                    if let Some(value) = &action_value.query {
                        return Ok(decision("textSearching", Some(value.clone())));
                    }
                }
                _ => {}
            }
        }
        let type_lower = item_type.to_ascii_lowercase();
        let name_lower = name.to_ascii_lowercase();
        if let Some(value) = &query
            && (type_lower == "websearch" || name_lower == "websearch")
        {
            return Ok(decision("webSearching", Some(value.clone())));
        }
        if let Some(value) = &searched_query {
            return Ok(decision("webSearching", Some(value.clone())));
        }
        if let Some(value) = &url
            && let Some(host) = url_host(value)
        {
            return Ok(decision("urlFetching", Some(host)));
        }
        if let Some(value) = &path
            && name_lower == "read"
        {
            return Ok(decision("fileReading", Some(value.clone())));
        }
        if let Some(value) = &query
            && (name_lower == "grep" || name_lower == "glob")
        {
            return Ok(decision("textSearching", Some(value.clone())));
        }
        if let Some(value) = &command {
            return command_label(value).map_err(|_| "fallback".to_string());
        }
        Ok(no_decision())
    })();

    let decided = match result_decision {
        Ok(value) => value,
        Err(_) => {
            let mut result = Map::new();
            result.insert("kind".to_string(), Value::String("fallback".to_string()));
            result.insert("value".to_string(), Value::Null);
            result.insert("quoted".to_string(), Value::Bool(false));
            return Ok(Value::Object(result));
        }
    };
    let mut result = Map::new();
    result.insert(
        "kind".to_string(),
        decided.kind.map(|kind| Value::String(kind.to_string())).unwrap_or(Value::Null),
    );
    result.insert("value".to_string(), decided.value.map(Value::String).unwrap_or(Value::Null));
    result.insert("quoted".to_string(), Value::Bool(decided.quoted));
    Ok(Value::Object(result))
}

fn sl_string_result(text: String) -> Result<Value, String> {
    let mut result = Map::new();
    result.insert("value".to_string(), Value::String(text));
    Ok(Value::Object(result))
}

fn sl_text(record: &Map<String, Value>, key: &str) -> String {
    record.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn sl_op_web_search_query(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    if record.get("bridgedName").and_then(Value::as_str) != Some("openbot.web_search") {
        return sl_string_result("null".to_string());
    }
    match record.get("query").and_then(Value::as_str) {
        Some(text) => sl_string_result(text.to_string()),
        None => sl_string_result("null".to_string()),
    }
}

fn sl_op_codex_action_label(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    if record.get("itemType").and_then(Value::as_str) != Some("commandExecution") {
        return sl_string_result("null".to_string());
    }
    let action_type = record.get("actionType").and_then(Value::as_str).unwrap_or("");
    match action_type {
        "webSearchQuery" => sl_op_web_search_query(&request),
        "codexActionLabel" => sl_op_codex_action_label(&request),
        "shellCommand" => sl_op_shell_command(&request),
        "commandProgram" => sl_op_command_program(&request),
        "urlHost" => sl_op_url_host(&request),
        "quote" => sl_op_quote(&request),
        "read" => {
            let name = record.get("actionName").and_then(Value::as_str).unwrap_or("");
            if name.is_empty() {
                let path = sl_text(&record, "path");
                if path.is_empty() {
                    return sl_string_result("null".to_string());
                }
                return sl_string_result(sl_text(&record, "readingText").replace("{name}", &sl_text(&record, "quotedPath")));
            }
            sl_string_result(sl_text(&record, "readingText").replace("{name}", &sl_text(&record, "quotedName")))
        }
        "listFiles" => {
            let path = sl_text(&record, "path");
            if path.is_empty() {
                sl_string_result(sl_text(&record, "lookingText"))
            } else {
                sl_string_result(sl_text(&record, "listingText").replace("{path}", &sl_text(&record, "quotedPath")))
            }
        }
        "search" => {
            let query = sl_text(&record, "query");
            if query.is_empty() {
                sl_string_result("null".to_string())
            } else {
                sl_string_result(sl_text(&record, "searchingText").replace("{query}", &sl_text(&record, "quotedQuery")))
            }
        }
        _ => sl_string_result("null".to_string()),
    }
}

fn sl_op_shell_command(request: &Value) -> Result<Value, String> {
    let item = request.get("item").and_then(Value::as_object).cloned().unwrap_or_default();
    if let Some(command) = item.get("command").and_then(Value::as_str) {
        if !command.is_empty() {
            return sl_string_result(command.to_string());
        }
    }
    if item.get("toolKind").and_then(Value::as_str) != Some("execute") {
        return sl_string_result("null".to_string());
    }
    let input = item.get("arguments").and_then(Value::as_object).cloned().unwrap_or_default();
    let value = input.get("command").or_else(|| input.get("cmd"));
    match value {
        Some(Value::String(text)) => sl_string_result(text.clone()),
        Some(Value::Array(items)) => {
            if items.iter().all(|entry| entry.is_string()) {
                let joined = items
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<&str>>()
                    .join(" ");
                sl_string_result(joined)
            } else {
                sl_string_result("null".to_string())
            }
        }
        _ => sl_string_result("null".to_string()),
    }
}

fn sl_op_command_program(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let line = sl_text(&record, "line");
    let prefixes: Vec<String> = match record.get("prefixWords") {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
        _ => Vec::new(),
    };
    let setups: Vec<String> = match record.get("setupPrograms") {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(|text| text.to_string()).collect(),
        _ => Vec::new(),
    };
    let split_parts = |text: &str| -> Vec<String> {
        let mut parts: Vec<String> = Vec::new();
        let mut current = String::new();
        let chars: Vec<char> = text.chars().collect();
        let mut index = 0usize;
        while index < chars.len() {
            let ch = chars[index];
            if ch == ';' || ch == '\n' {
                parts.push(current.clone());
                current = String::new();
                index += 1;
            } else if ch == '&' && chars.get(index + 1) == Some(&'&') {
                parts.push(current.clone());
                current = String::new();
                index += 2;
            } else if ch == '|' && chars.get(index + 1) == Some(&'|') {
                parts.push(current.clone());
                current = String::new();
                index += 2;
            } else {
                current.push(ch);
                index += 1;
            }
        }
        parts.push(current);
        parts
    };
    let tokenize = |part: &str| -> Vec<String> {
        let mut words: Vec<String> = Vec::new();
        let chars: Vec<char> = part.chars().collect();
        let mut index = 0usize;
        while index < chars.len() {
            while index < chars.len() && chars[index].is_whitespace() {
                index += 1;
            }
            if index >= chars.len() {
                break;
            }
            let start = index;
            if chars[index] == '\'' || chars[index] == '"' {
                let quote = chars[index];
                index += 1;
                while index < chars.len() && chars[index] != quote {
                    index += 1;
                }
                if index < chars.len() {
                    index += 1;
                }
            } else {
                while index < chars.len() && !chars[index].is_whitespace() {
                    index += 1;
                }
            }
            words.push(chars[start..index].iter().collect());
        }
        words
    };
    for part in split_parts(&line) {
        let first_segment = part.split('|').next().unwrap_or("");
        let mut words = tokenize(first_segment);
        while !words.is_empty() {
            let first = words[0].as_str();
            let is_prefix = prefixes.contains(&first.to_string());

            let assign_like = first
                .split_once('=')
                .map_or(false, |(name, _)| {
                    !name.is_empty()
                        && name.chars().next().map_or(false, |ch| ch.is_ascii_alphabetic() || ch == '_')
                        && name.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
                });
            if is_prefix || assign_like {
                words.remove(0);
            } else {
                break;
            }
        }
        let first = words.first().cloned().unwrap_or_default();
        if first.starts_with('$') && first[1..].chars().next().map_or(false, |ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == ':') {
            continue;
        }
        if first.starts_with('{') {
            continue;
        }
        let cleaned: String = first.chars().filter(|ch| *ch != '\'' && *ch != '"').collect();
        let program = cleaned.rsplit('/').next().unwrap_or("").to_string();
        if program.is_empty() || setups.contains(&program.to_lowercase()) {
            continue;
        }
        let mut out = Map::new();
        out.insert("program".to_string(), Value::String(program));
        out.insert(
            "args".to_string(),
            Value::Array(words.iter().skip(1).map(|word| Value::String(word.clone())).collect()),
        );
        return sl_string_result(Value::Object(out).to_string());
    }
    sl_string_result("null".to_string())
}

fn sl_op_url_host(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let value = sl_text(&record, "value");
    let cleaned = value.trim_matches(|ch| ch == '\'' || ch == '"');
    let Some((scheme, rest)) = cleaned.split_once("://") else {
        return sl_string_result("null".to_string());
    };
    if scheme != "http" && scheme != "https" {
        return sl_string_result("null".to_string());
    }
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    let hostport = authority.rsplit('@').next().unwrap_or(authority);
    let host = match hostport.strip_prefix('[') {
        Some(stripped) => match stripped.find(']') {
            Some(end) => format!("[{}]", &stripped[..end]),
            None => return sl_string_result("null".to_string()),
        },
        None => hostport.split(':').next().unwrap_or("").to_string(),
    };
    if host.is_empty() {
        sl_string_result("null".to_string())
    } else {
        sl_string_result(host.to_lowercase())
    }
}

fn sl_op_quote(request: &Value) -> Result<Value, String> {
    let record = request.as_object().cloned().unwrap_or_default();
    let redacted = sl_text(&record, "redacted");
    let limit = record.get("limit").and_then(Value::as_i64).unwrap_or(48);
    let chars: Vec<char> = redacted.chars().collect();
    if (chars.len() as i64) > limit {
        let head: String = chars.iter().take((limit - 1).max(0) as usize).collect();
        sl_string_result(format!("{}\u{2026}", head))
    } else {
        sl_string_result(redacted)
    }
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("").to_string();
    match op.as_str() {
        "stepLabel" => step_label(&request),
        "programLabel" => {
            let program = field_str(&request, "program").ok_or_else(|| "invalidRequest".to_string())?;
            let args: Vec<String> = request
                .get("args")
                .and_then(Value::as_array)
                .map(|items| items.iter().filter_map(|item| item.as_str().map(|text| text.to_string())).collect())
                .unwrap_or_default();
            let decision = program_label(program, &args);
            let mut out = Map::new();
            out.insert(
                "kind".to_string(),
                decision.kind.map_or(Value::Null, |kind| Value::String(kind.to_string())),
            );
            out.insert(
                "value".to_string(),
                decision.value.map_or(Value::Null, Value::String),
            );
            out.insert("quoted".to_string(), Value::Bool(decision.quoted));
            Ok(Value::Object(out))
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_step_labels_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_step_labels_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return -1;
    }
    let caught = std::panic::catch_unwind(|| -> Result<String, String> {
        let text = unsafe { CStr::from_ptr(request) }.to_str().map_err(|_| "invalidRequest".to_string())?;
        let value: Value = serde_json::from_str(text).map_err(|_| "invalidRequest".to_string())?;
        match run(value) {
            Ok(result) => Ok(serde_json::json!({ "ok": true, "result": result }).to_string()),
            Err(code) => Ok(serde_json::json!({ "ok": false, "code": code }).to_string()),
        }
    });
    let answer = match caught {
        Ok(Ok(text)) => text,
        Ok(Err(code)) => serde_json::json!({ "ok": false, "code": code }).to_string(),
        Err(_) => serde_json::json!({ "ok": false, "code": "internal" }).to_string(),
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
