mod replies;

use replies::{Output, Replies};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch, Mutex, Notify};
use tokio::time;

const LINE_LIMIT_BYTES: usize = 256 * 1024 * 1024;
const ACP_COMPACTION_CONTEXT_RATIO: f64 = 0.6;

type Shared = Arc<Mutex<Core>>;
type OutSender = mpsc::UnboundedSender<Value>;

fn ansi_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new("\x1b(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^\x1b\x07]*(?:\x07|\x1b\\\\)|[@-Z\\-_])").unwrap())
}

#[derive(Clone, Serialize)]
struct Failure {
    kind: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Box<Value>>,
}

fn fail(kind: &str, message: String) -> Failure {
    Failure { kind: kind.to_string(), message, code: None, data_kind: None, data: None }
}

async fn emit_protocol_error(out: &OutSender, message: &str) {
    emit_event(out, "protocolError", json!({"message": message})).await;
}

struct Pending {
    sender: oneshot::Sender<Result<Value, Failure>>,
    steer: Option<Value>,
}

struct Core {
    started: bool,
    stopping: bool,
    failed: bool,
    child_pid: Option<u32>,
    stdin_tx: Option<mpsc::Sender<String>>,
    exited: watch::Sender<bool>,
    callback_mode: bool,
    callback_ids: HashMap<String, (Value, String)>,
    state_mode: bool,
    initialized_result: Option<Value>,
    stream_answer: bool,
    notif_tx: Option<mpsc::UnboundedSender<(String, Value)>>,
    pending: HashMap<String, Pending>,
    next_request_id: i64,
    secrets: Vec<String>,
    effort_categories: Vec<String>,
    session_processes_effective: bool,
}

impl Core {
    fn new() -> Self {
        let (exited, _) = watch::channel(false);
        Core {
            started: false,
            stopping: false,
            failed: false,
            child_pid: None,
            stdin_tx: None,
            exited,
            callback_mode: false,
            callback_ids: HashMap::new(),
            state_mode: false,
            initialized_result: None,
            stream_answer: false,
            notif_tx: None,
            pending: HashMap::new(),
            next_request_id: 1,
            secrets: Vec::new(),
            effort_categories: vec!["thought_level".to_string()],
            session_processes_effective: false,
        }
    }
}

fn epoch_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn uuid_string() -> String {
    let mut bytes = [0u8; 16];
    if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
        use std::io::Read;
        let _ = file.read_exact(&mut bytes);
    } else {
        static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let mut x = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed) ^ (std::process::id() as u64) << 32;
        for byte in bytes.iter_mut() {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            *byte = (x & 0xff) as u8;
        }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let joined: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &joined[0..8], &joined[8..12], &joined[12..16], &joined[16..20], &joined[20..32])
}

fn str_field(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(|item| item.as_str()).map(|item| item.to_string())
}

async fn emit(out: &OutSender, value: Value) {
    let _ = out.send(value);
}
async fn emit_event(out: &OutSender, event: &str, params: Value) {
    emit(out, json!({"event": event, "params": params})).await;
}
async fn emit_notification(out: &OutSender, method: &str, params: Value) {
    notify(out, method, params);
}

fn notify(out: &OutSender, method: &str, params: Value) {
    let _ = out.send(json!({"event": "notification", "params": {"method": method, "params": params}}));
}

async fn child_write(shared: &Shared, text: String) -> Result<(), Failure> {
    let sender = {
        let core = shared.lock().await;
        if !core.started {
            return Err(fail("notRunning", "ACP connection is not running.".to_string()));
        }
        core.stdin_tx.clone()
    };
    match sender {
        Some(sender) => sender.send(text).await.map_err(|_| fail("notRunning", "ACP connection is not running.".to_string())),
        None => Err(fail("notRunning", "ACP connection is not running.".to_string())),
    }
}

#[cfg(unix)]
fn signal_group(pid: u32, signal: i32) {
    unsafe {
        libc::kill(-(pid as i32), signal);
    }
}

#[cfg(windows)]
async fn windows_kill_tree(pid: u32) {
    let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().await;
}

fn signal_name(number: i32) -> String {
    match number {
        1 => "SIGHUP".to_string(),
        2 => "SIGINT".to_string(),
        6 => "SIGABRT".to_string(),
        9 => "SIGKILL".to_string(),
        15 => "SIGTERM".to_string(),
        other => other.to_string(),
    }
}

struct Undecided {
    open: usize,
    at: usize,
    newline: bool,
    indented: bool,
}

struct DiagSplitter {
    pending: Vec<char>,
    cursor: usize,
    depth: usize,
    in_string: bool,
    escaped: bool,
    inspect: bool,
    quote: char,
    undecided: Option<Undecided>,
    dropping: bool,
    limit: usize,
}

impl DiagSplitter {
    fn new(limit: usize) -> Self {
        DiagSplitter {
            pending: Vec::new(),
            cursor: 0,
            depth: 0,
            in_string: false,
            escaped: false,
            inspect: false,
            quote: '"',
            undecided: None,
            dropping: false,
            limit,
        }
    }

    fn reset_scan(&mut self) {
        self.cursor = 0;
        self.depth = 0;
        self.in_string = false;
        self.escaped = false;
        self.inspect = false;
        self.undecided = None;
    }

    fn emit_record(&self, record: &[char], out: &mut Vec<String>) {
        let text: String = record.iter().collect();
        let cleaned = ansi_re().replace_all(&text, "").trim().to_string();
        if !cleaned.is_empty() {
            out.push(cleaned);
        }
    }

    fn take_record(&mut self, end: usize, out: &mut Vec<String>) {
        if !self.dropping {
            let record: Vec<char> = self.pending[..end].to_vec();
            self.emit_record(&record, out);
        }
        self.dropping = false;
        self.pending.drain(..=end);
        self.reset_scan();
    }

    fn decide(&mut self, held: &mut Undecided) -> bool {
        while held.at < self.pending.len() {
            let ch = self.pending[held.at];
            if ch == '\n' {
                held.newline = true;
                held.indented = false;
                held.at += 1;
                continue;
            }
            if ch == ' ' || ch == '\t' {
                if held.newline && self.pending[held.at.wrapping_sub(1)] == '\n' {
                    held.indented = true;
                }
                held.at += 1;
                continue;
            }
            if ch == '\r' {
                held.at += 1;
                continue;
            }
            self.undecided = None;
            self.cursor = held.open + 1;
            if ch == '"' || ch == '{' || ch == '[' {
                self.depth = 1;
            } else if held.indented && ch != '}' && ch != ']' {
                self.depth = 1;
                self.inspect = true;
            }
            return true;
        }
        false
    }

    fn scan(&mut self, out: &mut Vec<String>) {
        loop {
            if let Some(mut held) = self.undecided.take()
                && !self.decide(&mut held)
            {
                self.undecided = Some(held);
                return;
            }
            if self.cursor >= self.pending.len() {
                return;
            }
            let ch = self.pending[self.cursor];
            if self.depth > 0 && self.inspect && ch == '\n' {
                let Some(next) = self.pending.get(self.cursor + 1).copied() else { return };
                self.in_string = false;
                self.escaped = false;
                if next != ' ' && next != '\t' && next != '}' && next != ']' {
                    self.take_record(self.cursor, out);
                    continue;
                }
                self.cursor += 1;
                continue;
            }
            if self.depth > 0 {
                if self.in_string {
                    if self.escaped {
                        self.escaped = false;
                    } else if ch == '\\' {
                        self.escaped = true;
                    } else if ch == self.quote {
                        self.in_string = false;
                    }
                } else if ch == '"' || (self.inspect && (ch == '\'' || ch == '`')) {
                    self.in_string = true;
                    self.quote = ch;
                } else if ch == '{' || ch == '[' {
                    self.depth += 1;
                } else if ch == '}' || ch == ']' {
                    self.depth -= 1;
                }
                self.cursor += 1;
                continue;
            }
            if ch == '\n' {
                self.take_record(self.cursor, out);
                continue;
            }
            if ch == '{' || ch == '[' {
                self.undecided = Some(Undecided { open: self.cursor, at: self.cursor + 1, newline: false, indented: false });
                continue;
            }
            self.cursor += 1;
        }
    }

    fn push(&mut self, chunk: &str, out: &mut Vec<String>) {
        self.pending.extend(chunk.chars());
        self.scan(out);
        if self.pending.len() <= self.limit {
            return;
        }
        if !self.dropping {
            let record = self.pending.clone();
            self.emit_record(&record, out);
        }
        self.pending = if self.inspect && self.depth > 0 && self.pending.last() == Some(&'\n') { vec!['\n'] } else { Vec::new() };
        self.cursor = 0;
        if self.undecided.is_some() {
            self.depth = 1;
            self.in_string = false;
            self.escaped = false;
            self.inspect = false;
        }
        self.dropping = true;
    }

    fn flush(&mut self, out: &mut Vec<String>) {
        let record = if self.dropping { Vec::new() } else { self.pending.clone() };
        self.pending.clear();
        self.dropping = false;
        self.reset_scan();
        if !record.is_empty() {
            self.emit_record(&record, out);
        }
    }
}

async fn run_stderr(mut stderr: tokio::process::ChildStderr, ended: Arc<Notify>, out: OutSender) {
    let mut splitter = DiagSplitter::new(64 * 1024);
    let mut buffer = [0u8; 8192];
    loop {
        match stderr.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(count) => {
                emit_event(&out, "output", json!({})).await;
                let text = String::from_utf8_lossy(&buffer[..count]).into_owned();
                let mut records: Vec<String> = Vec::new();
                splitter.push(&text, &mut records);
                for record in records {
                    emit_event(&out, "diagnostic", json!({"message": record})).await;
                }
            }
        }
    }
    let mut records: Vec<String> = Vec::new();
    splitter.flush(&mut records);
    for record in records {
        emit_event(&out, "diagnostic", json!({"message": record})).await;
    }
    ended.notify_one();
}

async fn run_stdout(shared: Shared, state: StateShared, out: OutSender, stdout: tokio::process::ChildStdout) {
    let mut reader = BufReader::new(stdout);
    let mut line: Vec<u8> = Vec::new();
    let mut chunk: Vec<u8> = Vec::new();
    loop {
        chunk.clear();
        match reader.read_until(b'\n', &mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        emit_event(&out, "output", json!({})).await;
        line.extend_from_slice(&chunk);
        if line.len() > LINE_LIMIT_BYTES {
            let pid = {
                let mut core = shared.lock().await;
                core.failed = true;
                core.child_pid
            };
            emit_event(&out, "lineTooLong", json!({})).await;
            if let Some(pid) = pid {
                #[cfg(unix)]
                signal_group(pid, libc::SIGTERM);
                #[cfg(windows)]
                windows_kill_tree(pid).await;
            }
            return;
        }
        if !chunk.ends_with(b"\n") {
            continue;
        }
        let text = String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r']).to_string();
        line.clear();
        if text.is_empty() {
            continue;
        }
        let callback_mode = {
            let core = shared.lock().await;
            core.callback_mode
        };
        if callback_mode
            && let Ok(parsed) = serde_json::from_str::<Value>(&text)
            && parsed.get("method").and_then(|v| v.as_str()).is_some()
            && parsed.get("id").is_some_and(|id| id.is_string() || id.is_number())
        {
            let callback_id = uuid_string();
            let request_id = parsed.get("id").cloned().unwrap_or(Value::Null);
            let method = parsed.get("method").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            let callback_params = parsed.get("params").cloned().unwrap_or(Value::Null);
            let callback_session = callback_params.get("sessionId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            {
                let mut core = shared.lock().await;
                core.callback_ids.insert(callback_id.clone(), (request_id, callback_session.clone()));
            }
            if !callback_session.is_empty() {
                let mut guard = state.lock().await;
                if let Some(session) = guard.sessions.get_mut(&callback_session)
                    && let Some(turn) = session.turn.as_mut()
                {
                    turn.waiting_on_user += 1;
                }
            }
            emit_event(&out, "callback", json!({"callbackId": callback_id, "method": method, "params": callback_params})).await;
            continue;
        }
        let (state_mode, notif_tx) = {
            let core = shared.lock().await;
            (core.state_mode, core.notif_tx.clone())
        };
        if state_mode {
            match serde_json::from_str::<Value>(&text) {
                Err(_) => {
                    emit_protocol_error(&out, "inbound frame is not valid JSON").await;
                    fail_connection(&shared, &state, &out).await;
                    return;
                }
                Ok(parsed) => {
                    if let Some(method) = parsed.get("method").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                        let notification_params = parsed.get("params").cloned().unwrap_or(Value::Null);
                        if method == "session/update" {
                            if let Some(tx) = notif_tx {
                                let _ = tx.send((method, notification_params));
                            }
                        } else {
                            emit_event(&out, "extNotification", json!({"method": method, "params": notification_params})).await;
                        }
                    } else if let Some(id) = parsed.get("id") {
                        resolve_acp_response(&shared, &out, &parsed, id).await;
                    } else {
                        emit_protocol_error(&out, "inbound frame is not a JSON-RPC 2.0 object").await;
                    }
                }
            }
            continue;
        }
        emit_event(&out, "stdout", json!({"line": text})).await;
    }
    let state_mode = {
        let core = shared.lock().await;
        core.state_mode
    };
    if state_mode {
        if !line.is_empty() {
            emit_protocol_error(&out, "inbound frame ended without a newline").await;
        }
        fail_connection(&shared, &state, &out).await;
    }
}

