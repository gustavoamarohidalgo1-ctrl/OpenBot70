use serde_json::{Map, Value};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

const TAGS: [(&str, &str); 2] = [("<think>", "</think>"), ("<thinking>", "</thinking>")];

#[derive(Clone)]
pub struct SplitState {
    state: String,
    held: String,
    moved: String,
    close: String,
    search_from: usize,
}

impl Default for SplitState {
    fn default() -> Self {
        Self {
            state: "lead".to_string(),
            held: String::new(),
            moved: String::new(),
            close: String::new(),
            search_from: 0,
        }
    }
}

fn is_js_space(ch: char) -> bool {
    (ch.is_whitespace() && ch != '\u{0085}') || ch == '\u{feff}'
}

fn trim_start_len(text: &str) -> usize {
    text.len() - text.trim_start_matches(is_js_space).len()
}

fn state_object(state: SplitState, thought: String, answer: String) -> Map<String, Value> {
    let mut result = Map::new();
    result.insert("state".to_string(), Value::String(state.state));
    result.insert("held".to_string(), Value::String(state.held));
    result.insert("moved".to_string(), Value::String(state.moved));
    result.insert("close".to_string(), Value::String(state.close));
    result.insert("searchFrom".to_string(), Value::Number(state.search_from.into()));
    result.insert("thought".to_string(), Value::String(thought));
    result.insert("answer".to_string(), Value::String(answer));
    result
}

fn parse_state(request: &Value) -> Result<SplitState, String> {
    let state = request
        .get("state")
        .and_then(Value::as_str)
        .ok_or_else(|| "invalidRequest".to_string())?
        .to_string();
    if !matches!(state.as_str(), "lead" | "inside" | "after" | "answer") {
        return Err("invalidRequest".to_string());
    }
    let held = request
        .get("held")
        .and_then(Value::as_str)
        .ok_or_else(|| "invalidRequest".to_string())?
        .to_string();
    let moved = request
        .get("moved")
        .and_then(Value::as_str)
        .ok_or_else(|| "invalidRequest".to_string())?
        .to_string();
    let close = request
        .get("close")
        .and_then(Value::as_str)
        .ok_or_else(|| "invalidRequest".to_string())?
        .to_string();
    let search_from = request
        .get("searchFrom")
        .and_then(Value::as_u64)
        .ok_or_else(|| "invalidRequest".to_string())? as usize;
    if !close.is_ascii() {
        return Err("invalidRequest".to_string());
    }
    Ok(SplitState {
        state,
        held,
        moved,
        close,
        search_from,
    })
}

impl SplitState {
    pub fn feed(&mut self, text: &str) -> (String, String) {
        if self.state == "answer" {
            return (String::new(), text.to_string());
        }
        self.held.push_str(text);
        if self.state == "lead" {
            let start = trim_start_len(&self.held);
            let lead = &self.held[start..];
            if lead.is_empty() {
                return Default::default();
            }
            let tag = TAGS.iter().find(|(open, _)| lead.starts_with(open));
            match tag {
                None => {
                    if TAGS.iter().any(|(open, _)| open.starts_with(lead)) {
                        return Default::default();
                    }
                    self.state = "answer".to_string();
                    return (String::new(), std::mem::take(&mut self.held));
                }
                Some((open, close)) => {
                    let opened = start + open.len();
                    self.moved = self.held[..opened].to_string();
                    self.held = self.held[opened..].to_string();
                    self.close = close.to_string();
                    self.search_from = 0;
                    self.state = "inside".to_string();
                }
            }
        }
        let mut thought = String::new();
        if self.state == "inside" {
            let search_from = self.held.floor_char_boundary(self.search_from);
            match self.held[search_from..].find(&self.close) {
                None => {
                    let overlap = self.close.len().saturating_sub(1);
                    self.search_from = self.held.floor_char_boundary(self.held.len().saturating_sub(overlap));
                    return Default::default();
                }
                Some(offset) => {
                    let end = search_from + offset;
                    let closed = end + self.close.len();
                    thought = self.held[..end].trim_matches(is_js_space).to_string();
                    self.moved.push_str(&self.held[..closed]);
                    self.held = self.held[closed..].to_string();
                    self.state = "after".to_string();
                }
            }
        }
        let start = trim_start_len(&self.held);
        let answer = self.held[start..].to_string();
        self.moved.push_str(&self.held[..start]);
        self.held = String::new();
        if !answer.is_empty() {
            self.state = "answer".to_string();
        }
        (thought, answer)
    }

    pub fn release(&mut self) -> String {
        let held = std::mem::take(&mut self.held);
        let released = if self.state == "inside" {
            let mut text = std::mem::take(&mut self.moved);
            text.push_str(&held);
            text
        } else {
            held
        };
        self.state = "answer".to_string();
        released
    }
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "feed" => {
            let text = request
                .get("text")
                .and_then(Value::as_str)
                .ok_or_else(|| "invalidRequest".to_string())?;
            let mut state = parse_state(&request)?;
            let (thought, answer) = state.feed(text);
            Ok(Value::Object(state_object(state, thought, answer)))
        }
        "release" => {
            let mut state = parse_state(&request)?;
            let released = state.release();
            let mut result = state_object(state, String::new(), String::new());
            result.insert("released".to_string(), Value::String(released));
            Ok(Value::Object(result))
        }
        _ => Err("invalidRequest".to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_leading_thought_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(clippy::missing_safety_doc, reason = "The safety contract is in native/README.md")]
pub unsafe extern "C" fn openbot_leading_thought_next(request: *const c_char, out: *mut c_char, out_len: usize) -> c_int {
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
