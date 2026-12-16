use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch, Mutex, Notify};
use tokio::time;

const RECORD_LIMIT_BYTES: usize = 256 * 1024 * 1024;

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
    signal: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data_kind: Option<String>,
}

fn fail(kind: &str, message: String) -> Failure {
    Failure { kind: kind.to_string(), message, code: None, signal: None, data_kind: None }
}

fn fail_data(kind: &str, message: String, data_kind: &str) -> Failure {
    Failure { kind: kind.to_string(), message, code: None, signal: None, data_kind: Some(data_kind.to_string()) }
}

struct Core {
    started: bool,
    stopping: bool,
    failed: bool,
    child_pid: Option<u32>,
    stdin_tx: Option<mpsc::Sender<String>>,
    pending: HashMap<String, oneshot::Sender<Result<Value, Failure>>>,
    exited: watch::Sender<bool>,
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
            pending: HashMap::new(),
            exited,
        }
    }
}

fn epoch_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn counter() -> u64 {
    static VALUE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    VALUE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

fn uuid_string() -> String {
    let mut bytes = [0u8; 16];
    if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
        use std::io::Read;
        let _ = file.read_exact(&mut bytes);
    } else {
        let mut x = epoch_ms() as u64 ^ (std::process::id() as u64) << 32 ^ counter();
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
    ended.notify_waiters();
}

async fn run_stdout(shared: Shared, out: OutSender, stdout: tokio::process::ChildStdout) {
    let mut reader = BufReader::new(stdout);
    let mut line: Vec<u8> = Vec::new();
    let mut chunk: Vec<u8> = Vec::new();
    let mut skipped = false;
    loop {
        chunk.clear();
        match reader.read_until(b'\n', &mut chunk).await {
            Ok(0) => return,
            Ok(_) => {}
            Err(_) => return,
        }
        line.extend_from_slice(&chunk);
        if line.len() > RECORD_LIMIT_BYTES {
            invalid_record(&shared, &out).await;
            return;
        }
        if !chunk.ends_with(b"\n") {
            continue;
        }
        let text = String::from_utf8_lossy(&line).trim().to_string();
        line.clear();
        if text.is_empty() {
            continue;
        }
        let parsed: Option<Value> = serde_json::from_str(&text).ok();
        let record = parsed.filter(|value| value.is_object() && value.get("type").and_then(|t| t.as_str()).is_some());
        let Some(record) = record else {
            if !skipped {
                skipped = true;
                emit_event(&out, "skippedLine", json!({"length": text.chars().count()})).await;
            }
            continue;
        };
        if record.get("type").and_then(|t| t.as_str()) == Some("response") {
            let Some(id) = str_field(&record, "id") else { continue };
            let sender = {
                let mut core = shared.lock().await;
                core.pending.remove(&id)
            };
            let Some(sender) = sender else { continue };
            if record.get("success").and_then(|v| v.as_bool()) == Some(true) {
                let data = record.get("data").filter(|data| data.is_object()).cloned().unwrap_or_else(|| json!({}));
                let _ = sender.send(Ok(data));
            } else {
                let message = str_field(&record, "error").unwrap_or_else(|| "Pi request failed.".to_string());
                let _ = sender.send(Err(fail("request", message)));
            }
            continue;
        }
        emit_event(&out, "record", json!({"record": record})).await;
    }
}

async fn invalid_record(shared: &Shared, out: &OutSender) {
    let message = "Pi returned an invalid RPC record.".to_string();
    let pid = {
        let mut core = shared.lock().await;
        if core.failed {
            return;
        }
        core.failed = true;
        core.started = false;
        let _ = core.exited.send(true);
        let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = core.pending.drain().map(|(_, sender)| sender).collect();
        for sender in pending {
            let _ = sender.send(Err(fail("error", message.clone())));
        }
        core.child_pid
    };
    emit_event(out, "exit", json!({"message": message, "code": null, "signal": null, "invalid": true})).await;
    if let Some(pid) = pid {
        #[cfg(unix)]
        signal_group(pid, libc::SIGTERM);
        #[cfg(windows)]
        windows_kill_tree(pid).await;
    }
}

async fn child_write(shared: &Shared, text: String) -> Result<(), Failure> {
    let sender = {
        let core = shared.lock().await;
        if !core.started {
            return Err(fail("notRunning", "Pi is not running.".to_string()));
        }
        core.stdin_tx.clone()
    };
    match sender {
        Some(sender) => sender.send(text).await.map_err(|_| fail("notRunning", "Pi is not running.".to_string())),
        None => Err(fail("notRunning", "Pi is not running.".to_string())),
    }
}

async fn start_child(shared: &Shared, out: OutSender, params: Value) -> Result<Value, Failure> {
    {
        let core = shared.lock().await;
        if core.started {
            return Err(fail("alreadyRunning", "Pi process is already running.".to_string()));
        }
    }
    let command = str_field(&params, "command").unwrap_or_default();
    let args: Vec<String> = params.get("args").and_then(|v| v.as_array()).map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let cwd = str_field(&params, "cwd").unwrap_or_default();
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
        Err(error) => {
            let message = error.to_string();
            emit_event(&out, "exit", json!({"message": message.clone(), "code": null, "signal": null, "spawn": true})).await;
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
        core.child_pid = pid;
        core.stdin_tx = Some(stdin_tx);
        let _ = core.exited.send(false);
    }
    if let Some(stdout) = stdout {
        let shared_stdout = shared.clone();
        let out_stdout = out.clone();
        tokio::spawn(run_stdout(shared_stdout, out_stdout, stdout));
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
        let detail = signal.clone().unwrap_or_else(|| code.map(|value| value.to_string()).unwrap_or_else(|| "unknown".to_string()));
        let message = match &status {
            Ok(_) => format!("Pi process closed ({detail})."),
            Err(error) => error.to_string(),
        };
        let already_failed = {
            let core = shared_wait.lock().await;
            core.failed
        };
        if already_failed {
            return;
        }
        let failure = Failure {
            kind: "closed".to_string(),
            message: message.clone(),
            code: code.map(|value| value as i64),
            signal: signal.clone(),
            data_kind: None,
        };
        let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = {
            let mut core = shared_wait.lock().await;
            if core.failed {
                return;
            }
            core.failed = true;
            core.started = false;
            let _ = core.exited.send(true);
            core.pending.drain().map(|(_, sender)| sender).collect()
        };
        for sender in pending {
            let _ = sender.send(Err(failure.clone()));
        }
        let stopping = {
            let core = shared_wait.lock().await;
            core.stopping
        };
        emit_event(&out_wait, "exit", json!({"message": message, "code": code, "signal": signal, "stopping": stopping})).await;
    });
    Ok(json!({"pid": pid}))
}

