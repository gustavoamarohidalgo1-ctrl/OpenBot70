use serde_json::{Map, Value};
use std::ffi::{CStr, CString};
use std::os::raw::c_char;

fn flag(record: &Map<String, Value>, key: &str) -> bool {
    record.get(key) == Some(&Value::Bool(true))
}

fn dispatch(request: &Value) -> Option<Value> {
    let record = request.as_object()?;
    let op = record.get("op")?.as_str()?;
    let mut result = Map::new();
    let value = match op {
        "piRecord" => {
            let line = record.get("line").and_then(Value::as_str).unwrap_or("");
            match serde_json::from_str::<Value>(line) {
                Ok(parsed) if parsed.as_object().is_some_and(|info| info.get("type").is_some_and(Value::is_string)) => {
                    parsed
                }
                _ => Value::Null,
            }
        }
        "recordDecision" => {
            let code = if record.get("valueType").and_then(Value::as_str) != Some("response") {
                "emit"
            } else if !flag(record, "idIsString") || !flag(record, "hasPending") {
                "ignore"
            } else if flag(record, "successTrue") {
                "resolve"
            } else {
                "reject"
            };
            Value::String(code.to_string())
        }
        "transformErrorBranch" => {
            let hint = record.get("hint").and_then(Value::as_str).unwrap_or("");
            let branch = match hint {
                "message" => "messageHint",
                "stalled" => "stalled",
                "provider_exited" => "providerExited",
                _ => "classify",
            };
            let mut out = Map::new();
            out.insert("branch".to_string(), Value::String(branch.to_string()));
            Value::Object(out)
        }
        "failureTextBranch" => {
            let branch = if flag(record, "messagePresent") && !flag(record, "providerIsPi") && flag(record, "is401") {
                "keyRefused"
            } else if flag(record, "messagePresent") && !flag(record, "providerIsPi") && flag(record, "is402Afford") {
                "lowCredit"
            } else if flag(record, "messagePresent") && !flag(record, "providerIsPi") && flag(record, "is402") {
                "noBalance"
            } else if flag(record, "refusedFound") {
                "refused"
            } else if flag(record, "contextTooSmall") {
                "contextTooSmall"
            } else {
                "redacted"
            };
            let mut out = Map::new();
            out.insert("branch".to_string(), Value::String(branch.to_string()));
            Value::Object(out)
        }
        "daemonGoneDecision" => {
            let mut out = Map::new();
            out.insert(
                "emitExit".to_string(),
                Value::Bool(!flag(record, "stopping") && !flag(record, "exitEmitted")),
            );
            Value::Object(out)
        }
        "daemonCallGuard" => {
            let closed = !flag(record, "childPresent")
                || flag(record, "exitCodePresent")
                || !flag(record, "stdinPresent");
            let mut out = Map::new();
            out.insert("closed".to_string(), Value::Bool(closed));
            Value::Object(out)
        }
        _ => return None,
    };
    result.insert("value".to_string(), value);
    Some(Value::Object(result))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_pi_rpc_v1(input: *const c_char) -> *mut c_char {
    if input.is_null() {
        return std::ptr::null_mut();
    }
    let caught = std::panic::catch_unwind(|| {
        let text = unsafe { CStr::from_ptr(input) }.to_str().ok()?;
        let request: Value = serde_json::from_str(text).ok()?;
        let response = dispatch(&request)?;
        CString::new(response.to_string()).ok().map(CString::into_raw)
    });
    caught.ok().flatten().unwrap_or(std::ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_pi_rpc_records_and_branches() {
        let parsed = dispatch(&serde_json::json!({
            "op": "piRecord",
            "line": "{\"type\":\"response\",\"id\":\"1\",\"success\":true}"
        }))
        .unwrap();
        assert_eq!(parsed["value"]["type"], "response");

        let decision = dispatch(&serde_json::json!({
            "op": "recordDecision",
            "valueType": "response",
            "idIsString": true,
            "hasPending": true,
            "successTrue": true
        }))
        .unwrap();
        assert_eq!(decision["value"], "resolve");

        let branch = dispatch(&serde_json::json!({
            "op": "failureTextBranch",
            "messagePresent": true,
            "providerIsPi": false,
            "is401": true
        }))
        .unwrap();
        assert_eq!(branch["value"]["branch"], "keyRefused");

        let gone = dispatch(&serde_json::json!({
            "op": "daemonGoneDecision",
            "stopping": false,
            "exitEmitted": false
        }))
        .unwrap();
        assert_eq!(gone["value"]["emitExit"], true);
    }
}