async fn resolve_acp_response(shared: &Shared, out: &OutSender, parsed: &Value, id: &Value) {
    let key = if let Some(number) = id.as_i64() {
        format!("number:{number}")
    } else if let Some(text) = id.as_str() {
        format!("string:{text}")
    } else {
        emit_protocol_error(out, "response has no usable id").await;
        return;
    };
    let (pending, notifications) = {
        let mut core = shared.lock().await;
        (core.pending.remove(&key), core.notif_tx.clone())
    };
    let Some(Pending { sender, steer }) = pending else {
        emit_protocol_error(out, &format!("response for unknown request id {key}")).await;
        return;
    };
    let record = parsed.as_object();
    let has_result = record.is_some_and(|item| item.contains_key("result"));
    let has_error = record.is_some_and(|item| item.contains_key("error"));
    if let (Some(mut steer), Some(tx)) = (steer, notifications) {
        let accepted = !has_error && parsed["result"].is_object() && parsed["result"]["outcome"] != "promptRequired";
        steer["accepted"] = Value::Bool(accepted);
        let _ = tx.send(("__steer".to_string(), steer));
    }
    if has_result == has_error {
        let _ = sender.send(Err(fail("protocol", "response must carry exactly one of result or error".to_string())));
        emit_protocol_error(out, "response must carry exactly one of result or error").await;
        return;
    }
    if has_result {
        let result = parsed.get("result").cloned().unwrap_or(Value::Null);
        if !result.is_object() {
            let _ = sender.send(Err(fail("protocol", "response result must be an object".to_string())));
        } else {
            let _ = sender.send(Ok(result));
        }
        return;
    }
    let error = parsed.get("error").cloned().unwrap_or(Value::Null);
    let valid = error.as_object().is_some_and(|item| item.get("code").and_then(|v| v.as_i64()).is_some() && item.get("message").and_then(|v| v.as_str()).is_some());
    if !valid {
        let _ = sender.send(Err(fail("protocol", "error response has an invalid error object".to_string())));
        return;
    }
    let code = error.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    let message = error.get("message").and_then(|v| v.as_str()).unwrap_or("Unknown error").to_string();
    let data_kind = error.get("data").and_then(|d| d.get("kind")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let data = error.get("data").cloned();
    let _ = sender.send(Err(Failure { kind: "msp".to_string(), message, code: Some(code), data_kind, data: data.map(Box::new) }));
}

async fn start_child(shared: &Shared, state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    {
        let core = shared.lock().await;
        if core.started {
            return Ok(json!({"pid": core.child_pid}));
        }
    }
    let command = str_field(&params, "command").unwrap_or_default();
    let args: Vec<String> = params.get("args").and_then(|v| v.as_array()).map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let mut env: HashMap<String, String> = HashMap::new();
    if let Some(record) = params.get("env").and_then(|v| v.as_object()) {
        for (key, value) in record {
            if let Some(text) = value.as_str() {
                env.insert(key.clone(), text.to_string());
            }
        }
    }
    let mut cmd = Command::new(&command);
    cmd.args(&args).env_clear().envs(env).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    #[cfg(unix)]
    unsafe {
        cmd.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => {
            let message = error.to_string();
            emit_event(&out, "spawnError", json!({"message": message.clone()})).await;
            return Err(fail("spawn", message));
        }
    };
    let pid = child.id();
    let (stdin_tx, mut stdin_rx) = mpsc::channel::<String>(64);
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
    }
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    {
        let mut core = shared.lock().await;
        core.started = true;
        core.stopping = false;
        core.failed = false;
        core.callback_mode = params.get("callbacks").and_then(|v| v.as_bool()).unwrap_or(false);
        core.stream_answer = params.get("streamAnswer").and_then(|v| v.as_bool()).unwrap_or(false);
        if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
            for value in values.iter().filter_map(|item| item.as_str()) {
                if !value.is_empty() && !core.secrets.iter().any(|secret| secret == value) {
                    core.secrets.push(value.to_string());
                }
            }
        }
        core.child_pid = pid;
        core.stdin_tx = Some(stdin_tx);
        let _ = core.exited.send(false);
    }
    emit_event(&out, "started", json!({"pid": pid})).await;
    if let Some(stdout) = stdout {
        let shared_stdout = shared.clone();
        let state_stdout = state.clone();
        let out_stdout = out.clone();
        tokio::spawn(run_stdout(shared_stdout, state_stdout, out_stdout, stdout));
    }
    let ended = Arc::new(Notify::new());
    if let Some(stderr) = stderr {
        let ended_err = ended.clone();
        let out_err = out.clone();
        tokio::spawn(run_stderr(stderr, ended_err, out_err));
    }
    let shared_wait = shared.clone();
    let out_wait = out.clone();
    tokio::spawn(async move {
        let status = child.wait().await;
        let _ = ended.notified().await;
        let (code, signal) = match &status {
            Ok(status) => {
                #[cfg(unix)]
                {
                    use std::os::unix::process::ExitStatusExt;
                    (status.code(), status.signal().map(signal_name))
                }
                #[cfg(not(unix))]
                {
                    (status.code(), None)
                }
            }
            Err(_) => (None, None),
        };
        {
            let mut core = shared_wait.lock().await;
            core.started = false;
            let _ = core.exited.send(true);
        }
        emit_event(&out_wait, "exit", json!({"code": code, "signal": signal})).await;
    });
    Ok(json!({"pid": pid}))
}

async fn stop_child(shared: &Shared) {
    let (pid, exited_receiver) = {
        let mut core = shared.lock().await;
        core.stopping = true;
        core.stdin_tx = None;
        (core.child_pid, core.exited.subscribe())
    };
    let Some(pid) = pid else { return };
    #[cfg(windows)]
    {
        windows_kill_tree(pid).await;
    }
    #[cfg(unix)]
    {
        signal_group(pid, libc::SIGTERM);
        let _ = time::timeout(Duration::from_millis(2_000), async {
            let mut receiver = exited_receiver.clone();
            loop {
                if *receiver.borrow() {
                    break;
                }
                if receiver.changed().await.is_err() {
                    break;
                }
            }
        }).await;
        if !*exited_receiver.borrow() {
            signal_group(pid, libc::SIGKILL);
        }
    }
}

async fn stop_all(shared: &Shared, state: &StateShared) {
    let session_procs: Vec<Arc<Mutex<ProcCore>>> = {
        let guard = state.lock().await;
        guard.sessions.values().filter_map(|session| session.proc.clone()).collect()
    };
    for proc in session_procs {
        stop_session_proc(&proc).await;
    }
    stop_child(shared).await;
}

async fn send_reply(out: &OutSender, request_id: Option<u64>, value: Result<Value, Failure>) {
    let Some(id) = request_id else { return };
    match value {
        Ok(result) => emit(out, json!({"id": id, "result": result})).await,
        Err(error) => emit(out, json!({"id": id, "error": error})).await,
    }
}

struct ProcCore {
    started: bool,
    failed: bool,
    child_pid: Option<u32>,
    stdin_tx: Option<mpsc::Sender<String>>,
    pending: HashMap<String, oneshot::Sender<Result<Value, Failure>>>,
    next_request_id: i64,
    secrets: Vec<String>,
    exited: watch::Sender<bool>,
    initialized_result: Option<Value>,
    stream_answer: bool,
    callback_ids: HashMap<String, (Value, String)>,
    session_id: Option<String>,
}

impl ProcCore {
    fn new() -> Self {
        let (exited, _) = watch::channel(false);
        ProcCore {
            started: false,
            failed: false,
            child_pid: None,
            stdin_tx: None,
            pending: HashMap::new(),
            next_request_id: 1,
            secrets: Vec::new(),
            exited,
            initialized_result: None,
            stream_answer: false,
            callback_ids: HashMap::new(),
            session_id: None,
        }
    }
}

fn compare_versions(left: &str, right: &str) -> std::cmp::Ordering {
    let parse = |value: &str| -> Vec<u64> {
        value
            .split(['.', '-', '+'])
            .map(|part| {
                let digits: String = part.chars().take_while(|ch| ch.is_ascii_digit()).collect();
                digits.parse::<u64>().unwrap_or(0)
            })
            .collect()
    };
    let a = parse(left);
    let b = parse(right);
    for index in 0..a.len().max(b.len()) {
        let av = a.get(index).copied().unwrap_or(0);
        let bv = b.get(index).copied().unwrap_or(0);
        match av.cmp(&bv) {
            std::cmp::Ordering::Equal => {}
            other => return other,
        }
    }
    std::cmp::Ordering::Equal
}

async fn proc_write(proc: &Arc<Mutex<ProcCore>>, text: String) -> Result<(), Failure> {
    let sender = {
        let core = proc.lock().await;
        if !core.started {
            return Err(fail("notRunning", "ACP process is not running.".to_string()));
        }
        core.stdin_tx.clone()
    };
    match sender {
        Some(sender) => sender.send(text).await.map_err(|_| fail("notRunning", "ACP process is not running.".to_string())),
        None => Err(fail("notRunning", "ACP process is not running.".to_string())),
    }
}

async fn acp_request_proc(proc: &Arc<Mutex<ProcCore>>, method: &str, params: Option<Value>) -> Result<Value, Failure> {
    let (id, tx) = {
        let mut core = proc.lock().await;
        if !core.started {
            return Err(fail("notRunning", "ACP process is not running.".to_string()));
        }
        let next = core.next_request_id;
        core.next_request_id += 1;
        let (tx, rx) = oneshot::channel::<Result<Value, Failure>>();
        core.pending.insert(format!("number:{next}"), tx);
        (next, rx)
    };
    let mut frame = json!({"jsonrpc": "2.0", "id": id, "method": method});
    if let Some(params) = params {
        frame.as_object_mut().unwrap().insert("params".to_string(), params);
    }
    if let Err(error) = proc_write(proc, format!("{frame}\n")).await {
        proc.lock().await.pending.remove(&format!("number:{id}"));
        return Err(error);
    }
    match tx.await {
        Ok(result) => result,
        Err(_) => Err(fail("closed", "ACP process closed.".to_string())),
    }
}

async fn stop_session_proc(proc: &Arc<Mutex<ProcCore>>) {
    let (pid, exited_receiver) = {
        let mut core = proc.lock().await;
        core.stdin_tx = None;
        (core.child_pid, core.exited.subscribe())
    };
    let Some(pid) = pid else { return };
    #[cfg(windows)]
    {
        windows_kill_tree(pid).await;
    }
    #[cfg(unix)]
    {
        tokio::time::sleep(std::time::Duration::from_millis(1_000)).await;
        if !*exited_receiver.borrow() {
            signal_group(pid, libc::SIGTERM);
        }
        let _ = tokio::time::timeout(std::time::Duration::from_millis(2_000), async {
            let mut receiver = exited_receiver.clone();
            loop {
                if *receiver.borrow() {
                    break;
                }
                if receiver.changed().await.is_err() {
                    break;
                }
            }
        })
        .await;
        if !*exited_receiver.borrow() {
            signal_group(pid, libc::SIGKILL);
        }
    }
}