async fn stop_all(shared: &Shared, state: &StateShared) {
    let _ = state_stop_all(state).await;
    stop_child(shared).await;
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
        time::sleep(Duration::from_millis(1_000)).await;
        if !*exited_receiver.borrow() {
            signal_group(pid, libc::SIGTERM);
        }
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

async fn rpc_request(shared: &Shared, command: Value, timeout_ms: Option<u64>) -> Result<Value, Failure> {
    let command_type = str_field(&command, "type").unwrap_or_default();
    let id = uuid_string();
    let (tx, rx) = oneshot::channel::<Result<Value, Failure>>();
    {
        let mut core = shared.lock().await;
        if !core.started {
            return Err(fail("notRunning", "Pi is not running.".to_string()));
        }
        core.pending.insert(id.clone(), tx);
    }
    let mut record = command.as_object().cloned().unwrap_or_default();
    record.insert("id".to_string(), Value::String(id.clone()));
    if let Err(error) = child_write(shared, format!("{}\n", Value::Object(record))).await {
        let mut core = shared.lock().await;
        core.pending.remove(&id);
        return Err(error);
    }
    match timeout_ms {
        Some(ms) => match time::timeout(Duration::from_millis(ms), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(fail("closed", "Pi process closed (unknown).".to_string())),
            Err(_) => {
                let mut core = shared.lock().await;
                core.pending.remove(&id);
                Err(Failure { kind: "timeout".to_string(), message: command_type, code: None, signal: None, data_kind: None })
            }
        },
        None => match rx.await {
            Ok(result) => result,
            Err(_) => Err(fail("closed", "Pi process closed (unknown).".to_string())),
        },
    }
}

async fn send_reply(out: &OutSender, request_id: Option<u64>, value: Result<Value, Failure>) {
    let Some(id) = request_id else { return };
    match value {
        Ok(result) => emit(out, json!({"id": id, "result": result})).await,
        Err(error) => emit(out, json!({"id": id, "error": error})).await,
    }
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

fn pi_text(content: &Value) -> String {
    if let Some(text) = content.as_str() {
        return text.to_string();
    }
    let Some(blocks) = content.as_array() else { return String::new() };
    blocks
        .iter()
        .filter_map(|block| {
            if block.get("type").and_then(|v| v.as_str()) == Some("text") {
                block.get("text").and_then(|v| v.as_str()).map(|s| s.to_string())
            } else {
                None
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn pi_shell_command(tool: Option<&str>, args: &Value) -> Option<String> {
    let tool = tool?;
    if tool != "bash" && tool != "powershell" {
        return None;
    }
    let command = args.get("command").and_then(|v| v.as_str())?;
    if command.is_empty() {
        return None;
    }
    Some(command.chars().take(100_000).collect())
}

fn pi_message_items(message: &Value, id: &str) -> Vec<Value> {
    let content = message.get("content").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let step = message.get("stopReason").and_then(|v| v.as_str()) == Some("toolUse")
        || content.iter().any(|block| block.get("type").and_then(|v| v.as_str()) == Some("toolCall"));
    let mut items = Vec::new();
    for (index, block) in content.iter().enumerate() {
        let kind = block.get("type").and_then(|v| v.as_str()).unwrap_or_default();
        if kind == "text" {
            if let Some(text) = block.get("text").and_then(|v| v.as_str()) {
                items.push(json!({
                    "id": format!("{id}:text:{index}"),
                    "type": "agentMessage",
                    "text": text,
                    "phase": if step { "commentary" } else { "final_answer" },
                }));
            }
        } else if kind == "thinking" {
            if let Some(thinking) = block.get("thinking").and_then(|v| v.as_str()) {
                items.push(json!({
                    "id": format!("{id}:thinking:{index}"),
                    "type": "reasoning",
                    "text": thinking,
                    "summary": [thinking],
                }));
            }
        } else if kind == "toolCall" {
            let tool = block.get("name").and_then(|v| v.as_str());
            let mut item = json!({
                "id": block.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()).unwrap_or_else(|| format!("{id}:tool:{index}")),
                "type": "dynamicToolCall",
                "status": "inProgress",
            });
            item.as_object_mut().unwrap().insert("tool".to_string(), tool.map(|s| Value::String(s.to_string())).unwrap_or(Value::Null));
            if let Some(args) = block.get("arguments") {
                item.as_object_mut().unwrap().insert("arguments".to_string(), args.clone());
            }
            if let Some(command) = pi_shell_command(tool, block.get("arguments").unwrap_or(&Value::Null)) {
                item.as_object_mut().unwrap().insert("command".to_string(), Value::String(command));
            }
            items.push(item);
        }
    }
    items
}

fn item_upsert(items: &mut Vec<Value>, item: Value) {
    let id = item.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if let Some(existing) = items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(id.as_str())) {
        *existing = item;
    } else {
        items.push(item);
    }
}

fn item_arguments(items: &[Value], id: &str) -> Option<Value> {
    items
        .iter()
        .find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(id))
        .and_then(|entry| entry.get("arguments").cloned())
}

fn pi_tool_file_paths(tool: Option<&str>, args: &Value, cwd: &str) -> Vec<String> {
    let Some(tool) = tool else { return Vec::new() };
    if tool != "read" && tool != "write" && tool != "edit" {
        return Vec::new();
    }
    let raw = args.get("path").and_then(|v| v.as_str()).unwrap_or_default();
    let path = raw.strip_prefix('@').unwrap_or(raw);
    if path.is_empty() {
        return Vec::new();
    }
    let home = path.starts_with("~/") || (cfg!(windows) && path.starts_with("~\\"));
    if path == "~" || home {
        let home_dir = std::env::var("HOME").unwrap_or_default();
        let rest = if path.len() > 1 { &path[2..] } else { "" };
        return vec![if home_dir.is_empty() { rest.to_string() } else { format!("{home_dir}/{rest}") }];
    }
    if std::path::Path::new(path).is_absolute() {
        return vec![path.to_string()];
    }
    vec![format!("{cwd}/{path}")]
}

const PI_TURN_STALL_MS: u128 = 10 * 60_000;
const PI_THREAD_IDLE_RELEASE_MS: u64 = 5 * 60_000;
const PI_IDLE_THREAD_LIMIT: usize = 1;

#[derive(Clone, Default)]
struct PiMessages {
    busy: String,
    invalid_model: String,
    identity: String,
    resume_cancelled: String,
    pi_thread_stopped: String,
    context_too_small: String,
    steer_changed: String,
    turn_stalled: String,
}

struct TurnState {
    id: String,
    started_at: f64,
    message_index: usize,
    items: Vec<Value>,
    stopped: bool,
    failure: Option<String>,
    failure_hint: String,
    finishing: bool,
    last_activity_ms: u128,
    open_tools: Vec<String>,
    waiting_on_user: i64,
    compacting: bool,
    stalled: Option<String>,
    unprompted: bool,
}

enum WorkerMsg {
    Record(Value),
    Exit { message: String, code: Option<i64>, signal: Option<String>, invalid: bool, spawn: bool },
    Finish { turn_id: String, status: String, failure: Option<String>, hint: String, handled: bool },
}

struct ProcShared {
    temp_key: String,
    session_file: Mutex<Option<String>>,
    cwd: String,
    secrets: Mutex<Vec<String>>,
    messages: Mutex<PiMessages>,
    request_ms: Mutex<u64>,
    configured: Mutex<bool>,
    registered: Mutex<bool>,
    stopping: Mutex<bool>,
    pid: Mutex<Option<u32>>,
    stdin_tx: Mutex<Option<mpsc::Sender<String>>>,
    pending: Mutex<HashMap<String, oneshot::Sender<Result<Value, Failure>>>>,
    exited: watch::Sender<bool>,
    worker_tx: Mutex<Option<mpsc::UnboundedSender<WorkerMsg>>>,
    turn: Mutex<Option<TurnState>>,
    held_records: Mutex<Option<Vec<Value>>>,
    idle_since: Mutex<u128>,
    idle_gen: Mutex<u64>,
}

impl ProcShared {
    fn new(temp_key: String, cwd: String) -> Self {
        let (exited, _) = watch::channel(false);
        ProcShared {
            temp_key,
            session_file: Mutex::new(None),
            cwd,
            secrets: Mutex::new(Vec::new()),
            messages: Mutex::new(PiMessages::default()),
            request_ms: Mutex::new(30_000),
            configured: Mutex::new(false),
            registered: Mutex::new(false),
            stopping: Mutex::new(false),
            pid: Mutex::new(None),
            stdin_tx: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            exited,
            worker_tx: Mutex::new(None),
            turn: Mutex::new(None),
            held_records: Mutex::new(None),
            idle_since: Mutex::new(0),
            idle_gen: Mutex::new(0),
        }
    }

    async fn lookup_id(&self) -> String {
        match self.session_file.lock().await.clone() {
            Some(id) => id,
            None => self.temp_key.clone(),
        }
    }

    async fn is_temp(&self) -> bool {
        self.session_file.lock().await.is_none()
    }
}

struct StateCore {
    procs: HashMap<String, Arc<ProcShared>>,
}

type StateShared = Arc<Mutex<StateCore>>;

async fn proc_write(proc: &ProcShared, text: String) -> Result<(), Failure> {
    let sender = proc.stdin_tx.lock().await.clone();
    match sender {
        Some(sender) => sender.send(text).await.map_err(|_| fail("notRunning", "Pi is not running.".to_string())),
        None => Err(fail("notRunning", "Pi is not running.".to_string())),
    }
}

async fn rpc_request_proc(proc: &ProcShared, command: Value, timeout_ms: Option<u64>) -> Result<Value, Failure> {
    let command_type = str_field(&command, "type").unwrap_or_default();
    let id = uuid_string();
    let (tx, rx) = oneshot::channel::<Result<Value, Failure>>();
    {
        let mut pending = proc.pending.lock().await;
        let mut stdin = proc.stdin_tx.lock().await;
        if stdin.is_none() {
            return Err(fail("notRunning", "Pi is not running.".to_string()));
        }
        pending.insert(id.clone(), tx);
        let _ = &mut stdin;
    }
    let mut record = command.as_object().cloned().unwrap_or_default();
    record.insert("id".to_string(), Value::String(id.clone()));
    if let Err(error) = proc_write(proc, format!("{}\n", Value::Object(record))).await {
        proc.pending.lock().await.remove(&id);
        return Err(error);
    }
    match timeout_ms {
        Some(ms) => match time::timeout(Duration::from_millis(ms), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(fail("closed", "Pi process closed (unknown).".to_string())),
            Err(_) => {
                proc.pending.lock().await.remove(&id);
                Err(fail_data("timeout", command_type.clone(), &command_type))
            }
        },
        None => match rx.await {
            Ok(result) => result,
            Err(_) => Err(fail("closed", "Pi process closed (unknown).".to_string())),
        },
    }
}

async fn emit_notification(out: &OutSender, proc: &ProcShared, method: &str, params: Value) {
    let thread_id = proc.lookup_id().await;
    let turn_id = {
        let turn = proc.turn.lock().await;
        turn.as_ref().map(|turn| turn.id.clone())
    };
    let mut merged = params.as_object().cloned().unwrap_or_default();
    merged.insert("threadId".to_string(), Value::String(thread_id));
    if let Some(turn_id) = turn_id
        && !merged.contains_key("turnId")
    {
        merged.insert("turnId".to_string(), Value::String(turn_id));
    }
    emit_event(out, "notification", json!({"method": method, "params": Value::Object(merged)})).await;
}

async fn stop_proc(proc: &ProcShared) {
    {
        let mut stopping = proc.stopping.lock().await;
        *stopping = true;
    }
    let pid = { *proc.pid.lock().await };
    let _ = proc.stdin_tx.lock().await.take();
    let Some(pid) = pid else { return };
    #[cfg(windows)]
    {
        windows_kill_tree(pid).await;
    }
    #[cfg(unix)]
    {
        let mut exited = proc.exited.subscribe();
        time::sleep(Duration::from_millis(1_000)).await;
        if !*exited.borrow() {
            signal_group(pid, libc::SIGTERM);
        }
        let _ = time::timeout(Duration::from_millis(2_000), async {
            loop {
                if *exited.borrow() {
                    break;
                }
                if exited.changed().await.is_err() {
                    break;
                }
            }
        }).await;
        if !*exited.borrow() {
            signal_group(pid, libc::SIGKILL);
        }
    }
}

async fn run_state_stdout(state: StateShared, out: OutSender, proc: Arc<ProcShared>, stdout: tokio::process::ChildStdout) {
    let _ = state;
    let mut reader = BufReader::new(stdout);
    let mut line: Vec<u8> = Vec::new();
    let mut chunk: Vec<u8> = Vec::new();
    let mut skipped = false;
    loop {
        chunk.clear();
        match reader.read_until(b'\n', &mut chunk).await {
            Ok(0) => return,
            Ok(_) => {}
            Err(_) => return,
        }
        line.extend_from_slice(&chunk);
        if line.len() > RECORD_LIMIT_BYTES {
            let message = "Pi returned an invalid RPC record.".to_string();
            if let Some(tx) = proc.worker_tx.lock().await.clone() {
                let _ = tx.send(WorkerMsg::Exit { message, code: None, signal: None, invalid: true, spawn: false });
            }
            let pid = { *proc.pid.lock().await };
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
        let text = String::from_utf8_lossy(&line).trim().to_string();
        line.clear();
        if text.is_empty() {
            continue;
        }
        let parsed: Option<Value> = serde_json::from_str(&text).ok();
        let record = parsed.filter(|value| value.is_object() && value.get("type").and_then(|t| t.as_str()).is_some());
        let Some(record) = record else {
            if !skipped {
                skipped = true;
                emit_event(&out, "skippedLine", json!({"length": text.chars().count()})).await;
            }
            continue;
        };
        if record.get("type").and_then(|t| t.as_str()) == Some("response") {
            let Some(id) = str_field(&record, "id") else { continue };
            let sender = proc.pending.lock().await.remove(&id);
            let Some(sender) = sender else { continue };
            if record.get("success").and_then(|v| v.as_bool()) == Some(true) {
                let data = record.get("data").filter(|data| data.is_object()).cloned().unwrap_or_else(|| json!({}));
                let _ = sender.send(Ok(data));
            } else {
                let message = str_field(&record, "error").unwrap_or_else(|| "Pi request failed.".to_string());
                let _ = sender.send(Err(fail("request", message)));
            }
            continue;
        }
        if let Some(tx) = proc.worker_tx.lock().await.clone() {
            let _ = tx.send(WorkerMsg::Record(record));
        }
    }
}

async fn spawn_state_proc(state: StateShared, out: OutSender, proc: Arc<ProcShared>, spec: &Value) -> Result<(), Failure> {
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
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
    }
    let (worker_tx, worker_rx) = mpsc::unbounded_channel::<WorkerMsg>();
    {
        *proc.worker_tx.lock().await = Some(worker_tx);
        *proc.stdin_tx.lock().await = Some(stdin_tx);
        *proc.pid.lock().await = pid;
    }
    let proc_worker = proc.clone();
    tokio::spawn(run_worker(state.clone(), out.clone(), proc_worker, worker_rx));
    if let Some(stdout) = child.stdout.take() {
        let proc_stdout = proc.clone();
        let out_stdout = out.clone();
        let state_stdout = state.clone();
        tokio::spawn(run_state_stdout(state_stdout, out_stdout, proc_stdout, stdout));
    }
    let ended = Arc::new(Notify::new());
    if let Some(stderr) = child.stderr.take() {
        let ended_err = ended.clone();
        let out_err = out.clone();
        tokio::spawn(run_stderr(stderr, ended_err, out_err));
    }
    let proc_wait = proc.clone();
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
        let detail = signal.clone().unwrap_or_else(|| code.map(|value| value.to_string()).unwrap_or_else(|| "unknown".to_string()));
        let message = match &status {
            Ok(_) => format!("Pi process closed ({detail})."),
            Err(error) => error.to_string(),
        };
        let _ = proc_wait.exited.send(true);
        if let Some(tx) = proc_wait.worker_tx.lock().await.clone() {
            let _ = tx.send(WorkerMsg::Exit {
                message,
                code: code.map(|value| value as i64),
                signal,
                invalid: false,
                spawn: false,
            });
        }
    });
    Ok(())
}

fn keep_empty_session(session_file: &str) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(session_file);
    }
    #[cfg(not(unix))]
    {
        let _ = std::fs::OpenOptions::new().write(true).create_new(true).open(session_file);
    }
}

async fn release_one_proc(state: &StateShared, out: &OutSender, proc: &Arc<ProcShared>, emit_idle: bool, keep_empty: bool) {
    let session = proc.session_file.lock().await.clone();
    let thread_id = proc.lookup_id().await;
    let configured = *proc.configured.lock().await;
    {
        let mut guard = state.lock().await;
        guard.procs.remove(&thread_id);
        if let Some(session) = &session {
            guard.procs.remove(session);
        }
        guard.procs.remove(&proc.temp_key);
    }
    stop_proc(proc).await;
    if keep_empty
        && let Some(session) = &session
    {
        keep_empty_session(session);
    }
    if emit_idle {
        emit_event(out, "idleReleased", json!({"threadId": thread_id, "configured": configured})).await;
    }
}

async fn sweep_idle(state: &StateShared, out: &OutSender) {
    let candidates: Vec<Arc<ProcShared>> = {
        let guard = state.lock().await;
        let mut list: Vec<Arc<ProcShared>> = Vec::new();
        for proc in guard.procs.values() {
            if *proc.registered.lock().await && proc.turn.lock().await.is_none() && *proc.idle_since.lock().await > 0 {
                list.push(proc.clone());
            }
        }
        list
    };
    let mut with_since: Vec<(u128, Arc<ProcShared>)> = Vec::new();
    for proc in candidates {
        let since = *proc.idle_since.lock().await;
        with_since.push((since, proc));
    }
    with_since.sort_by_key(|(since, _)| *since);
    let excess = with_since.len().saturating_sub(PI_IDLE_THREAD_LIMIT);
    for (_, proc) in with_since.into_iter().take(excess) {
        release_one_proc(state, out, &proc, true, true).await;
    }
}

fn arm_idle_timer(state: StateShared, out: OutSender, proc: Arc<ProcShared>, generation: u64) {
    tokio::spawn(async move {
        time::sleep(Duration::from_millis(PI_THREAD_IDLE_RELEASE_MS)).await;
        if *proc.idle_gen.lock().await != generation {
            return;
        }
        if proc.turn.lock().await.is_some() {
            return;
        }
        if *proc.registered.lock().await {
            release_one_proc(&state, &out, &proc, true, true).await;
        }
        sweep_idle(&state, &out).await;
    });
}

async fn mark_idle(state: &StateShared, out: &OutSender, proc: &Arc<ProcShared>) {
    if proc.turn.lock().await.is_some() {
        return;
    }
    {
        let mut since = proc.idle_since.lock().await;
        *since = epoch_ms();
    }
    let generation = {
        let mut idle_gen = proc.idle_gen.lock().await;
        *idle_gen += 1;
        *idle_gen
    };
    arm_idle_timer(state.clone(), out.clone(), proc.clone(), generation);
    sweep_idle(state, out).await;
}