async fn run_session_reader(
    state: StateShared,
    out: OutSender,
    proc: Arc<Mutex<ProcCore>>,
    notif_tx: Option<mpsc::UnboundedSender<(String, Value)>>,
    ended: Arc<tokio::sync::Notify>,
    stdout: tokio::process::ChildStdout,
) {
    let mut reader = BufReader::new(stdout);
    let mut line: Vec<u8> = Vec::new();
    let mut chunk: Vec<u8> = Vec::new();
    loop {
        chunk.clear();
        match reader.read_until(b'\n', &mut chunk).await {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        line.extend_from_slice(&chunk);
        if !chunk.ends_with(b"\n") {
            continue;
        }
        let text = String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r']).to_string();
        line.clear();
        if text.is_empty() {
            continue;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&text) else { continue };
        let method_field = parsed.get("method").and_then(|v| v.as_str()).map(|s| s.to_string());
        if let Some(method) = method_field {
            let request_id = parsed.get("id").cloned();
            let callback_params = parsed.get("params").cloned().unwrap_or(Value::Null);
            if request_id.is_some() {
                let callback_id = uuid_string();
                let fallback_session = proc.lock().await.session_id.clone();
                let callback_session = callback_params
                    .get("sessionId")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .or(fallback_session)
                    .unwrap_or_default();
                proc.lock().await.callback_ids.insert(callback_id.clone(), (request_id.unwrap_or(Value::Null), callback_session.clone()));
                if !callback_session.is_empty() {
                    let mut guard = state.lock().await;
                    if let Some(session) = guard.sessions.get_mut(&callback_session)
                        && let Some(turn) = session.turn.as_mut()
                    {
                        turn.waiting_on_user += 1;
                    }
                }
                emit_event(&out, "callback", json!({"callbackId": callback_id, "method": method, "params": callback_params})).await;
                continue;
            }
            if method == "session/update" {
                if let Some(tx) = &notif_tx {
                    let _ = tx.send((method, callback_params));
                }
            } else {
                emit_event(&out, "extNotification", json!({"method": method, "params": callback_params})).await;
            }
            continue;
        }
        if let Some(id) = parsed.get("id").cloned() {
            let key = if let Some(number) = id.as_i64() {
                format!("number:{number}")
            } else if let Some(text_id) = id.as_str() {
                format!("string:{text_id}")
            } else {
                continue;
            };
            let sender = proc.lock().await.pending.remove(&key);
            let Some(sender) = sender else { continue };
            if let Some(result) = parsed.get("result") {
                let _ = sender.send(Ok(result.clone()));
            } else if let Some(error) = parsed.get("error") {
                let code = error.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
                let message = error.get("message").and_then(|v| v.as_str()).unwrap_or("Unknown error").to_string();
                let data_kind = error.get("data").and_then(|d| d.get("kind")).and_then(|v| v.as_str()).map(|s| s.to_string());
                let data = error.get("data").cloned();
                let _ = sender.send(Err(Failure { kind: "msp".to_string(), message, code: Some(code), data_kind, data: data.map(Box::new) }));
            }
        }
    }
    ended.notify_one();
}

async fn spawn_session_proc(
    shared: &Shared,
    state: &StateShared,
    out: OutSender,
    proc: Arc<Mutex<ProcCore>>,
    spec: &Value,
    notif_tx: Option<mpsc::UnboundedSender<(String, Value)>>,
) -> Result<(), Failure> {
    let command = str_field(spec, "command").unwrap_or_default();
    let args: Vec<String> = spec
        .get("args")
        .and_then(|v| v.as_array())
        .map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let cwd = str_field(spec, "cwd").unwrap_or_default();
    let mut env: HashMap<String, String> = HashMap::new();
    if let Some(record) = spec.get("env").and_then(|v| v.as_object()) {
        for (key, value) in record {
            if let Some(text) = value.as_str() {
                env.insert(key.clone(), text.to_string());
            }
        }
    }
    let mut cmd = Command::new(&command);
    cmd.args(&args).env_clear().envs(env).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    if !cwd.is_empty() {
        cmd.current_dir(&cwd);
    }
    #[cfg(unix)]
    unsafe {
        cmd.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => return Err(fail("spawn", error.to_string())),
    };
    let pid = child.id();
    let (stdin_tx, mut stdin_rx) = mpsc::channel::<String>(64);
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            while let Some(text) = stdin_rx.recv().await {
                if stdin.write_all(text.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
    }
    let stdout_ended = Arc::new(tokio::sync::Notify::new());
    if let Some(stdout) = child.stdout.take() {
        let ended = stdout_ended.clone();
        let proc_reader = proc.clone();
        let out_reader = out.clone();
        let state_reader = state.clone();
        let notif_reader = notif_tx.clone();
        tokio::spawn(run_session_reader(state_reader, out_reader, proc_reader, notif_reader, ended, stdout));
    }
    let stderr_ended = Arc::new(tokio::sync::Notify::new());
    if let Some(stderr) = child.stderr.take() {
        let ended = stderr_ended.clone();
        let out_stderr = out.clone();
        tokio::spawn(run_stderr(stderr, ended, out_stderr));
    }
    {
        let mut core = proc.lock().await;
        core.started = true;
        core.failed = false;
        core.child_pid = pid;
        core.stdin_tx = Some(stdin_tx);
        core.stream_answer = spec.get("streamAnswer").and_then(|v| v.as_bool()).unwrap_or(false);
        if let Some(values) = spec.get("secrets").and_then(|v| v.as_array()) {
            core.secrets = values.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        }
        let _ = core.exited.send(false);
    }
    let proc_wait = proc.clone();
    let state_wait = state.clone();
    tokio::spawn(async move {
        let status = child.wait().await;
        let _ = stdout_ended.notified().await;
        let _ = stderr_ended.notified().await;
        let (code, signal) = match &status {
            Ok(status) => {
                #[cfg(unix)]
                {
                    use std::os::unix::process::ExitStatusExt;
                    (status.code(), status.signal().map(signal_name))
                }
                #[cfg(not(unix))]
                {
                    (status.code(), None)
                }
            }
            Err(_) => (None, None),
        };
        let detail = signal.clone().unwrap_or_else(|| code.map(|value| value.to_string()).unwrap_or_else(|| "unknown".to_string()));
        let message = format!("ACP process closed ({detail}).");
        let session_id = {
            let mut core = proc_wait.lock().await;
            core.failed = true;
            core.started = false;
            let _ = core.exited.send(true);
            let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = core.pending.drain().map(|(_, sender)| sender).collect();
            for sender in pending {
                let _ = sender.send(Err(fail("closed", message.clone())));
            }
            core.session_id.clone()
        };
        if let Some(session_id) = session_id {
            let (has_turn, stopped) = {
                let mut guard = state_wait.lock().await;
                match guard.sessions.get_mut(&session_id) {
                    Some(session) => {
                        session.proc_dead = true;
                        let stopped = session.turn.as_ref().is_some_and(TurnState::stopped);
                        (session.turn.is_some(), stopped)
                    }
                    None => (false, false),
                }
            };
            let _ = (code, signal);
            if has_turn
                && let Some(tx) = &notif_tx
            {
                let status = if stopped { "interrupted" } else { "failed" };
                let _ = tx.send(("__finish".to_string(), json!({"sessionId": session_id, "status": status, "message": message, "code": null, "data": null})));
            }
        }
    });
    let _ = shared;
    Ok(())
}

async fn dispatch(shared: Shared, state: StateShared, out: OutSender, message: Value) {
    let request_id = message.get("id").and_then(|v| v.as_u64());
    let method = str_field(&message, "method").unwrap_or_default();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    match method.as_str() {
        "start" => send_reply(&out, request_id, start_child(&shared, &state, out.clone(), params).await).await,
        "send" => {
            let line = str_field(&params, "line").unwrap_or_default();
            let sender = {
                let core = shared.lock().await;
                core.stdin_tx.clone()
            };
            if let Some(sender) = sender {
                let _ = sender.send(format!("{line}\n")).await;
            }
        }
        "stop" => {
            stop_all(&shared, &state).await;
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "ensureHost" => send_reply(&out, request_id, ensure_host(&shared, &state, &out, params).await).await,
        "threadStart" => send_reply(&out, request_id, thread_start(&shared, &state, &out, params).await).await,
        "turnStart" => send_reply(&out, request_id, turn_start(&shared, &state, &out, params).await).await,
        "turnSteer" => send_reply(&out, request_id, turn_steer(&shared, &state, &out, params).await).await,
        "turnInterrupt" => send_reply(&out, request_id, turn_interrupt(&shared, &state, params).await).await,
        "modelList" => send_reply(&out, request_id, model_list(&shared, &state, params).await).await,
        "readSessionSettings" => send_reply(&out, request_id, read_session_settings(&shared, &state, params).await).await,
        "setSessionSetting" => send_reply(&out, request_id, set_session_setting(&shared, &state, &out, params).await).await,
        "releaseThread" => send_reply(&out, request_id, release_thread(&shared, &state, params).await).await,
        "readHistory" => send_reply(&out, request_id, read_history(&shared, &state, params).await).await,
        "extMethod" => {
            let method_name = str_field(&params, "method").unwrap_or_default();
            let ext_params = params.get("params").cloned().unwrap_or(Value::Null);
            let result = if method_name == "_session/steering" && params["steer"].is_object() {
                steer_session(&shared, &state, ext_params, &params["steer"]).await
            } else {
                acp_request(&shared, &method_name, Some(ext_params)).await
            };
            send_reply(&out, request_id, result).await;
        }
        "authenticate" => {
            let method_id = str_field(&params, "methodId").unwrap_or_default();
            send_reply(&out, request_id, acp_request(&shared, "authenticate", Some(json!({"methodId": method_id}))).await).await;
        }
        "callbackResult" => {
            let callback_id = str_field(&params, "callbackId").unwrap_or_default();
            let result = params.get("result").cloned().unwrap_or(Value::Null);
            let found = {
                let mut core = shared.lock().await;
                core.callback_ids.remove(&callback_id)
            };
            if let Some((request_id_value, callback_session)) = found {
                decrement_waiting(&state, &callback_session).await;
                let _ = child_write(&shared, format!("{}\n", json!({"jsonrpc": "2.0", "id": request_id_value, "result": result}))).await;
            } else {
                let procs: Vec<Arc<Mutex<ProcCore>>> = {
                    let guard = state.lock().await;
                    guard.sessions.values().filter_map(|session| session.proc.clone()).collect()
                };
                for proc in procs {
                    let found_session = proc.lock().await.callback_ids.remove(&callback_id);
                    if let Some((request_id_value, callback_session)) = found_session {
                        decrement_waiting(&state, &callback_session).await;
                        let _ = proc_write(&proc, format!("{}\n", json!({"jsonrpc": "2.0", "id": request_id_value, "result": result}))).await;
                        break;
                    }
                }
            }
        }
        "callbackError" => {
            let callback_id = str_field(&params, "callbackId").unwrap_or_default();
            let error = params.get("error").cloned().unwrap_or(Value::Null);
            let found = {
                let mut core = shared.lock().await;
                core.callback_ids.remove(&callback_id)
            };
            if let Some((request_id_value, callback_session)) = found {
                decrement_waiting(&state, &callback_session).await;
                let _ = child_write(&shared, format!("{}\n", json!({"jsonrpc": "2.0", "id": request_id_value, "error": error}))).await;
            } else {
                let procs: Vec<Arc<Mutex<ProcCore>>> = {
                    let guard = state.lock().await;
                    guard.sessions.values().filter_map(|session| session.proc.clone()).collect()
                };
                for proc in procs {
                    let found_session = proc.lock().await.callback_ids.remove(&callback_id);
                    if let Some((request_id_value, callback_session)) = found_session {
                        decrement_waiting(&state, &callback_session).await;
                        let _ = proc_write(&proc, format!("{}\n", json!({"jsonrpc": "2.0", "id": request_id_value, "error": error}))).await;
                        break;
                    }
                }
            }
        }
        _ => {
            send_reply(&out, request_id, Err(fail("unknown", format!("Unknown daemon method: {method}")))).await;
        }
    }
}

fn state_fail(code: &str) -> Failure {
    Failure { kind: "state".to_string(), message: code.to_string(), code: None, data_kind: Some(code.to_string()), data: None }
}

async fn steer_session(shared: &Shared, state: &StateShared, params: Value, steer: &Value) -> Result<Value, Failure> {
    let session_id = str_field(&params, "sessionId").unwrap_or_default();
    let message_id = steer["messageId"].as_str();
    let marker = {
        let mut guard = state.lock().await;
        let turn = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut());
        let Some(turn) = turn.filter(|turn| steer["turnId"] == turn.id && !turn.stopped() && !turn.original_done) else {
            return Ok(json!({"outcome": "promptRequired"}));
        };
        let reply_id = turn.replies.begin_steer(message_id);
        json!({"sessionId": session_id, "turnId": turn.id, "messageId": message_id, "replyId": reply_id})
    };
    let result = request_with_marker(shared, "_session/steering", Some(params), Some(marker)).await;
    if result.is_err() {
        let mut guard = state.lock().await;
        if let Some(turn) = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut())
            && steer["turnId"] == turn.id
        {
            turn.replies.end_steer(message_id, None, false);
        }
    }
    result
}

async fn acp_request(shared: &Shared, method: &str, params: Option<Value>) -> Result<Value, Failure> {
    request_with_marker(shared, method, params, None).await
}

async fn request_with_marker(shared: &Shared, method: &str, params: Option<Value>, steer: Option<Value>) -> Result<Value, Failure> {
    let id = {
        let mut core = shared.lock().await;
        if !core.started {
            return Err(fail("notRunning", "ACP connection is not running.".to_string()));
        }
        let id = core.next_request_id;
        core.next_request_id += 1;
        id
    };
    let (tx, rx) = oneshot::channel::<Result<Value, Failure>>();
    {
        let mut core = shared.lock().await;
        core.pending.insert(format!("number:{id}"), Pending { sender: tx, steer });
    }
    let mut frame = Map::new();
    frame.insert("jsonrpc".to_string(), Value::String("2.0".to_string()));
    frame.insert("id".to_string(), json!(id));
    frame.insert("method".to_string(), Value::String(method.to_string()));
    if let Some(params) = params {
        frame.insert("params".to_string(), params);
    }
    if let Err(error) = child_write(shared, format!("{}\n", Value::Object(frame))).await {
        let mut core = shared.lock().await;
        core.pending.remove(&format!("number:{id}"));
        return Err(error);
    }
    match rx.await {
        Ok(result) => result,
        Err(_) => Err(fail("protocol", "connection is closed".to_string())),
    }
}

async fn finish_pending(shared: &Shared, message: &str) {
    let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = {
        let mut core = shared.lock().await;
        core.pending.drain().map(|(_, request)| request.sender).collect()
    };
    for sender in pending {
        let _ = sender.send(Err(fail("protocol", message.to_string())));
    }
}

struct TurnState {
    id: String,
    replies: Replies,
    tools: HashMap<String, Value>,
    stop: watch::Sender<bool>,
    waiting_on_user: i64,
    started_at: f64,
    prompt_text: String,
    steer_pending: usize,
    steer_done: usize,
    original_done: bool,
    original_status: String,
    original_message: Option<String>,
    original_code: Option<i64>,
    original_data: Option<Value>,
    original_usage: Option<Value>,
    original_run: Option<String>,
    steer_usage: Option<Value>,
    steer_run: Option<String>,
    steer_failed: Option<(String, Option<i64>, Option<Value>)>,
    prompt_run_key: Option<String>,
    holds_turn_while_asking: bool,
    usage_from_meta: bool,
    empty_answer_pattern: Option<String>,
    chunk_failure: Option<(String, String)>,
    noise_pattern: Option<regex::Regex>,
    sign_in_lost_pattern: Option<regex::Regex>,
    sign_in_lost_message: Option<String>,
    plan_used_up_pattern: Option<regex::Regex>,
    plan_used_up_message: Option<String>,
    connection_lost_pattern: Option<regex::Regex>,
    connection_lost_message: Option<String>,
}

impl TurnState {
    fn stopped(&self) -> bool {
        *self.stop.borrow()
    }
}

struct StoredTurn {
    id: String,
    status: String,
    started_at: f64,
    items: Vec<Value>,
}

struct SessionState {
    config_options: Vec<Value>,
    current_model: Option<String>,
    context_used: Option<f64>,
    turn: Option<TurnState>,
    completed_turns: Vec<StoredTurn>,
    proc: Option<Arc<Mutex<ProcCore>>>,
    proc_dead: bool,
    restore: Option<(&'static str, Value)>,
    needs_resume: bool,
}

struct State {
    sessions: HashMap<String, SessionState>,
    failed: bool,
}

type StateShared = Arc<Mutex<State>>;

async fn fail_connection(shared: &Shared, state: &StateShared, out: &OutSender) {
    {
        let mut guard = state.lock().await;
        if guard.failed {
            return;
        }
        guard.failed = true;
    }
    emit_event(out, "exit", json!({"messageCode": "connectionFailed"})).await;
    finish_pending(shared, "connection closed").await;
    let pid = {
        let core = shared.lock().await;
        core.child_pid
    };
    if let Some(pid) = pid {
        #[cfg(unix)]
        signal_group(pid, libc::SIGTERM);
        #[cfg(windows)]
        windows_kill_tree(pid).await;
    }
}

async fn merge_secrets(shared: &Shared, values: &[String]) {
    let mut core = shared.lock().await;
    for value in values {
        if !value.is_empty() && !core.secrets.contains(value) {
            core.secrets.push(value.clone());
        }
    }
}

async fn secrets_snapshot(shared: &Shared) -> Vec<String> {
    let core = shared.lock().await;
    core.secrets.clone()
}

fn mask_values(text: &str, secrets: &[String]) -> String {
    let mut result = text.to_string();
    for secret in secrets {
        if secret.chars().count() < 4 || matches!(secret.to_lowercase().as_str(), "true" | "false" | "null" | "none") {
            continue;
        }
        result = result.replace(secret.as_str(), "•••");
    }
    result
}

fn mime_for_path(path: &str) -> String {
    let extension = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        _ => "application/octet-stream",
    }
    .to_string()
}

async fn acp_prompt(input: &Value, accepts_audio: bool) -> Result<Vec<Value>, Failure> {
    use base64::Engine;
    let mut blocks: Vec<Value> = Vec::new();
    if let Some(items) = input.as_array() {
        for item in items {
            let Some(record) = item.as_object() else { continue };
            let kind = record.get("type").and_then(|v| v.as_str()).unwrap_or_default();
            if kind == "text"
                && let Some(text) = record.get("text").and_then(|v| v.as_str())
            {
                blocks.push(json!({"type": "text", "text": text}));
            } else if kind == "mention"
                && let Some(path) = record.get("path").and_then(|v| v.as_str())
            {
                blocks.push(json!({"type": "text", "text": format!("Attached local file: {path}")}));
                let mime = mime_for_path(path);
                if accepts_audio && mime.starts_with("audio/") {
                    let bytes = tokio::fs::read(path).await.map_err(|error| fail("io", error.to_string()))?;
                    blocks.push(json!({"type": "audio", "data": base64::engine::general_purpose::STANDARD.encode(bytes), "mimeType": mime}));
                }
            } else if kind == "localImage"
                && let Some(path) = record.get("path").and_then(|v| v.as_str())
            {
                let bytes = tokio::fs::read(path).await.map_err(|error| fail("io", error.to_string()))?;
                blocks.push(json!({"type": "image", "data": base64::engine::general_purpose::STANDARD.encode(bytes), "mimeType": mime_for_path(path), "uri": path}));
            }
        }
    }
    if blocks.is_empty() {
        return Err(state_fail("acpEmptyInput"));
    }
    Ok(blocks)
}

#[allow(clippy::too_many_arguments)]
async fn finish_turn(shared: &Shared, state: &StateShared, out: &OutSender, session_id: &str, status: &str, error_message: Option<String>, error_code: Option<i64>, error_data: Option<Value>) {
    let secrets = secrets_snapshot(shared).await;
    let taken: Option<(TurnState, Vec<Value>)> = {
        let mut guard = state.lock().await;
        if let Some(session) = guard.sessions.get_mut(session_id)
            && let Some(mut turn) = session.turn.take()
        {
            let mut stored_items: Vec<Value> = Vec::new();
            if !turn.prompt_text.is_empty() {
                stored_items.push(json!({"id": format!("{}:user", turn.id), "type": "userMessage", "content": [{"type": "inputText", "text": turn.prompt_text}]}));
            }
            let output = Output { out, session: session_id, turn: &turn.id, secrets: &secrets };
            turn.replies.finish(&output, "final_answer");
            stored_items.append(&mut turn.replies.completed);
            Some((turn, stored_items))
        } else {
            None
        }
    };
    let Some((turn, mut stored_items)) = taken else { return };
    let chunk_failure = if status == "completed" { turn.chunk_failure.clone() } else { None };
    let effective_status = if chunk_failure.is_some() { "failed" } else { status };
    let effective_message = match &chunk_failure {
        Some((message, _)) => Some(message.clone()),
        None => error_message,
    };
    let effective_cause = match &chunk_failure {
        Some((_, cause)) => cause.as_str(),
        None => "provider_internal_error",
    };
    for item in turn.tools.values() {
        emit_notification(out, "item/completed", json!({"threadId": session_id, "turnId": turn.id, "item": mask_values_in_item(item, &secrets)})).await;
        stored_items.push(mask_values_in_item(item, &secrets));
    }
    if effective_status == "failed" {
        let message = effective_message.unwrap_or_else(|| "turn failed".to_string());
        let mut error_params = json!({"threadId": session_id, "turnId": turn.id, "message": mask_values(&message, &secrets), "causeCode": effective_cause});
        if let Some(code) = error_code {
            error_params.as_object_mut().unwrap().insert("_errorCode".to_string(), json!(code));
        }
        if let Some(data) = error_data {
            error_params.as_object_mut().unwrap().insert("_errorData".to_string(), data);
        }
        emit_notification(out, "error", error_params).await;
    }
    {
        let mut guard = state.lock().await;
        if let Some(session) = guard.sessions.get_mut(session_id) {
            session.completed_turns.push(StoredTurn { id: turn.id.clone(), status: effective_status.to_string(), started_at: turn.started_at, items: stored_items });
        }
    }
    let mut completed = json!({"id": turn.id, "status": effective_status});
    let unread = turn.replies.unread();
    if !turn.stopped() && !unread.is_empty() {
        completed["unreadSteers"] = json!(unread);
    }
    emit_notification(out, "turn/completed", json!({"threadId": session_id, "turn": completed})).await;
}

fn mask_values_in_item(item: &Value, secrets: &[String]) -> Value {
    let mut out = item.clone();
    if let Some(record) = out.as_object_mut() {
        for field in ["text", "tool", "args", "visibleOutput", "commandText", "failureReason", "result"] {
            if let Some(Value::String(text)) = record.get(field).cloned() {
                record.insert(field.to_string(), Value::String(mask_values(&text, secrets)));
            }
        }
        if let Some(Value::Array(summary)) = record.get("summary").cloned() {
            let masked: Vec<Value> = summary.iter().map(|entry| match entry.as_str() {
                Some(text) => Value::String(mask_values(text, secrets)),
                None => entry.clone(),
            }).collect();
            record.insert("summary".to_string(), Value::Array(masked));
        }
    }
    out
}

async fn handle_session_update(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<(), Failure> {
    let secrets = secrets_snapshot(shared).await;
    let session_id = match params.get("sessionId").and_then(|v| v.as_str()) {
        Some(id) => id.to_string(),
        None => return Ok(()),
    };
    let update = match params.get("update").and_then(|v| v.as_object()) {
        Some(update) => update.clone(),
        None => return Ok(()),
    };
    let kind = update.get("sessionUpdate").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if kind == "config_option_update" {
        let options = update.get("configOptions").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        {
            let mut guard = state.lock().await;
            if let Some(session) = guard.sessions.get_mut(&session_id) {
                session.current_model = options.iter().find(|option| option.get("category").and_then(|v| v.as_str()) == Some("model")).and_then(|option| option.get("currentValue")).and_then(|v| v.as_str()).map(|s| s.to_string());
                session.config_options = options;
            }
        }
        publish_session_settings(shared, state, out, &session_id).await;
        return Ok(());
    }
    if kind == "usage_update" {
        let used = update.get("used").and_then(|v| v.as_f64());
        let size = update.get("size").and_then(|v| v.as_f64());
        if let (Some(used), Some(size)) = (used, size)
            && used.is_finite()
            && used >= 0.0
            && size > 0.0
        {
            let previous = {
                let mut guard = state.lock().await;
                guard.sessions.get_mut(&session_id).and_then(|session| session.context_used.replace(used))
            };
            if previous.is_some_and(|last| used < last * ACP_COMPACTION_CONTEXT_RATIO) {
                emit_notification(out, "thread/compacted", json!({"threadId": session_id})).await;
            }
            emit_notification(out, "thread/tokenUsage/updated", json!({"threadId": session_id, "tokenUsage": {"last": {"totalTokens": used}, "modelContextWindow": size}})).await;
        }
        return Ok(());
    }
    if kind == "compaction_update" && update.get("status").and_then(|v| v.as_str()) == Some("completed") {
        if let Some(session) = state.lock().await.sessions.get_mut(&session_id) {
            session.context_used = None;
        }
        emit_notification(out, "thread/compacted", json!({"threadId": session_id, "_update": Value::Object(update.clone())})).await;
        return Ok(());
    }
    if kind == "session_info_update" {
        if update.get("_meta").is_some_and(|meta| meta["opencode/retry"]["attempt"].is_number()) {
            let mut guard = state.lock().await;
            if let Some(turn) = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut())
                && !turn.stopped()
            {
                turn.replies.retry(&Output { out, session: &session_id, turn: &turn.id, secrets: &secrets });
            }
        }
        emit_notification(out, "session_info_update", json!({"threadId": session_id, "_update": Value::Object(update.clone())})).await;
        return Ok(());
    }
    if matches!(kind.as_str(), "agent_message_chunk" | "agent_thought_chunk" | "tool_call") {
        let mut guard = state.lock().await;
        let Some(turn) = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut()) else { return Ok(()) };
        turn.replies.activity();
    }
    if kind == "agent_message_chunk" {
        let text = update.get("content").and_then(|c| c.get("text")).and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let matched_failure: Option<(String, String)> = {
            let guard = state.lock().await;
            match guard.sessions.get(&session_id).and_then(|session| session.turn.as_ref()) {
                Some(turn) if turn.noise_pattern.as_ref().is_some_and(|pattern| pattern.is_match(&text)) => return Ok(()),
                Some(turn) if turn.sign_in_lost_pattern.as_ref().is_some_and(|pattern| pattern.is_match(&text)) => {
                    turn.sign_in_lost_message.clone().map(|message| (message, "authentication".to_string()))
                }
                Some(turn) if turn.plan_used_up_pattern.as_ref().is_some_and(|pattern| pattern.is_match(&text)) => {
                    turn.plan_used_up_message.clone().map(|message| (message, "usage_limit".to_string()))
                }
                Some(turn) if turn.connection_lost_pattern.as_ref().is_some_and(|pattern| pattern.is_match(&text)) => {
                    turn.connection_lost_message.clone().map(|message| (message, "network".to_string()))
                }
                _ => None,
            }
        };
        if let Some((message, cause)) = matched_failure {
            let mut guard = state.lock().await;
            if let Some(turn) = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut()) {
                turn.chunk_failure = Some((message, cause));
            }
            return Ok(());
        }
        let mut guard = state.lock().await;
        if let Some(turn) = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut()) {
            let output = Output { out, session: &session_id, turn: &turn.id, secrets: &secrets };
            turn.replies.message(&output, update.get("messageId").and_then(Value::as_str), &text);
        }
        return Ok(());
    }
    if kind == "agent_thought_chunk" {
        let text = update.get("content").and_then(|c| c.get("text")).and_then(Value::as_str).unwrap_or_default();
        let mut guard = state.lock().await;
        if let Some(turn) = guard.sessions.get_mut(&session_id).and_then(|session| session.turn.as_mut()) {
            turn.replies.think(&Output { out, session: &session_id, turn: &turn.id, secrets: &secrets }, text);
        }
        return Ok(());
    }
    if kind == "tool_call" || kind == "tool_call_update" {
        let tool_call_id = update.get("toolCallId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        if tool_call_id.is_empty() {
            return Ok(());
        }
        let status = update.get("status").and_then(|v| v.as_str()).map(|s| s.to_string());
        let completed = matches!(status.as_deref(), Some("completed") | Some("failed"));
        let (turn_id, item, file_paths) = {
            let mut guard = state.lock().await;
            let Some(session) = guard.sessions.get_mut(&session_id) else { return Ok(()) };
            let Some(turn) = session.turn.as_mut() else { return Ok(()) };
            if kind == "tool_call" {
                turn.replies.finish(&Output { out, session: &session_id, turn: &turn.id, secrets: &secrets }, "commentary");
            }
            let mut item = turn.tools.get(&tool_call_id).cloned().unwrap_or_else(|| json!({"id": tool_call_id, "type": "toolCall"}));
            let record = item.as_object_mut().unwrap();
            record.insert("type".to_string(), Value::String("toolCall".to_string()));
            if let Some(name) = update.get("name").and_then(|v| v.as_str()).or_else(|| update.get("title").and_then(|v| v.as_str())) {
                record.insert("name".to_string(), Value::String(mask_values(name, &secrets)));
            } else if !record.contains_key("name") {
                record.insert("name".to_string(), Value::String("tool".to_string()));
            }
            let tool_kind = update.get("kind").and_then(|v| v.as_str()).unwrap_or("other").to_string();
            record.insert("toolKind".to_string(), Value::String(tool_kind));
            if let Some(status_value) = &status {
                record.insert("status".to_string(), Value::String(status_value.clone()));
            }
            if let Some(raw) = update.get("rawInput") {
                record.insert("arguments".to_string(), raw.clone());
            }
            if let Some(raw) = update.get("rawOutput") {
                record.insert("result".to_string(), raw.clone());
            }
            if status.as_deref() == Some("failed")
                && let Some(content) = update.get("content")
            {
                record.insert("error".to_string(), content.clone());
            }
            let item_value = Value::Object(record.clone());
            if completed {
                turn.tools.remove(&tool_call_id);
                turn.replies.completed.push(mask_values_in_item(&item_value, &secrets));
            } else {
                turn.tools.insert(tool_call_id.clone(), item_value.clone());
            }
            let paths: Vec<Value> = update.get("locations").and_then(|v| v.as_array()).map(|items| items.iter().filter_map(|entry| entry.get("path").cloned()).collect()).unwrap_or_default();
            (turn.id.clone(), item_value, paths)
        };
        emit_notification(out, if completed { "item/completed" } else { "item/started" }, json!({"threadId": session_id, "turnId": turn_id, "filePaths": file_paths, "item": mask_values_in_item(&item, &secrets), "_update": Value::Object(update.clone())})).await;
        return Ok(());
    }
    if kind == "plan" {
        let steps: Vec<Value> = update.get("entries").and_then(|v| v.as_array()).map(|entries| {
            entries.iter().filter_map(|entry| {
                let content = entry.get("content").and_then(|v| v.as_str())?;
                let status = match entry.get("status").and_then(|v| v.as_str()) {
                    Some("completed") => "completed",
                    Some("inProgress") | Some("in_progress") => "inProgress",
                    _ => "pending",
                };
                Some(json!({"step": mask_values(content, &secrets), "status": status}))
            }).collect()
        }).unwrap_or_default();
        let turn_id = {
            let guard = state.lock().await;
            guard.sessions.get(&session_id).and_then(|session| session.turn.as_ref().map(|turn| turn.id.clone()))
        };
        if let Some(turn_id) = turn_id {
            emit_notification(out, "turn/plan/updated", json!({"threadId": session_id, "turnId": turn_id, "explanation": null, "plan": steps})).await;
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn emit_usage_notification(out: &OutSender, session_id: &str, turn_id: &str, usage: Option<Value>) {
    if let Some(usage) = usage.filter(|usage| usage.is_object()) {
        emit_notification(
            out,
            "openbot/usage",
            json!({"threadId": session_id, "turnId": turn_id, "promptId": uuid_string(), "usage": usage}),
        )
        .await;
    }
}

#[allow(clippy::too_many_arguments)]
async fn handle_prompt_finish(
    shared: &Shared,
    state: &StateShared,
    out: &OutSender,
    session_id: &str,
    turn_id: &str,
    status: &str,
    message: Option<String>,
    code: Option<i64>,
    data: Option<Value>,
    usage: Option<Value>,
    steer: bool,
    run: Option<String>,
) {
    if turn_id.is_empty() {
        emit_usage_notification(out, session_id, turn_id, usage).await;
        finish_turn(shared, state, out, session_id, status, message, code, data).await;
        return;
    }
    let decision = {
        let mut guard = state.lock().await;
        let Some(session) = guard.sessions.get_mut(session_id) else { return };
        let Some(turn) = session.turn.as_mut() else { return };
        if turn.id != turn_id {
            return;
        }
        let mut decision = None;
        if steer {
            turn.steer_pending = turn.steer_pending.saturating_sub(1);
            if status == "failed" {
                if turn.steer_failed.is_none() {
                    turn.steer_failed = Some((message.clone().unwrap_or_default(), code, data.clone()));
                }
            } else {
                turn.steer_done += 1;
                turn.steer_usage = usage.clone();
                turn.steer_run = run.clone();
            }
            if !turn.original_done || turn.steer_pending > 0 {
                return;
            }
        } else {
            turn.original_done = true;
            turn.original_status = status.to_string();
            turn.original_message = message.clone();
            turn.original_code = code;
            turn.original_data = data.clone();
            turn.original_usage = usage.clone();
            turn.original_run = run.clone();
            if status == "failed" {
                decision = Some((Vec::new(), status.to_string(), message, code, data));
            } else if turn.steer_pending > 0 {
                return;
            }
        }
        if decision.is_none() {
            if let Some((fail_message, fail_code, fail_data)) = turn.steer_failed.clone() {
                let usages = vec![turn.original_usage.clone()];
                decision = Some((usages, "failed".to_string(), Some(fail_message), fail_code, fail_data));
            } else if turn.steer_done == 0 {
                let usages = vec![turn.original_usage.clone()];
                decision = Some((usages, turn.original_status.clone(), turn.original_message.clone(), turn.original_code, turn.original_data.clone()));
            } else if turn.original_run.is_none() || turn.steer_run != turn.original_run {
                let usages = vec![turn.original_usage.clone(), turn.steer_usage.clone()];
                decision = Some((usages, turn.original_status.clone(), turn.original_message.clone(), turn.original_code, turn.original_data.clone()));
            } else {
                let usages = vec![turn.steer_usage.clone()];
                decision = Some((usages, turn.original_status.clone(), turn.original_message.clone(), turn.original_code, turn.original_data.clone()));
            }
        }
        decision
    };
    let Some((usages, finish_status, finish_message, finish_code, finish_data)) = decision else { return };
    for usage in usages {
        emit_usage_notification(out, session_id, turn_id, usage).await;
    }
    finish_turn(shared, state, out, session_id, &finish_status, finish_message, finish_code, finish_data).await;
}

#[allow(clippy::too_many_arguments)]
async fn prompt_task(shared: Shared, state: StateShared, out: OutSender, session_id: String, turn_id: String, blocks: Vec<Value>, holds_turn_while_asking: bool, usage_from_meta: bool, empty_answer_pattern: Option<String>, steer: bool, prompt_run_key: Option<String>, session_proc: Option<Arc<Mutex<ProcCore>>>) {
    let mut stop = {
        let guard = state.lock().await;
        let Some(turn) = guard.sessions.get(&session_id).and_then(|session| session.turn.as_ref()) else { return };
        if turn.id != turn_id { return; }
        turn.stop.subscribe()
    };
    let request = async {
        let prompt = Some(json!({"sessionId": session_id, "prompt": blocks}));
        match &session_proc {
            Some(proc) => acp_request_proc(proc, "session/prompt", prompt).await,
            None => acp_request(&shared, "session/prompt", prompt).await,
        }
    };
    let result = tokio::select! {
        result = request => result,
        timed_out = stop_deadline(&mut stop) => {
            if !timed_out { return; }
            let mut guard = state.lock().await;
            let Some(session) = guard.sessions.get_mut(&session_id) else { return };
            if !session.turn.as_ref().is_some_and(|turn| turn.id == turn_id) { return; }
            session.needs_resume = session.restore.is_some();
            Ok(json!({"stopReason": "cancelled"}))
        }
    };
    let mut error_code = match &result {
        Err(error) => error.code,
        Ok(_) => None,
    };
    let mut error_data = match &result {
        Err(error) => error.data.as_deref().cloned(),
        Ok(_) => None,
    };
    let (status, message, usage_value, run_value) = match result {
        Ok(response) => {
            let usage = if usage_from_meta {
                response
                    .get("_meta")
                    .and_then(|meta| meta.get("usage"))
                    .filter(|usage| usage.is_object())
                    .cloned()
            } else {
                response.get("usage").filter(|usage| usage.is_object()).cloned()
            };
            let run_id = prompt_run_key.as_ref().and_then(|key| {
                response
                    .get("_meta")
                    .and_then(|meta| meta.get(key))
                    .and_then(|value| value.as_str())
                    .map(|text| text.to_string())
            });
            let stop_reason = response.get("stopReason").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            if holds_turn_while_asking && stop_reason == "end_turn" {
                loop {
                    let waiting = {
                        let guard = state.lock().await;
                        guard.sessions.get(&session_id).and_then(|session| session.turn.as_ref().map(|turn| (turn.waiting_on_user, turn.stopped())))
                    };
                    match waiting {
                        Some((0, _)) | None => break,
                        Some((_, true)) => break,
                        _ => {}
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                }
            }
            let stopped = {
                let guard = state.lock().await;
                guard.sessions.get(&session_id).and_then(|session| session.turn.as_ref().map(TurnState::stopped)).unwrap_or(false)
            };
            let base = match stop_reason.as_str() {
                "end_turn" => (if stopped { "interrupted" } else { "completed" }, None),
                "cancelled" => (if stopped { "interrupted" } else { "failed" }, Some("cancelled".to_string())),
                other => ("failed", Some(other.to_string())),
            };
            (base.0, base.1, usage, run_id)
        }
        Err(error) => {
            let mut status = "failed";
            let mut message = Some(error.message.clone());
            if let Some(pattern) = &empty_answer_pattern
                && let Ok(expression) = regex::Regex::new(pattern)
                && expression.is_match(&error.message)
            {
                let has_output = {
                    let guard = state.lock().await;
                    guard.sessions.get(&session_id).and_then(|session| session.turn.as_ref()).is_some_and(|turn| {
                        turn.replies.has_output() || !turn.tools.is_empty()
                    })
                };
                if has_output {
                    status = "completed";
                    message = None;
                    error_code = None;
                    error_data = None;
                }
            }
            (status, message, None, None)
        }
    };
    let tx = {
        let core = shared.lock().await;
        core.notif_tx.clone()
    };
    match tx {
        Some(tx) => {
            let _ = tx.send(("__finish".to_string(), json!({"sessionId": session_id, "status": status, "message": message, "code": error_code, "data": error_data, "turnId": turn_id, "usage": usage_value, "steer": steer, "run": run_value})));
        }
        None => {
            handle_prompt_finish(&shared, &state, &out, &session_id, &turn_id, status, message, error_code, error_data, usage_value, steer, run_value).await;
        }
    }
}

async fn ensure_host(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    if let Some(categories) = params.get("effortCategories").and_then(|v| v.as_array()) {
        let categories: Vec<String> = categories.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        if !categories.is_empty() {
            shared.lock().await.effort_categories = categories;
        }
    }
    if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
        let secrets: Vec<String> = values.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        merge_secrets(shared, &secrets).await;
    }
    let cached = {
        let core = shared.lock().await;
        core.initialized_result.clone()
    };
    if let Some(result) = cached {
        return Ok(result);
    }
    {
        let mut core = shared.lock().await;
        core.state_mode = true;
    }
    let started = {
        let core = shared.lock().await;
        core.started
    };
    if !started {
        let start_params = params.get("start").cloned().unwrap_or_else(|| json!({}));
        start_child(shared, state, out.clone(), start_params).await?;
        let mut core = shared.lock().await;
        core.state_mode = true;
    }
    let init_params = params.get("initializeParams").cloned().unwrap_or_else(|| json!({}));
    let result = acp_request(shared, "initialize", Some(init_params)).await?;
    {
        let mut core = shared.lock().await;
        core.initialized_result = Some(result.clone());
        let version = result
            .get("agentInfo")
            .and_then(|info| info.get("version"))
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string();
        let flag = params.get("sessionProcesses").and_then(|v| v.as_bool()).unwrap_or(false);
        let before = params.get("sessionProcessesBefore").and_then(|v| v.as_str()).unwrap_or_default();
        core.session_processes_effective =
            flag || (!before.is_empty() && !version.is_empty() && compare_versions(&version, before) == std::cmp::Ordering::Less);
    }
    Ok(result)
}

fn current_model_of(response: &Value) -> Option<String> {
    let config_options = response.get("configOptions").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let grouped: Vec<&Value> = config_options
        .iter()
        .filter(|option| {
            option.get("category").and_then(|v| v.as_str()) == Some("model")
                && option.get("type").and_then(|v| v.as_str()) == Some("select")
        })
        .collect();
    let mut listed: Vec<String> = Vec::new();
    let mut listed_has_effort = false;
    if let Some(models) = response.get("models").and_then(|v| v.get("availableModels")).and_then(|v| v.as_array()) {
        for model in models {
            let Some(id) = model.get("modelId").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) else {
                continue;
            };
            if listed.iter().any(|seen| seen == id) {
                continue;
            }
            listed.push(id.to_string());
            if let Some(meta) = model.get("_meta").and_then(|v| v.as_object()) {
                let has_reasoning_values = meta
                    .get("reasoningEfforts")
                    .and_then(|v| v.as_array())
                    .is_some_and(|efforts| {
                        efforts.iter().any(|effort| {
                            effort.get("value").and_then(|v| v.as_str()).is_some()
                        })
                    });
                if meta.get("supportsReasoningEffort").is_some_and(|v| v.is_boolean()) || has_reasoning_values {
                    listed_has_effort = true;
                }
            }
        }
    }
    if grouped.len() == 1 && !listed.is_empty() && !listed_has_effort {
        let option = grouped[0];
        let values: Vec<String> = option
            .get("options")
            .and_then(|v| v.as_array())
            .map(|options| {
                options
                    .iter()
                    .filter_map(|entry| entry.get("value").and_then(|v| v.as_str()).map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let equal = values.len() == listed.len() && values.iter().all(|value| listed.contains(value));
        if !equal
            && let Some(current) = option.get("currentValue").and_then(|v| v.as_str())
        {
            return Some(current.to_string());
        }
    }
    response
        .get("models")
        .and_then(|v| v.get("currentModelId"))
        .and_then(|v| v.as_str())
        .and_then(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() { None } else { Some(trimmed.to_string()) }
        })
}

async fn thread_start(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    let resume = params.get("resume").and_then(|v| v.as_bool()).unwrap_or(false);
    let requested_id = params.get("sessionId").and_then(|v| v.as_str()).map(|s| s.to_string());
    if let Some(id) = &requested_id {
        let dead_proc = {
            let mut guard = state.lock().await;
            match guard.sessions.get(id) {
                Some(session) if session.proc_dead => {
                    guard.sessions.remove(id);
                    true
                }
                Some(_) => false,
                None => false,
            }
        };
        let exists = {
            let guard = state.lock().await;
            guard.sessions.contains_key(id)
        };
        if exists && !dead_proc {
            return Ok(json!({"thread": {"id": id}}));
        }
    }
    let session_processes = shared.lock().await.session_processes_effective;
    let mut session_proc: Option<Arc<Mutex<ProcCore>>> = None;
    if session_processes {
        let proc = Arc::new(Mutex::new(ProcCore::new()));
        if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
            proc.lock().await.secrets = values.iter().filter_map(|v| v.as_str().map(|x| x.to_string())).collect();
        }
        let notif_tx = shared.lock().await.notif_tx.clone();
        spawn_session_proc(shared, state, out.clone(), proc.clone(), params.get("spawn").unwrap_or(&Value::Null), notif_tx).await?;
        let init_params = params.get("initializeParams").cloned().unwrap_or_else(|| json!({}));
        match acp_request_proc(&proc, "initialize", Some(init_params)).await {
            Ok(init_result) => {
                proc.lock().await.initialized_result = Some(init_result);
            }
            Err(error) => {
                stop_session_proc(&proc).await;
                return Err(error);
            }
        }
        if let Some(method_id) = params.get("authenticateMethodId").and_then(|v| v.as_str())
            && let Err(error) = acp_request_proc(&proc, "authenticate", Some(json!({"methodId": method_id}))).await
        {
            stop_session_proc(&proc).await;
            return Err(error);
        }
        session_proc = Some(proc);
    }
    let restore_method = params.get("restoreMethod").and_then(|v| v.as_str()).unwrap_or("new").to_string();
    let cwd = params.get("cwd").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let mut request_params = Map::new();
    request_params.insert("cwd".to_string(), Value::String(cwd.clone()));
    request_params.insert("mcpServers".to_string(), params.get("mcpConfig").cloned().unwrap_or_else(|| json!([])));
    if let Some(directories) = params.get("additionalDirectories")
        && directories.as_array().is_some_and(|items| !items.is_empty())
    {
        request_params.insert("additionalDirectories".to_string(), directories.clone());
    }
    if let Some(meta) = params.get("_meta") {
        request_params.insert("_meta".to_string(), meta.clone());
    }
    if resume
        && let Some(id) = &requested_id
    {
        request_params.insert("sessionId".to_string(), Value::String(id.clone()));
    }
    if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
        let secrets: Vec<String> = values.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        merge_secrets(shared, &secrets).await;
    }
    let method = match restore_method.as_str() {
        "load" => "session/load",
        "resume" => "session/resume",
        _ => "session/new",
    };
    let resume_method = {
        let core = shared.lock().await;
        core.initialized_result.as_ref().and_then(|init| {
            let caps = &init["agentCapabilities"];
            if caps["sessionCapabilities"].get("resume").is_some() {
                Some("session/resume")
            } else if caps["loadSession"] == true {
                Some("session/load")
            } else {
                None
            }
        })
    };
    let restore = resume_method.map(|method| (method, Value::Object(request_params.clone())));
    let result = match &session_proc {
        Some(proc) => match acp_request_proc(proc, method, Some(Value::Object(request_params))).await {
            Ok(result) => result,
            Err(error) => {
                stop_session_proc(proc).await;
                return Err(error);
            }
        },
        None => acp_request(shared, method, Some(Value::Object(request_params))).await?,
    };
    let session_id = result.get("sessionId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or_else(|| state_fail("acpInvalidProtocol"))?.to_string();
    if let Some(proc) = &session_proc {
        proc.lock().await.session_id = Some(session_id.clone());
    }
    if resume
        && let Some(id) = &requested_id
        && session_id != *id
    {
        return Err(state_fail("acpSessionMismatch"));
    }
    let config_options = result.get("configOptions").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let current_model = current_model_of(&result);
    let mut guard = state.lock().await;
    guard.sessions.insert(session_id.clone(), SessionState {
        config_options,
        current_model: current_model.clone(),
        context_used: None,
        turn: None,
        completed_turns: Vec::new(),
        proc: session_proc,
        proc_dead: false,
        restore,
        needs_resume: false,
    });
    Ok(json!({"thread": {"id": session_id}, "currentModel": current_model}))
}

async fn turn_start(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let session_exists = {
        let guard = state.lock().await;
        guard.sessions.get(&thread_id).is_some_and(|session| session.turn.is_none())
    };
    let session_present = {
        let guard = state.lock().await;
        guard.sessions.contains_key(&thread_id)
    };
    if !session_present {
        return Err(state_fail("acpUnknownSession"));
    }
    if !session_exists {
        return Err(state_fail("acpBusy"));
    }
    let (session_proc, restore) = {
        let guard = state.lock().await;
        match guard.sessions.get(&thread_id) {
            Some(session) => {
                if session.proc_dead {
                    return Err(state_fail("sessionProcessDead"));
                }
                (session.proc.clone(), if session.needs_resume { session.restore.clone() } else { None })
            }
            None => return Err(state_fail("acpUnknownSession")),
        }
    };
    if let Some((method, mut arguments)) = restore {
        arguments["sessionId"] = json!(thread_id);
        let response = match &session_proc {
            Some(proc) => acp_request_proc(proc, method, Some(arguments)).await?,
            None => acp_request(shared, method, Some(arguments)).await?,
        };
        if response.get("sessionId").is_some_and(|id| id != &thread_id) {
            return Err(state_fail("acpSessionMismatch"));
        }
        let mut guard = state.lock().await;
        if let Some(session) = guard.sessions.get_mut(&thread_id) {
            session.needs_resume = false;
        }
    }
    if let Some(model) = params.get("model").and_then(|v| v.as_str()).filter(|value| *value != "default") {
        let config_options = {
            let guard = state.lock().await;
            guard.sessions.get(&thread_id).map(|session| session.config_options.clone()).unwrap_or_default()
        };
        if let Some(option) = config_options.iter().find(|option| option.get("category").and_then(|v| v.as_str()) == Some("model")) {
            let config_id = option.get("id").and_then(|v| v.as_str()).unwrap_or("model").to_string();
            let model_value = json!(model);
            let response = match &session_proc {
                Some(proc) => acp_request_proc(proc, "session/set_config_option", Some(json!({"sessionId": thread_id, "configId": config_id, "value": model}))).await?,
                None => acp_request(shared, "session/set_config_option", Some(json!({"sessionId": thread_id, "configId": config_id, "value": model}))).await?,
            };
            apply_set_config_response(state, &thread_id, &response, &config_id, &model_value).await;
        }
    }
    if let (Some(effort), Some(config_id)) = (
        params.get("effort").and_then(|v| v.as_str()),
        params.get("effortConfigId").and_then(|v| v.as_str()),
    ) {
        let effort_value = json!(effort);
        let response = match &session_proc {
            Some(proc) => acp_request_proc(proc, "session/set_config_option", Some(json!({"sessionId": thread_id, "configId": config_id, "value": effort}))).await?,
            None => acp_request(shared, "session/set_config_option", Some(json!({"sessionId": thread_id, "configId": config_id, "value": effort}))).await?,
        };
        apply_set_config_response(state, &thread_id, &response, config_id, &effort_value).await;
    }
    publish_session_settings(shared, state, out, &thread_id).await;
    let accepts_audio = params.get("acceptsAudio").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut blocks = acp_prompt(params.get("input").unwrap_or(&Value::Null), accepts_audio).await?;
    let instructions_to_send = params.get("_instructionsToSend").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    if let Some(instructions) = &instructions_to_send {
        blocks.insert(0, json!({"type": "text", "text": instructions}));
    }
    let prompt_text = params
        .get("_promptText")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join("")
        });
    let turn_id = params
        .get("clientTurnId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(uuid_string);
    let prompt_run_key = params.get("promptRunMetaKey").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let empty_answer_pattern = params.get("emptyAnswerErrorPattern").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let chunk_patterns = params.get("chunkPatterns").cloned().unwrap_or(Value::Null);
    let compile_pattern = |key: &str| chunk_patterns.get(key).and_then(|v| v.as_str()).and_then(|s| regex::Regex::new(s).ok());
    let pattern_text = |key: &str| chunk_patterns.get(key).and_then(|v| v.as_str()).map(|s| s.to_string());
    let holds_turn_while_asking = params.get("holdsTurnWhileAsking").and_then(|v| v.as_bool()).unwrap_or(false);
    let usage_from_meta = params.get("usageFromMeta").and_then(|v| v.as_bool()).unwrap_or(false);
    let stream = match &session_proc {
        Some(proc) => proc.lock().await.stream_answer,
        None => shared.lock().await.stream_answer,
    };
    {
        let mut guard = state.lock().await;
        if let Some(session) = guard.sessions.get_mut(&thread_id) {
            session.turn = Some(TurnState {
                id: turn_id.clone(),
                replies: Replies::new(&params, stream),
                tools: HashMap::new(),
                stop: watch::channel(false).0,
                waiting_on_user: 0,
                started_at: epoch_ms() as f64 / 1000.0,
                prompt_text,
                steer_pending: 0,
                steer_done: 0,
                original_done: false,
                original_status: String::new(),
                original_message: None,
                original_code: None,
                original_data: None,
                original_usage: None,
                original_run: None,
                steer_usage: None,
                steer_run: None,
                steer_failed: None,
                prompt_run_key: prompt_run_key.clone(),
                holds_turn_while_asking,
                usage_from_meta,
                empty_answer_pattern: empty_answer_pattern.clone(),
                chunk_failure: None,
                noise_pattern: compile_pattern("noise"),
                sign_in_lost_pattern: compile_pattern("signInLost"),
                sign_in_lost_message: pattern_text("signInLostMessage"),
                plan_used_up_pattern: compile_pattern("planUsedUp"),
                plan_used_up_message: pattern_text("planUsedUpMessage"),
                connection_lost_pattern: compile_pattern("connectionLost"),
                connection_lost_message: pattern_text("connectionLostMessage"),
            });
        }
    }
    emit_notification(out, "turn/started", json!({"threadId": thread_id, "turn": {"id": turn_id, "status": "inProgress"}})).await;
    let shared_task = shared.clone();
    let state_task = state.clone();
    let out_task = out.clone();
    let session_task = thread_id.clone();
    tokio::spawn(prompt_task(shared_task, state_task, out_task, session_task, turn_id.clone(), blocks, holds_turn_while_asking, usage_from_meta, empty_answer_pattern, false, prompt_run_key, session_proc));
    Ok(json!({"turn": {"id": turn_id, "status": "inProgress"}, "_instructionsSent": instructions_to_send.map(Value::String).unwrap_or(Value::Null)}))
}

async fn turn_steer(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let turn_id = params.get("turnId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let (session_proc, holds_turn, usage_from_meta, prompt_run_key, empty_answer_pattern) = {
        let mut guard = state.lock().await;
        let Some(session) = guard.sessions.get_mut(&thread_id) else {
            return Err(state_fail("acpUnknownSession"));
        };
        let Some(turn) = session.turn.as_mut() else {
            return Err(state_fail("acpUnknownSession"));
        };
        if turn.id != turn_id || turn.stopped() {
            return Err(state_fail("acpUnknownSession"));
        }
        turn.steer_pending += 1;
        (session.proc.clone(), turn.holds_turn_while_asking, turn.usage_from_meta, turn.prompt_run_key.clone(), turn.empty_answer_pattern.clone())
    };
    let blocks = params.get("input").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    tokio::spawn(prompt_task(shared.clone(), state.clone(), out.clone(), thread_id.clone(), turn_id.clone(), blocks, holds_turn, usage_from_meta, empty_answer_pattern, true, prompt_run_key, session_proc));
    Ok(json!({"turnId": turn_id}))
}

async fn stop_deadline(stop: &mut watch::Receiver<bool>) -> bool {
    if stop.wait_for(|stopped| *stopped).await.is_err() {
        return false;
    }
    time::sleep(Duration::from_secs(10)).await;
    true
}

async fn turn_interrupt(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let requested = params["turnId"].as_str();
    let proc = {
        let guard = state.lock().await;
        let Some(session) = guard.sessions.get(&thread_id) else {
            return Err(state_fail("acpUnknownSession"));
        };
        let Some(turn) = session.turn.as_ref().filter(|turn| requested.is_none_or(|id| id == turn.id)) else {
            return Ok(json!({"turnActive": false}));
        };
        if turn.stop.send_replace(true) {
            return Ok(json!({}));
        }
        session.proc.clone()
    };
    let frame = format!("{}\n", json!({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": thread_id}}));
    match proc {
        Some(proc) => proc_write(&proc, frame).await?,
        None => child_write(shared, frame).await?,
    }
    Ok(json!({}))
}

fn normalize_effort(value: &str) -> Option<String> {
    let normalized = value.to_lowercase().replace('-', "_");
    match normalized.as_str() {
        "off" => Some("none".to_string()),
        "thinking" | "on" => Some("high".to_string()),
        "extra_high" | "very_high" => Some("xhigh".to_string()),
        "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" => Some(normalized),
        _ => None,
    }
}

fn select_values(option: &Value) -> Vec<Value> {
    let mut values = Vec::new();
    if let Some(entries) = option.get("options").and_then(|v| v.as_array()) {
        for entry in entries {
            if entry.get("options").is_some() {
                if let Some(group) = entry.get("options").and_then(|v| v.as_array()) {
                    values.extend(group.iter().cloned());
                }
            } else {
                values.push(entry.clone());
            }
        }
    }
    values
}

fn is_effort_option(option: &Value, categories: &[String]) -> bool {
    if option.get("type").and_then(|v| v.as_str()) != Some("select") {
        return false;
    }
    let Some(category) = option.get("category").and_then(|v| v.as_str()) else { return false };
    if !categories.iter().any(|value| value == category) {
        return false;
    }
    category == "thought_level" || select_values(option).iter().all(|entry| entry.get("value").and_then(|v| v.as_str()).map(|v| normalize_effort(v).is_some()).unwrap_or(false))
}

fn setting_restricted(text: &str) -> bool {
    let camel = regex::Regex::new(r"([a-z])([A-Z])").unwrap();
    let words = camel.replace_all(text, "$1 $2").replace(['_', '-'], " ");
    regex::Regex::new(r"(?i)(?:permission|approv|access|sandbox|security|credential|password|secret|token|api.?key|auth|bypass|unrestricted|yolo|trust|auto.?execut|allow.?all|\bmode\b)")
        .map(|pattern| pattern.is_match(&words))
        .unwrap_or(false)
}

fn choice_restricted(entry: &Value) -> bool {
    let value = entry.get("value").and_then(|v| v.as_str()).unwrap_or_default();
    let name = entry.get("name").and_then(|v| v.as_str()).unwrap_or_default();
    let description = entry.get("description").and_then(|v| v.as_str()).unwrap_or_default();
    setting_restricted(&format!("{value} {name} {description}"))
}

fn is_additional_setting(option: &Value, categories: &[String]) -> bool {
    if is_effort_option(option, categories) {
        return false;
    }
    let category = option.get("category").and_then(|v| v.as_str()).unwrap_or_default().to_lowercase();
    let id = option.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_lowercase();
    if [category.as_str(), id.as_str()].iter().any(|value| *value == "model" || *value == "thought_level" || *value == "mode") {
        return false;
    }
    let name = option.get("name").and_then(|v| v.as_str()).unwrap_or_default();
    let description = option.get("description").and_then(|v| v.as_str()).unwrap_or_default();
    if setting_restricted(&format!("{id} {name} {description} {category}")) {
        return false;
    }
    if option.get("type").and_then(|v| v.as_str()) == Some("boolean") {
        return true;
    }
    let entries = option.get("options").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    !entries.iter().any(|entry| {
        if entry.get("options").is_some() {
            let group_name = entry.get("name").and_then(|v| v.as_str()).unwrap_or_default();
            setting_restricted(group_name)
                || entry.get("options").and_then(|v| v.as_array()).map(|choices| choices.iter().any(choice_restricted)).unwrap_or(false)
        } else {
            choice_restricted(entry)
        }
    })
}

fn session_settings_snapshot(config_options: &[Value], categories: &[String]) -> Value {
    let mut options = Vec::new();
    for option in config_options {
        if !is_additional_setting(option, categories) {
            continue;
        }
        let mut base = serde_json::Map::new();
        base.insert("id".to_string(), option.get("id").cloned().unwrap_or(Value::Null));
        base.insert("name".to_string(), option.get("name").cloned().unwrap_or(Value::Null));
        if let Some(description) = option.get("description")
            && !description.is_null()
        {
            base.insert("description".to_string(), description.clone());
        }
        if let Some(category) = option.get("category")
            && !category.is_null()
        {
            base.insert("category".to_string(), category.clone());
        }
        if option.get("type").and_then(|v| v.as_str()) == Some("boolean") {
            base.insert("type".to_string(), Value::String("boolean".to_string()));
            base.insert("currentValue".to_string(), option.get("currentValue").cloned().unwrap_or(Value::Bool(false)));
            options.push(Value::Object(base));
            continue;
        }
        base.insert("type".to_string(), Value::String("select".to_string()));
        base.insert("currentValue".to_string(), option.get("currentValue").cloned().unwrap_or(Value::Null));
        let mut choices = Vec::new();
        if let Some(entries) = option.get("options").and_then(|v| v.as_array()) {
            for entry in entries {
                let group = entry.get("name").and_then(|v| v.as_str()).map(|s| s.to_string());
                let group_choices: Vec<Value> = if entry.get("options").is_some() {
                    entry.get("options").and_then(|v| v.as_array()).cloned().unwrap_or_default()
                } else {
                    vec![entry.clone()]
                };
                for choice in group_choices {
                    let mut row = serde_json::Map::new();
                    row.insert("value".to_string(), choice.get("value").cloned().unwrap_or(Value::Null));
                    row.insert("name".to_string(), choice.get("name").cloned().unwrap_or(Value::Null));
                    if let Some(description) = choice.get("description")
                        && !description.is_null()
                    {
                        row.insert("description".to_string(), description.clone());
                    }
                    if let Some(group) = &group {
                        row.insert("group".to_string(), Value::String(group.clone()));
                    }
                    choices.push(Value::Object(row));
                }
            }
        }
        base.insert("options".to_string(), Value::Array(choices));
        options.push(Value::Object(base));
    }
    json!({"options": options})
}

async fn publish_session_settings(shared: &Shared, state: &StateShared, out: &OutSender, session_id: &str) {
    let (config_options, categories) = {
        let guard = state.lock().await;
        let categories = shared.lock().await.effort_categories.clone();
        let options = guard.sessions.get(session_id).map(|session| session.config_options.clone()).unwrap_or_default();
        (options, categories)
    };
    let snapshot = session_settings_snapshot(&config_options, &categories);
    let mut params = json!({"threadId": session_id});
    params.as_object_mut().unwrap().insert("options".to_string(), snapshot.get("options").cloned().unwrap_or(json!([])));
    emit_notification(out, "openbot/sessionSettings/updated", params).await;
}

async fn apply_set_config_response(state: &StateShared, session_id: &str, response: &Value, config_id: &str, value: &Value) {
    let mut guard = state.lock().await;
    let Some(session) = guard.sessions.get_mut(session_id) else { return };
    if let Some(options) = response.get("configOptions").and_then(|v| v.as_array()) {
        session.current_model = options.iter().find(|option| option.get("category").and_then(|v| v.as_str()) == Some("model")).and_then(|option| option.get("currentValue")).and_then(|v| v.as_str()).map(|s| s.to_string());
        session.config_options = options.clone();
        return;
    }
    for option in session.config_options.iter_mut() {
        if option.get("id").and_then(|v| v.as_str()) == Some(config_id) {
            option.as_object_mut().unwrap().insert("currentValue".to_string(), value.clone());
        }
    }
}

async fn decrement_waiting(state: &StateShared, session_id: &str) {
    if session_id.is_empty() {
        return;
    }
    let mut guard = state.lock().await;
    if let Some(session) = guard.sessions.get_mut(session_id)
        && let Some(turn) = session.turn.as_mut()
    {
        turn.waiting_on_user = (turn.waiting_on_user - 1).max(0);
    }
}

async fn read_session_settings(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let (config_options, categories) = {
        let guard = state.lock().await;
        let Some(session) = guard.sessions.get(&thread_id) else {
            return Err(state_fail("acpUnknownSession"));
        };
        (session.config_options.clone(), shared.lock().await.effort_categories.clone())
    };
    Ok(session_settings_snapshot(&config_options, &categories))
}

async fn set_session_setting(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let config_id = params.get("configId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let value = params.get("value").cloned().unwrap_or(Value::Null);
    let busy_message = params.get("busyMessage").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    {
        let guard = state.lock().await;
        let Some(session) = guard.sessions.get(&thread_id) else {
            return Err(state_fail("acpUnknownSession"));
        };
        if session.turn.is_some() {
            return Err(Failure { kind: "state".to_string(), message: busy_message, code: None, data_kind: Some("acpSessionSettingsBusy".to_string()), data: None });
        }
    }
    let session_proc = {
        let guard = state.lock().await;
        guard.sessions.get(&thread_id).and_then(|session| session.proc.clone())
    };
    let response = match &session_proc {
        Some(proc) => acp_request_proc(proc, "session/set_config_option", Some(json!({"sessionId": thread_id, "configId": config_id, "value": value}))).await?,
        None => acp_request(shared, "session/set_config_option", Some(json!({"sessionId": thread_id, "configId": config_id, "value": value}))).await?,
    };
    apply_set_config_response(state, &thread_id, &response, &config_id, &value).await;
    publish_session_settings(shared, state, out, &thread_id).await;
    read_session_settings(shared, state, json!({"threadId": thread_id})).await
}

async fn model_list(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let cached = {
        let guard = state.lock().await;
        guard.sessions.values()
            .find(|session| session.config_options.iter().any(|option| option["category"] == "model" && option["type"] == "select"))
            .map(|session| session.config_options.clone())
    };
    let response = if let Some(options) = cached {
        Value::Object(Map::from_iter([("configOptions".to_string(), Value::Array(options))]))
    } else {
        let cwd = params.get("cwd").and_then(Value::as_str).unwrap_or_default();
        let response = acp_request(shared, "session/new", Some(json!({"cwd": cwd, "mcpServers": []}))).await?;
        if let Some(session_id) = response.get("sessionId").and_then(|v| v.as_str()).map(|s| s.to_string()) {
            let close_capable = {
                let core = shared.lock().await;
                core.initialized_result
                    .as_ref()
                    .and_then(|result| result.get("agentCapabilities"))
                    .and_then(|caps| caps.get("sessionCapabilities"))
                    .and_then(|caps| caps.get("close"))
                    .is_some()
            };
            if close_capable {
                let _ = acp_request(shared, "session/close", Some(json!({"sessionId": session_id}))).await;
            }
        }
        response
    };
    let categories = shared.lock().await.effort_categories.clone();
    let valid = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"].map(String::from);
    let options = response["configOptions"].as_array().map(Vec::as_slice).unwrap_or_default();
    let data: Vec<Value> = openbot_acp_configuration::catalog_models(&response, options, &categories, &valid)
        .into_iter()
        .filter_map(|model| {
            let id = model["id"].as_str().filter(|id| !id.is_empty())?;
            let name = model["name"].as_str().filter(|name| !name.is_empty()).unwrap_or(id);
            let efforts: Vec<Value> = model["supportedReasoningEfforts"].as_array()?.iter()
                .map(|effort| json!({"reasoningEffort": effort}))
                .collect();
            let mut row = json!({
                "model": id,
                "displayName": name,
                "description": model["description"],
                "defaultReasoningEffort": model["defaultReasoningEffort"],
                "supportedReasoningEfforts": efforts
            });
            if model["reasoningEffortConfigurable"].as_bool() == Some(false) {
                row["reasoningEffortConfigurable"] = Value::Bool(false);
            }
            Some(row)
        })
        .collect();
    Ok(json!({"data": data}))
}

async fn release_thread(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let has_turn = {
        let guard = state.lock().await;
        guard.sessions.get(&thread_id).is_some_and(|session| session.turn.is_some())
    };
    if has_turn {
        return Err(state_fail("acpBusy"));
    }
    let session_proc = {
        let guard = state.lock().await;
        guard.sessions.get(&thread_id).and_then(|session| session.proc.clone())
    };
    if params.get("closeSession").and_then(|v| v.as_bool()).unwrap_or(false) {
        let mut close_params = json!({"sessionId": thread_id});
        if let Some(meta) = params.get("forcedCloseMeta") {
            close_params["_meta"] = meta.clone();
        }
        match &session_proc {
            Some(proc) => {
                let _ = acp_request_proc(proc, "session/close", Some(close_params)).await;
            }
            None => {
                let _ = acp_request(shared, "session/close", Some(close_params)).await;
            }
        }
    }
    let mut guard = state.lock().await;
    guard.sessions.remove(&thread_id);
    drop(guard);
    if let Some(proc) = session_proc {
        stop_session_proc(&proc).await;
    }
    Ok(json!({}))
}

async fn read_history(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let full = params.get("items").and_then(|v| v.as_str()) == Some("full");
    let secrets = secrets_snapshot(shared).await;
    let fragments: Vec<Value> = {
        let guard = state.lock().await;
        let Some(session) = guard.sessions.get(&thread_id) else {
            return Ok(json!({"fragments": []}));
        };
        session
            .completed_turns
            .iter()
            .rev()
            .map(|turn| {
                let items: Vec<Value> = if full {
                    turn.items.iter().map(|item| mask_values_in_item(item, &secrets)).collect()
                } else {
                    Vec::new()
                };
                json!({"turnId": turn.id, "status": turn.status, "startedAt": turn.started_at, "items": items, "complete": true})
            })
            .collect()
    };
    Ok(json!({"fragments": fragments}))
}

#[tokio::main(flavor = "multi_thread")]
async fn main() {
    let shared: Shared = Arc::new(Mutex::new(Core::new()));
    let state: StateShared = Arc::new(Mutex::new(State { sessions: HashMap::new(), failed: false }));
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Value>();
    let (notif_tx, mut notif_rx) = mpsc::unbounded_channel::<(String, Value)>();
    {
        let mut core = shared.lock().await;
        core.notif_tx = Some(notif_tx);
    }
    let worker_shared = shared.clone();
    let worker_state = state.clone();
    let worker_out = out_tx.clone();
    tokio::spawn(async move {
        while let Some((method, params)) = notif_rx.recv().await {
            let failed = {
                let guard = worker_state.lock().await;
                guard.failed
            };
            if failed {
                continue;
            }
            if method == "__steer" {
                let mut guard = worker_state.lock().await;
                if let Some(session_id) = params["sessionId"].as_str()
                    && let Some(turn) = guard.sessions.get_mut(session_id).and_then(|session| session.turn.as_mut())
                    && params["turnId"] == turn.id
                {
                    turn.replies.end_steer(params["messageId"].as_str(), params["replyId"].as_str(), params["accepted"] == true);
                }
                continue;
            }
            if method == "__finish" {
                let finish_session = params.get("sessionId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let finish_status = params.get("status").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let finish_message = params.get("message").and_then(|v| v.as_str()).map(|s| s.to_string());
                let finish_code = params.get("code").and_then(|v| v.as_i64());
                let finish_data = params.get("data").cloned();
                let finish_turn_id = params.get("turnId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let finish_steer = params.get("steer").and_then(|v| v.as_bool()).unwrap_or(false);
                let finish_run = params.get("run").and_then(|v| v.as_str()).map(|s| s.to_string());
                handle_prompt_finish(&worker_shared, &worker_state, &worker_out, &finish_session, &finish_turn_id, &finish_status, finish_message, finish_code, finish_data, params.get("usage").cloned(), finish_steer, finish_run).await;
                continue;
            }
            if handle_session_update(&worker_shared, &worker_state, &worker_out, params).await.is_err() {
                fail_connection(&worker_shared, &worker_state, &worker_out).await;
            }
        }
    });
    tokio::spawn(async move {
        let mut writer = tokio::io::stdout();
        while let Some(value) = out_rx.recv().await {
            if writer.write_all(format!("{value}\n").as_bytes()).await.is_err() {
                break;
            }
            let _ = writer.flush().await;
        }
    });
    let signal_shared = shared.clone();
    let signal_state = state.clone();
    tokio::spawn(async move {
        #[cfg(unix)]
        {
            match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                Ok(mut terminate) => {
                    tokio::select! {
                        _ = terminate.recv() => {}
                        _ = tokio::signal::ctrl_c() => {}
                    }
                }
                Err(_) => {
                    let _ = tokio::signal::ctrl_c().await;
                }
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
        }
        stop_all(&signal_shared, &signal_state).await;
        std::process::exit(0);
    });
    let stdin = tokio::io::stdin();
    let mut reader = BufReader::new(stdin);
    let mut buffer: Vec<u8> = Vec::new();
    loop {
        buffer.clear();
        match reader.read_until(b'\n', &mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let line = String::from_utf8_lossy(&buffer);
        let Ok(value) = serde_json::from_str::<Value>(line.trim()) else { continue };
        let shared_dispatch = shared.clone();
        let state_dispatch = state.clone();
        let out_dispatch = out_tx.clone();
        tokio::spawn(dispatch(shared_dispatch, state_dispatch, out_dispatch, value));
    }
    stop_all(&shared, &state).await;
}