async fn finish_turn(
    state: &StateShared,
    out: &OutSender,
    proc: &Arc<ProcShared>,
    status: String,
    failure: Option<String>,
    hint: String,
    handled: bool,
) {
    let snapshot = {
        let mut turn_guard = proc.turn.lock().await;
        let Some(turn) = turn_guard.as_mut() else { return };
        if turn.finishing {
            return;
        }
        turn.finishing = true;
        TurnSnapshot {
            id: turn.id.clone(),
            started_at: turn.started_at,
            message_index: turn.message_index,
            items: turn.items.clone(),
            unprompted: turn.unprompted,
        }
    };
    let secrets = proc.secrets.lock().await.clone();
    let prefix = format!("{}:message:{}:", snapshot.id, snapshot.message_index);
    for item in &snapshot.items {
        let id = item.get("id").and_then(|v| v.as_str()).unwrap_or_default();
        if !id.starts_with(&prefix) || item.get("type").and_then(|v| v.as_str()) != Some("agentMessage") {
            continue;
        }
        let text = item.get("text").and_then(|v| v.as_str()).unwrap_or_default();
        if text.trim().is_empty() {
            continue;
        }
        let mut completed = item.clone();
        completed.as_object_mut().unwrap().insert("phase".to_string(), Value::String("final_answer".to_string()));
        {
            let mut turn_guard = proc.turn.lock().await;
            if let Some(turn) = turn_guard.as_mut() {
                for entry in turn.items.iter_mut() {
                    if entry.get("id").and_then(|v| v.as_str()) == Some(id) {
                        entry.as_object_mut().unwrap().insert("phase".to_string(), Value::String("final_answer".to_string()));
                    }
                }
            }
        }
        emit_notification(out, proc, "item/completed", json!({"item": completed})).await;
    }
    if let Some(message) = &failure {
        emit_notification(
            out,
            proc,
            "error",
            json!({
                "error": {"message": mask_values(message, &secrets), "willRetry": false},
                "_causeMessage": message,
                "_hint": hint,
            }),
        )
        .await;
    }
    if let Ok(stats) = rpc_request_proc(proc, json!({"type": "get_session_stats"}), Some(2_000)).await {
        let context = stats.get("contextUsage").cloned().unwrap_or(Value::Null);
        let tokens = context.get("tokens").and_then(|v| v.as_f64());
        let window = context.get("contextWindow").and_then(|v| v.as_f64());
        if let (Some(tokens), Some(window)) = (tokens, window)
            && tokens >= 0.0
            && window > 0.0
        {
            emit_notification(
                out,
                proc,
                "thread/tokenUsage/updated",
                json!({"tokenUsage": {"last": {"totalTokens": tokens}, "modelContextWindow": window, "estimated": true}}),
            )
            .await;
        }
        let usage = stats.get("tokens").cloned().unwrap_or(Value::Null);
        let numbers = ["input", "output", "cacheRead", "cacheWrite"]
            .iter()
            .map(|key| usage.get(*key).and_then(|v| v.as_f64()))
            .collect::<Option<Vec<_>>>();
        if let Some(values) = numbers {
            let mut params = json!({
                "usage": {
                    "inputTokens": values[0] + values[2] + values[3],
                    "outputTokens": values[1],
                    "cachedReadTokens": values[2],
                    "cachedWriteTokens": values[3],
                }
            });
            if let Some(cost) = stats.get("cost").and_then(|v| v.as_f64())
                && cost >= 0.0
            {
                params.as_object_mut().unwrap().insert("cost".to_string(), json!(cost));
            }
            emit_notification(out, proc, "openbot/usage", params).await;
        }
    }
    let final_items = {
        let turn_guard = proc.turn.lock().await;
        turn_guard.as_ref().map(|turn| turn.items.clone()).unwrap_or_default()
    };
    {
        let mut turn_guard = proc.turn.lock().await;
        *turn_guard = None;
    }
    let mut turn_params = json!({"id": snapshot.id, "status": status});
    if handled {
        turn_params.as_object_mut().unwrap().insert("handledCommand".to_string(), Value::Bool(true));
    }
    emit_notification(
        out,
        proc,
        "turn/completed",
        json!({
            "turn": turn_params,
            "_startedAt": snapshot.started_at,
            "_items": final_items,
            "_unprompted": snapshot.unprompted,
        }),
    )
    .await;
    let held = proc.held_records.lock().await.take();
    if let Some(records) = held {
        for record in records {
            Box::pin(handle_record(state, out, proc, record)).await;
        }
    }
    if proc.turn.lock().await.is_none() {
        mark_idle(state, out, proc).await;
    }
}

struct TurnSnapshot {
    id: String,
    started_at: f64,
    message_index: usize,
    items: Vec<Value>,
    unprompted: bool,
}

fn stall_watcher(state: StateShared, out: OutSender, proc: Arc<ProcShared>, turn_id: String) {
    tokio::spawn(async move {
        loop {
            let (silent_for, blocked) = {
                let turn_guard = proc.turn.lock().await;
                let Some(turn) = turn_guard.as_ref() else { break };
                if turn.id != turn_id || turn.finishing || turn.stopped {
                    break;
                }
                let silent = epoch_ms().saturating_sub(turn.last_activity_ms);
                let blocked = !turn.open_tools.is_empty() || turn.waiting_on_user > 0 || turn.compacting;
                (silent, blocked)
            };
            if silent_for >= PI_TURN_STALL_MS && !blocked {
                let failure = proc.messages.lock().await.turn_stalled.clone();
                let _ = rpc_request_proc(&proc, json!({"type": "clear_queue"}), Some(30_000)).await;
                let _ = rpc_request_proc(&proc, json!({"type": "abort"}), Some(30_000)).await;
                if let Some(tx) = proc.worker_tx.lock().await.clone() {
                    let _ = tx.send(WorkerMsg::Finish {
                        turn_id: turn_id.clone(),
                        status: "failed".to_string(),
                        failure: Some(failure),
                        hint: "stalled".to_string(),
                        handled: false,
                    });
                }
                break;
            }
            let wait = if silent_for < PI_TURN_STALL_MS { PI_TURN_STALL_MS - silent_for } else { PI_TURN_STALL_MS };
            let wait_ms = std::cmp::min(wait, 5_000) as u64;
            time::sleep(Duration::from_millis(wait_ms)).await;
        }
        let _ = state;
        let _ = out;
    });
}

async fn handle_record(state: &StateShared, out: &OutSender, proc: &Arc<ProcShared>, record: Value) {
    let record_type = record.get("type").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if record_type == "extension_ui_request" {
        let method = record.get("method").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let id = record.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let known = ["confirm", "select", "input", "editor"].contains(&method.as_str());
        if known || method == "notify" {
            if proc.is_temp().await {
                if known && !id.is_empty() {
                    let _ = proc_write(
                        proc,
                        format!("{}\n", json!({"type": "extension_ui_response", "id": id, "cancelled": true})),
                    )
                    .await;
                }
                return;
            }
            if known {
                let mut turn_guard = proc.turn.lock().await;
                if let Some(turn) = turn_guard.as_mut() {
                    turn.waiting_on_user += 1;
                }
            }
            let thread_id = proc.lookup_id().await;
            emit_event(
                out,
                "callback",
                json!({"callbackId": uuid_string(), "threadId": thread_id, "record": record}),
            )
            .await;
        }
        return;
    }
    if proc.held_records.lock().await.is_some() {
        proc.held_records.lock().await.as_mut().unwrap().push(record);
        return;
    }
    if record_type == "compaction_end" {
        emit_event(out, "compactionEnd", json!({"threadId": proc.lookup_id().await})).await;
    }
    if record_type == "agent_start" {
        let finishing = {
            let turn_guard = proc.turn.lock().await;
            turn_guard.as_ref().map(|turn| turn.finishing).unwrap_or(false)
        };
        if finishing {
            *proc.held_records.lock().await = Some(vec![record]);
            return;
        }
        let has_turn = proc.turn.lock().await.is_some();
        if !has_turn {
            let turn_id = uuid_string();
            {
                let mut turn_guard = proc.turn.lock().await;
                *turn_guard = Some(TurnState {
                    id: turn_id.clone(),
                    started_at: epoch_ms() as f64 / 1000.0,
                    message_index: 0,
                    items: Vec::new(),
                    stopped: false,
                    failure: None,
                    failure_hint: String::new(),
                    finishing: false,
                    last_activity_ms: epoch_ms(),
                    open_tools: Vec::new(),
                    waiting_on_user: 0,
                    compacting: false,
                    stalled: None,
                    unprompted: true,
                });
            }
            emit_notification(
                out,
                proc,
                "turn/started",
                json!({"turn": {"id": turn_id, "status": "inProgress"}, "unprompted": true}),
            )
            .await;
            stall_watcher(state.clone(), out.clone(), proc.clone(), turn_id);
            return;
        }
    }
    let secrets = proc.secrets.lock().await.clone();
    let cwd = proc.cwd.clone();
    if record_type == "agent_settled" {
        let (status, failure, hint) = {
            let turn_guard = proc.turn.lock().await;
            let Some(turn) = turn_guard.as_ref() else { return };
            if turn.finishing {
                return;
            }
            let failure = turn.stalled.clone().or_else(|| turn.failure.clone());
            let hint = if turn.stalled.is_some() {
                "stalled".to_string()
            } else if failure.is_some() {
                turn.failure_hint.clone()
            } else {
                String::new()
            };
            let status = if turn.stalled.is_some() || (!turn.stopped && failure.is_some()) {
                "failed"
            } else if turn.stopped {
                "interrupted"
            } else {
                "completed"
            }
            .to_string();
            (status, failure, hint)
        };
        finish_turn(state, out, proc, status, failure, hint, false).await;
        return;
    }
    {
        let mut turn_guard = proc.turn.lock().await;
        let Some(turn) = turn_guard.as_mut() else { return };
        if turn.finishing {
            return;
        }
        turn.last_activity_ms = epoch_ms();
        match record_type.as_str() {
            "compaction_start" | "compaction_end" => {
                turn.compacting = record_type == "compaction_start";
            }
            "message_update" => {
                let update = record.get("assistantMessageEvent").cloned().unwrap_or(Value::Null);
                let kind = update.get("type").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                if kind != "text_delta" && kind != "thinking_delta" {
                    return;
                }
                let delta = update.get("delta").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let index = update.get("contentIndex").and_then(|v| v.as_i64()).unwrap_or(0);
                let is_text = kind == "text_delta";
                let id = format!("{}:message:{}:{}:{}", turn.id, turn.message_index, if is_text { "text" } else { "thinking" }, index);
                let masked_delta = mask_values(&delta, &secrets);
                let started_item: Option<Value>;
                if let Some(existing) = turn.items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(id.as_str())) {
                    let current = existing.get("text").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                    existing.as_object_mut().unwrap().insert("text".to_string(), Value::String(mask_values(&format!("{current}{delta}"), &secrets)));
                    started_item = None;
                } else {
                    let item = if is_text {
                        json!({"id": id, "type": "agentMessage", "phase": "commentary", "text": ""})
                    } else {
                        json!({"id": id, "type": "reasoning", "text": ""})
                    };
                    turn.items.push(item.clone());
                    started_item = Some(item);
                }
                let turn_id = turn.id.clone();
                let started_id = id.clone();
                drop(turn_guard);
                if let Some(item) = started_item {
                    emit_notification(out, proc, "item/started", json!({"item": item})).await;
                    let mut turn_guard = proc.turn.lock().await;
                    if let Some(turn) = turn_guard.as_mut()
                        && let Some(existing) = turn.items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(started_id.as_str()))
                    {
                        existing.as_object_mut().unwrap().insert("text".to_string(), Value::String(masked_delta.clone()));
                    }
                }
                emit_notification(
                    out,
                    proc,
                    if is_text { "item/agentMessage/delta" } else { "item/reasoning/summaryTextDelta" },
                    json!({"itemId": format!("{turn_id}:message:{}:{}:{}", proc.turn.lock().await.as_ref().map(|t| t.message_index).unwrap_or(0), if is_text { "text" } else { "thinking" }, index), "delta": masked_delta, "summaryIndex": 0}),
                )
                .await;
            }
            "message_end" => {
                let message = record.get("message").cloned().unwrap_or(Value::Null);
                if message.get("role").and_then(|v| v.as_str()) != Some("assistant") {
                    return;
                }
                let usage = message.get("usage").cloned().unwrap_or(Value::Null);
                let base_id = format!("{}:message:{}", turn.id, turn.message_index);
                turn.message_index += 1;
                let prefix = format!("{base_id}:");
                turn.items.retain(|entry| !entry.get("id").and_then(|v| v.as_str()).unwrap_or_default().starts_with(&prefix));
                let stop = message.get("stopReason").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let tools_will_run = stop != "error" && stop != "aborted";
                let items = pi_message_items(&message, &base_id);
                let turn_id = turn.id.clone();
                for item in &items {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                        item_upsert(&mut turn.items, item.clone());
                        let _ = id;
                    }
                }
                if stop == "error" {
                    turn.failure = message.get("errorMessage").and_then(|v| v.as_str()).map(|s| s.to_string());
                    turn.failure_hint = "message".to_string();
                } else {
                    turn.failure = None;
                    turn.failure_hint = String::new();
                }
                if stop == "aborted" {
                    turn.stopped = true;
                }
                drop(turn_guard);
                if usage.as_object().is_some() {
                    emit_event(
                        out,
                        "cacheWrite",
                        json!({
                            "threadId": proc.lookup_id().await,
                            "written": usage.get("cacheWrite").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            "writtenH": usage.get("cacheWrite1h").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        }),
                    )
                    .await;
                }
                for item in items {
                    let is_tool = item.get("type").and_then(|v| v.as_str()) == Some("dynamicToolCall");
                    if tools_will_run && is_tool {
                        continue;
                    }
                    emit_notification(out, proc, "item/completed", json!({"item": item})).await;
                }
                let _ = turn_id;
                let _ = cwd;
            }
            "tool_execution_start" | "tool_execution_end" => {
                let done = record_type == "tool_execution_end";
                let Some(id) = record.get("toolCallId").and_then(|v| v.as_str()).map(|s| s.to_string()) else { return };
                if done {
                    turn.open_tools.retain(|open| open != &id);
                } else if !turn.open_tools.contains(&id) {
                    turn.open_tools.push(id.clone());
                }
                let tool = record.get("toolName").and_then(|v| v.as_str()).map(|s| s.to_string());
                let args = record.get("args").cloned().or_else(|| item_arguments(&turn.items, &id));
                let mut item = turn
                    .items
                    .iter()
                    .find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
                    .cloned()
                    .unwrap_or_else(|| json!({"id": id.clone()}));
                {
                    let obj = item.as_object_mut().unwrap();
                    obj.insert("id".to_string(), Value::String(id.clone()));
                    obj.insert("type".to_string(), Value::String("dynamicToolCall".to_string()));
                    match &tool {
                        Some(tool) => {
                            obj.insert("tool".to_string(), Value::String(tool.clone()));
                        }
                        None => {
                            obj.remove("tool");
                        }
                    }
                    if let Some(args) = &args {
                        obj.insert("arguments".to_string(), args.clone());
                    }
                    obj.insert(
                        "status".to_string(),
                        Value::String(if done {
                            if record.get("isError").and_then(|v| v.as_bool()) == Some(true) { "failed" } else { "completed" }
                        } else {
                            "inProgress"
                        }.to_string()),
                    );
                    if done {
                        let content = record.get("result").and_then(|r| r.get("content")).cloned().unwrap_or(Value::Null);
                        obj.insert(
                            "contentItems".to_string(),
                            json!([{"type": "inputText", "text": pi_text(&content)}]),
                        );
                    }
                    if let Some(command) = pi_shell_command(tool.as_deref(), args.as_ref().unwrap_or(&Value::Null)) {
                        obj.insert("command".to_string(), Value::String(command));
                    }
                }
                item_upsert(&mut turn.items, item.clone());
                let file_paths = pi_tool_file_paths(tool.as_deref(), args.as_ref().unwrap_or(&Value::Null), &cwd);
                drop(turn_guard);
                let mut params = json!({"item": item});
                if !file_paths.is_empty() {
                    params.as_object_mut().unwrap().insert("filePaths".to_string(), json!(file_paths));
                }
                emit_notification(out, proc, if done { "item/completed" } else { "item/started" }, params).await;
            }
            _ => {}
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn handle_exit(
    state: &StateShared,
    out: &OutSender,
    proc: &Arc<ProcShared>,
    message: String,
    code: Option<i64>,
    signal: Option<String>,
    invalid: bool,
    spawn: bool,
) {
    let stopping = *proc.stopping.lock().await;
    let registered = *proc.registered.lock().await;
    let term = if invalid || spawn {
        fail("error", message.clone())
    } else {
        Failure { kind: "closed".to_string(), message: message.clone(), code, signal: signal.clone(), data_kind: None }
    };
    let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = proc.pending.lock().await.drain().map(|(_, sender)| sender).collect();
    for sender in pending {
        let _ = sender.send(Err(term.clone()));
    }
    let _ = proc.stdin_tx.lock().await.take();
    let thread_id = proc.lookup_id().await;
    let has_turn = proc.turn.lock().await.is_some();
    if has_turn {
        if invalid || spawn {
            finish_turn(state, out, proc, "failed".to_string(), Some(message.clone()), "provider_exited".to_string(), false).await;
        } else {
            let stopped = proc
                .turn
                .lock()
                .await
                .as_ref()
                .map(|turn| turn.stopped)
                .unwrap_or(false);
            if stopped {
                finish_turn(state, out, proc, "interrupted".to_string(), None, String::new(), false).await;
            } else {
                let failure = proc.messages.lock().await.pi_thread_stopped.clone();
                finish_turn(state, out, proc, "failed".to_string(), Some(failure), "provider_exited".to_string(), false).await;
            }
        }
    }
    if let Some(session) = proc.session_file.lock().await.clone() {
        keep_empty_session(&session);
    }
    {
        let mut guard = state.lock().await;
        guard.procs.remove(&thread_id);
        guard.procs.remove(&proc.temp_key);
    }
    if registered && !stopping {
        emit_event(
            out,
            "threadExit",
            json!({
                "threadId": thread_id,
                "error": {"kind": term.kind, "message": term.message, "code": term.code, "signal": term.signal, "invalid": invalid, "spawn": spawn},
            }),
        )
        .await;
    }
}

async fn run_worker(state: StateShared, out: OutSender, proc: Arc<ProcShared>, mut rx: mpsc::UnboundedReceiver<WorkerMsg>) {
    while let Some(message) = rx.recv().await {
        match message {
            WorkerMsg::Record(record) => handle_record(&state, &out, &proc, record).await,
            WorkerMsg::Finish { turn_id, status, failure, hint, handled } => {
                let matches = proc
                    .turn
                    .lock()
                    .await
                    .as_ref()
                    .map(|turn| turn.id == turn_id)
                    .unwrap_or(false);
                if matches {
                    if status == "__promptError" {
                        let stopped = proc.turn.lock().await.as_ref().map(|turn| turn.stopped).unwrap_or(false);
                        if hint == "closed" {
                            if stopped {
                                finish_turn(&state, &out, &proc, "interrupted".to_string(), None, String::new(), false).await;
                            } else {
                                let failure_text = proc.messages.lock().await.pi_thread_stopped.clone();
                                finish_turn(&state, &out, &proc, "failed".to_string(), Some(failure_text), "provider_exited".to_string(), false).await;
                            }
                        } else {
                            finish_turn(&state, &out, &proc, "failed".to_string(), failure, "classified".to_string(), false).await;
                        }
                    } else {
                        finish_turn(&state, &out, &proc, status, failure, hint, handled).await;
                    }
                }
            }
            WorkerMsg::Exit { message, code, signal, invalid, spawn } => {
                handle_exit(&state, &out, &proc, message, code, signal, invalid, spawn).await;
                break;
            }
        }
    }
}

fn parse_messages(params: &Value) -> PiMessages {
    let get = |key: &str| {
        params
            .get("messages")
            .and_then(|m| m.get(key))
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string()
    };
    PiMessages {
        busy: get("busy"),
        invalid_model: get("invalidModel"),
        identity: get("identity"),
        resume_cancelled: get("resumeCancelled"),
        pi_thread_stopped: get("piThreadStopped"),
        context_too_small: get("contextTooSmall"),
        steer_changed: get("steerChanged"),
        turn_stalled: get("turnStalled"),
    }
}

fn parse_secrets(params: &Value) -> Vec<String> {
    params
        .get("secrets")
        .and_then(|v| v.as_array())
        .map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

async fn lookup_proc(state: &StateShared, id: &str) -> Option<Arc<ProcShared>> {
    state.lock().await.procs.get(id).cloned()
}

async fn configure_proc(proc: &ProcShared, configure: &Value) -> Result<(), Failure> {
    let messages = proc.messages.lock().await.clone();
    if configure.get("invalidModel").and_then(|v| v.as_bool()) == Some(true) {
        return Err(fail_data("invalidModel", messages.invalid_model.clone(), "invalidModel"));
    }
    let provider = configure.get("provider").and_then(|v| v.as_str()).map(|s| s.to_string());
    let model_id = configure.get("modelId").and_then(|v| v.as_str()).map(|s| s.to_string());
    if let (Some(provider), Some(model_id)) = (provider, model_id) {
        rpc_request_proc(proc, json!({"type": "set_model", "provider": provider, "modelId": model_id}), Some(30_000)).await?;
    }
    if let Some(level) = configure.get("level").and_then(|v| v.as_str()) {
        rpc_request_proc(proc, json!({"type": "set_thinking_level", "level": level}), Some(30_000)).await?;
    }
    Ok(())
}

fn configure_failure(error: Failure) -> Failure {
    if error.kind == "invalidModel" {
        return error;
    }
    fail_data("configure", error.message.clone(), error.data_kind.as_deref().unwrap_or(""))
}

async fn state_thread_start(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let key = str_field(&params, "key").unwrap_or_else(uuid_string);
    let cwd = params.get("spawn").and_then(|s| s.get("cwd")).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let proc = Arc::new(ProcShared::new(key.clone(), cwd));
    *proc.secrets.lock().await = parse_secrets(&params);
    *proc.messages.lock().await = parse_messages(&params);
    *proc.configured.lock().await = params.get("configured").and_then(|v| v.as_bool()).unwrap_or(true);
    *proc.request_ms.lock().await = params.get("timeouts").and_then(|t| t.get("requestMs")).and_then(|v| v.as_u64()).unwrap_or(30_000);
    {
        let mut guard = state.lock().await;
        guard.procs.insert(key.clone(), proc.clone());
    }
    let result: Result<Value, Failure> = async {
        spawn_state_proc(state.clone(), out.clone(), proc.clone(), params.get("spawn").unwrap_or(&Value::Null)).await?;
        if let Some(switch_path) = params.get("switchSessionPath").and_then(|v| v.as_str()) {
            let timeout_ms = params.get("switchTimeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000);
            let loaded = rpc_request_proc(&proc, json!({"type": "switch_session", "sessionPath": switch_path}), Some(timeout_ms)).await?;
            if loaded.get("cancelled").and_then(|v| v.as_bool()) == Some(true) {
                let messages = proc.messages.lock().await.clone();
                return Err(fail_data("resumeCancelled", messages.resume_cancelled.clone(), "resumeCancelled"));
            }
        }
        let get_state_ms = params.get("getStateTimeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000);
        let state_value = rpc_request_proc(&proc, json!({"type": "get_state"}), Some(get_state_ms)).await?;
        let Some(session_file) = state_value.get("sessionFile").and_then(|v| v.as_str()).map(|s| s.to_string()) else {
            let messages = proc.messages.lock().await.clone();
            return Err(fail_data("identity", messages.identity.clone(), "identity"));
        };
        if params.get("resume").and_then(|v| v.as_bool()) == Some(true)
            && let Some(requested) = params.get("requestedId").and_then(|v| v.as_str())
            && requested != session_file.as_str()
        {
            let messages = proc.messages.lock().await.clone();
            return Err(fail_data("identity", messages.identity.clone(), "identity"));
        }
        *proc.session_file.lock().await = Some(session_file.clone());
        {
            let mut guard = state.lock().await;
            guard.procs.remove(&key);
            guard.procs.insert(session_file.clone(), proc.clone());
        }
        configure_proc(&proc, params.get("configure").unwrap_or(&Value::Null)).await.map_err(configure_failure)?;
        *proc.registered.lock().await = true;
        let generation = {
            let mut idle_gen = proc.idle_gen.lock().await;
            *idle_gen += 1;
            *idle_gen
        };
        arm_idle_timer(state.clone(), out.clone(), proc.clone(), generation);
        Ok(json!({"sessionFile": session_file, "state": state_value}))
    }
    .await;
    if result.is_err() {
        {
            let mut guard = state.lock().await;
            guard.procs.remove(&key);
            if let Some(session) = proc.session_file.lock().await.clone() {
                guard.procs.remove(&session);
            }
        }
        stop_proc(&proc).await;
    }
    result
}

async fn state_turn_start(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_proc(state, &thread_id).await else {
        return Err(fail_data("unknownSession", format!("Unknown Pi session: {thread_id}"), "unknownSession"));
    };
    let messages = proc.messages.lock().await.clone();
    {
        let turn_guard = proc.turn.lock().await;
        if let Some(turn) = turn_guard.as_ref() {
            if turn.unprompted {
                return Err(fail_data("turnActive", messages.busy.clone(), "turnActive"));
            }
            return Err(fail_data("busy", messages.busy.clone(), "busy"));
        }
    }
    configure_proc(&proc, params.get("configure").unwrap_or(&Value::Null)).await.map_err(configure_failure)?;
    let turn_id = str_field(&params, "clientTurnId").filter(|s| !s.is_empty()).unwrap_or_else(uuid_string);
    {
        let mut turn_guard = proc.turn.lock().await;
        if turn_guard.is_some() {
            return Err(fail_data("busy", messages.busy.clone(), "busy"));
        }
        *turn_guard = Some(TurnState {
            id: turn_id.clone(),
            started_at: epoch_ms() as f64 / 1000.0,
            message_index: 0,
            items: {
                let user_text = str_field(&params, "userText").unwrap_or_default();
                if user_text.is_empty() {
                    Vec::new()
                } else {
                    vec![json!({
                        "id": format!("{turn_id}:user:{}", uuid_string()),
                        "type": "userMessage",
                        "content": [{"type": "text", "text": user_text}],
                    })]
                }
            },
            stopped: false,
            failure: None,
            failure_hint: String::new(),
            finishing: false,
            last_activity_ms: epoch_ms(),
            open_tools: Vec::new(),
            waiting_on_user: 0,
            compacting: false,
            stalled: None,
            unprompted: false,
        });
    }
    {
        let mut generation = proc.idle_gen.lock().await;
        *generation += 1;
    }
    emit_notification(&out, &proc, "turn/started", json!({"turn": {"id": turn_id, "status": "inProgress"}})).await;
    let prompt = params.get("prompt").cloned().unwrap_or(json!({}));
    let answered = Arc::new(AtomicBool::new(false));
    {
        let proc_task = proc.clone();
        let answered_task = answered.clone();
        let turn_task = turn_id.clone();
        tokio::spawn(async move {
            let mut command = json!({"type": "prompt", "message": prompt.get("message").and_then(|v| v.as_str()).unwrap_or_default()});
            if let Some(images) = prompt.get("images") {
                command.as_object_mut().unwrap().insert("images".to_string(), images.clone());
            }
            let result = rpc_request_proc(&proc_task, command, None).await;
            answered_task.store(true, Ordering::SeqCst);
            let message = match result {
                Ok(response) => {
                    if response.get("disposition").and_then(|v| v.as_str()) == Some("handled") {
                        Some(WorkerMsg::Finish {
                            turn_id: turn_task,
                            status: "completed".to_string(),
                            failure: None,
                            hint: String::new(),
                            handled: true,
                        })
                    } else {
                        None
                    }
                }
                Err(error) => Some(WorkerMsg::Finish {
                    turn_id: turn_task,
                    status: "__promptError".to_string(),
                    failure: Some(if error.kind == "closed" { error.message.clone() } else { format!("Error: {}", error.message) }),
                    hint: if error.kind == "closed" { "closed".to_string() } else { "classified".to_string() },
                    handled: false,
                }),
            };
            if let Some(message) = message
                && let Some(tx) = proc_task.worker_tx.lock().await.clone()
            {
                let _ = tx.send(message);
            }
        });
    }
    let request_ms = params.get("timeouts").and_then(|t| t.get("requestMs")).and_then(|v| v.as_u64()).unwrap_or(30_000);
    if request_ms > 0 {
        let proc_watch = proc.clone();
        let turn_watch = turn_id.clone();
        tokio::spawn(async move {
            time::sleep(Duration::from_millis(request_ms)).await;
            if answered.load(Ordering::SeqCst) {
                return;
            }
            let (waiting, matches) = {
                let turn_guard = proc_watch.turn.lock().await;
                match turn_guard.as_ref() {
                    Some(turn) => (turn.waiting_on_user, turn.id == turn_watch && !turn.finishing),
                    None => (0, false),
                }
            };
            if !matches || waiting > 0 {
                return;
            }
            let failure_text = match rpc_request_proc(&proc_watch, json!({"type": "get_state"}), Some(request_ms)).await {
                Ok(state_value) => {
                    if state_value.get("isStreaming").and_then(|v| v.as_bool()) == Some(true)
                        || state_value.get("isCompacting").and_then(|v| v.as_bool()) == Some(true)
                    {
                        return;
                    }
                    "Error: Pi request timed out: prompt".to_string()
                }
                Err(error) => {
                    if error.kind == "timeout" {
                        format!("Error: Pi request timed out: {}", error.data_kind.as_deref().unwrap_or("get_state"))
                    } else {
                        format!("Error: {}", error.message)
                    }
                }
            };
            if answered.load(Ordering::SeqCst) {
                return;
            }
            if let Some(tx) = proc_watch.worker_tx.lock().await.clone() {
                let _ = tx.send(WorkerMsg::Finish {
                    turn_id: turn_watch,
                    status: "failed".to_string(),
                    failure: Some(failure_text),
                    hint: "classified".to_string(),
                    handled: false,
                });
            }
        });
    }
    stall_watcher(state.clone(), out.clone(), proc.clone(), turn_id.clone());
    Ok(json!({"turn": {"id": turn_id, "status": "inProgress"}, "turnId": turn_id}))
}

async fn state_turn_steer(state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_proc(state, &thread_id).await else {
        return Err(fail_data("unknownSession", format!("Unknown Pi session: {thread_id}"), "unknownSession"));
    };
    let messages = proc.messages.lock().await.clone();
    let expected = str_field(&params, "expectedTurnId").unwrap_or_default();
    let turn_id = {
        let turn_guard = proc.turn.lock().await;
        match turn_guard.as_ref() {
            Some(turn) if turn.id == expected && !turn.stopped && !turn.finishing => turn.id.clone(),
            _ => return Err(fail_data("steerChanged", messages.steer_changed.clone(), "steerChanged")),
        }
    };
    let prompt = params.get("prompt").cloned().unwrap_or(json!({}));
    let prompt_message = prompt.get("message").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let timeout_ms = params.get("timeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000);
    let mut command = json!({"type": "steer", "message": prompt_message});
    if let Some(images) = prompt.get("images") {
        command.as_object_mut().unwrap().insert("images".to_string(), images.clone());
    }
    let steer_result = rpc_request_proc(&proc, command, Some(timeout_ms)).await;
    if let Err(error) = steer_result {
        if error.kind == "timeout" {
            let cleared = rpc_request_proc(&proc, json!({"type": "clear_queue"}), Some(30_000)).await?;
            let mut steering: Vec<String> = cleared
                .get("steering")
                .and_then(|v| v.as_array())
                .map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            if let Some(index) = steering.iter().position(|text| text == &prompt_message) {
                steering.remove(index);
            }
            for text in steering {
                let still = {
                    let turn_guard = proc.turn.lock().await;
                    matches!(turn_guard.as_ref(), Some(turn) if turn.id == turn_id && !turn.stopped && !turn.finishing)
                };
                if !still {
                    break;
                }
                if let Err(drop_error) = rpc_request_proc(&proc, json!({"type": "steer", "message": text}), Some(30_000)).await {
                    let _ = drop_error;
                }
            }
        } else {
            return Err(error);
        }
    }
    let still = {
        let turn_guard = proc.turn.lock().await;
        matches!(turn_guard.as_ref(), Some(turn) if turn.id == turn_id && !turn.stopped && !turn.finishing)
    };
    if !still {
        let _ = rpc_request_proc(&proc, json!({"type": "clear_queue"}), Some(30_000)).await;
        return Err(fail_data("steerChanged", messages.steer_changed.clone(), "steerChanged"));
    }
    let user_text = str_field(&params, "userText").unwrap_or_default();
    {
        let secrets = proc.secrets.lock().await.clone();
        let mut turn_guard = proc.turn.lock().await;
        if let Some(turn) = turn_guard.as_mut() {
            turn.items.push(json!({
                "id": format!("{}:user:{}", turn.id, uuid_string()),
                "type": "userMessage",
                "content": [{"type": "text", "text": mask_values(&user_text, &secrets)}],
            }));
        }
    }
    Ok(json!({"turn": {"id": turn_id, "status": "inProgress"}, "turnId": turn_id}))
}

async fn state_turn_interrupt(state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_proc(state, &thread_id).await else { return Ok(json!({})) };
    let has_turn = {
        let mut turn_guard = proc.turn.lock().await;
        match turn_guard.as_mut() {
            Some(turn) => {
                turn.stopped = true;
                true
            }
            None => false,
        }
    };
    if has_turn {
        rpc_request_proc(&proc, json!({"type": "clear_queue"}), Some(30_000)).await?;
        rpc_request_proc(&proc, json!({"type": "abort"}), Some(30_000)).await?;
    }
    Ok(json!({}))
}

const PI_COMPACTION_NO_OP: &str = r"(?i)^\s*(?:nothing to compact \(session too small\)|already compacted)\s*$";
const CONTEXT_TOO_SMALL: &str = r"(?i)\bcannot be reduced further without losing the latest exchange\b|\bnothing to compact yet\b|\bnothing to compact \(session too small\)|\bgreater than the context length\b|\blonger than the context length\b|\bexceeds the available context size\b|\bexceed_context_size_error\b|\bcontext_length_exceeded\b|\bleaves no room for generation\b";

async fn notify_context_usage(out: &OutSender, proc: &ProcShared) {
    if let Ok(stats) = rpc_request_proc(proc, json!({"type": "get_session_stats"}), Some(2_000)).await {
        let context = stats.get("contextUsage").cloned().unwrap_or(Value::Null);
        if let (Some(tokens), Some(window)) = (
            context.get("tokens").and_then(|v| v.as_f64()),
            context.get("contextWindow").and_then(|v| v.as_f64()),
        ) && tokens >= 0.0
            && window > 0.0
        {
            emit_notification(
                out,
                proc,
                "thread/tokenUsage/updated",
                json!({"tokenUsage": {"last": {"totalTokens": tokens}, "modelContextWindow": window, "estimated": true}}),
            )
            .await;
        }
    }
}

async fn state_compact(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_proc(state, &thread_id).await else {
        return Err(fail_data("unknownSession", format!("Unknown Pi session: {thread_id}"), "unknownSession"));
    };
    let timeout_ms = params.get("timeoutMs").and_then(|v| v.as_u64()).unwrap_or(120_000);
    let compact = rpc_request_proc(&proc, json!({"type": "compact"}), Some(timeout_ms)).await;
    if let Err(error) = compact {
        let message = error.message.clone();
        let no_op = regex::Regex::new(PI_COMPACTION_NO_OP).map(|re| re.is_match(&message)).unwrap_or(false);
        let too_small = regex::Regex::new(CONTEXT_TOO_SMALL).map(|re| re.is_match(&message)).unwrap_or(false);
        if !no_op && !too_small {
            return Err(error);
        }
        let share = match rpc_request_proc(&proc, json!({"type": "get_session_stats"}), Some(2_000)).await {
            Ok(stats) => {
                let context = stats.get("contextUsage").cloned().unwrap_or(Value::Null);
                match (
                    context.get("tokens").and_then(|v| v.as_f64()),
                    context.get("contextWindow").and_then(|v| v.as_f64()),
                ) {
                    (Some(tokens), Some(window)) if tokens >= 0.0 && window > 0.0 => Some(tokens / window),
                    _ => None,
                }
            }
            Err(_) => None,
        };
        let threshold = params.get("threshold").and_then(|v| v.as_f64()).unwrap_or(0.8);
        let full = share.map(|value| value >= threshold).unwrap_or(false);
        if full && too_small {
            let messages = proc.messages.lock().await.clone();
            return Err(fail("request", messages.context_too_small.clone()));
        }
        if !no_op || full || share.is_none() {
            return Err(error);
        }
    }
    notify_context_usage(&out, &proc).await;
    Ok(json!({}))
}

async fn state_model_list(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let key = format!("temp:models:{}", uuid_string());
    let cwd = params.get("spawn").and_then(|s| s.get("cwd")).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let proc = Arc::new(ProcShared::new(key.clone(), cwd));
    *proc.secrets.lock().await = parse_secrets(&params);
    let result: Result<Value, Failure> = async {
        spawn_state_proc(state.clone(), out.clone(), proc.clone(), params.get("spawn").unwrap_or(&Value::Null)).await?;
        let get_state_ms = params.get("getStateTimeoutMs").and_then(|v| v.as_u64());
        let state_value = rpc_request_proc(&proc, json!({"type": "get_state"}), get_state_ms).await?;
        let list_ms = params.get("listTimeoutMs").and_then(|v| v.as_u64());
        let listed = rpc_request_proc(&proc, json!({"type": "get_available_models"}), list_ms).await?;
        Ok(json!({"state": state_value, "models": listed.get("models").cloned().unwrap_or(Value::Null)}))
    }
    .await;
    stop_proc(&proc).await;
    result
}

async fn state_read_messages(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let session_file = str_field(&params, "sessionFile").unwrap_or_default();
    if let Some(proc) = lookup_proc(state, &session_file).await
        && *proc.registered.lock().await
    {
        let response = rpc_request_proc(&proc, json!({"type": "get_messages"}), Some(30_000)).await?;
        return Ok(json!({"messages": response.get("messages").cloned().unwrap_or(Value::Null), "live": true}));
    }
    let key = format!("temp:read:{}", uuid_string());
    let cwd = params.get("spawn").and_then(|s| s.get("cwd")).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let proc = Arc::new(ProcShared::new(key, cwd));
    *proc.secrets.lock().await = parse_secrets(&params);
    *proc.messages.lock().await = parse_messages(&params);
    let result: Result<Value, Failure> = async {
        spawn_state_proc(state.clone(), out.clone(), proc.clone(), params.get("spawn").unwrap_or(&Value::Null)).await?;
        let loaded = rpc_request_proc(&proc, json!({"type": "switch_session", "sessionPath": session_file}), Some(30_000)).await?;
        if loaded.get("cancelled").and_then(|v| v.as_bool()) == Some(true) {
            let messages = proc.messages.lock().await.clone();
            return Err(fail_data("resumeCancelled", messages.resume_cancelled.clone(), "resumeCancelled"));
        }
        let response = rpc_request_proc(&proc, json!({"type": "get_messages"}), Some(30_000)).await?;
        Ok(json!({"messages": response.get("messages").cloned().unwrap_or(Value::Null), "live": false}))
    }
    .await;
    stop_proc(&proc).await;
    result
}

async fn state_release_thread(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_proc(state, &thread_id).await else { return Ok(json!({})) };
    if proc.turn.lock().await.is_some() {
        let messages = proc.messages.lock().await.clone();
        return Err(fail_data("busy", messages.busy.clone(), "busy"));
    }
    let keep_empty = params.get("keepEmpty").and_then(|v| v.as_bool()).unwrap_or(true);
    release_one_proc(state, &out, &proc, false, keep_empty).await;
    Ok(json!({}))
}

async fn state_release_idle(state: &StateShared, out: OutSender) -> Result<Value, Failure> {
    let all: Vec<Arc<ProcShared>> = {
        let guard = state.lock().await;
        guard.procs.values().cloned().collect()
    };
    let mut procs: Vec<Arc<ProcShared>> = Vec::new();
    for proc in all {
        if proc.session_file.lock().await.is_some() {
            procs.push(proc);
        }
    }
    let mut released = Vec::new();
    for proc in procs {
        if proc.turn.lock().await.is_some() {
            continue;
        }
        released.push(proc.lookup_id().await);
        release_one_proc(state, &out, &proc, true, true).await;
    }
    Ok(json!({"released": released}))
}

async fn state_stop_all(state: &StateShared) -> Result<Value, Failure> {
    let procs: Vec<Arc<ProcShared>> = {
        let mut guard = state.lock().await;
        let list: Vec<Arc<ProcShared>> = guard.procs.values().cloned().collect();
        guard.procs.clear();
        list
    };
    for proc in procs {
        stop_proc(&proc).await;
    }
    Ok(json!({}))
}

async fn state_callback_result(state: &StateShared, params: Value) {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_proc(state, &thread_id).await else { return };
    let result = params.get("result").cloned().unwrap_or(Value::Null);
    let handled = result.get("handled").and_then(|v| v.as_bool()) == Some(true);
    if handled {
        return;
    }
    {
        let mut turn_guard = proc.turn.lock().await;
        if let Some(turn) = turn_guard.as_mut() {
            if turn.waiting_on_user > 0 {
                turn.waiting_on_user -= 1;
            }
            turn.last_activity_ms = epoch_ms();
        }
    }
    let _ = proc_write(&proc, format!("{}\n", result)).await;
}

async fn dispatch(shared: Shared, state: StateShared, out: OutSender, message: Value) {
    let request_id = message.get("id").and_then(|v| v.as_u64());
    let method = str_field(&message, "method").unwrap_or_default();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    match method.as_str() {
        "start" => send_reply(&out, request_id, start_child(&shared, out.clone(), params).await).await,
        "request" => {
            let command = params.get("command").cloned().unwrap_or_else(|| json!({}));
            let timeout_ms = params.get("timeoutMs").and_then(|v| v.as_u64());
            send_reply(&out, request_id, rpc_request(&shared, command, timeout_ms).await).await;
        }
        "send" => {
            let record = params.get("record").cloned().unwrap_or_else(|| json!({}));
            let _ = child_write(&shared, format!("{}\n", record)).await;
        }
        "stop" => {
            stop_child(&shared).await;
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "threadStart" => send_reply(&out, request_id, state_thread_start(&state, out.clone(), params).await).await,
        "turnStart" => send_reply(&out, request_id, state_turn_start(&state, out.clone(), params).await).await,
        "turnSteer" => send_reply(&out, request_id, state_turn_steer(&state, params).await).await,
        "turnInterrupt" => send_reply(&out, request_id, state_turn_interrupt(&state, params).await).await,
        "compact" => send_reply(&out, request_id, state_compact(&state, out.clone(), params).await).await,
        "modelList" => send_reply(&out, request_id, state_model_list(&state, out.clone(), params).await).await,
        "readMessages" => send_reply(&out, request_id, state_read_messages(&state, out.clone(), params).await).await,
        "releaseThread" => send_reply(&out, request_id, state_release_thread(&state, out.clone(), params).await).await,
        "releaseIdleThreads" => send_reply(&out, request_id, state_release_idle(&state, out.clone()).await).await,
        "stopAll" => send_reply(&out, request_id, state_stop_all(&state).await).await,
        "callbackResult" => state_callback_result(&state, params).await,
        _ => {
            send_reply(&out, request_id, Err(fail("unknown", format!("Unknown daemon method: {method}")))).await;
        }
    }
}

#[tokio::main(flavor = "multi_thread")]
async fn main() {
    let shared: Shared = Arc::new(Mutex::new(Core::new()));
    let state: StateShared = Arc::new(Mutex::new(StateCore { procs: HashMap::new() }));
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Value>();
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
