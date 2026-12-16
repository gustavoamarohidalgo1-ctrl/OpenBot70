use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch, Mutex, Notify};
use tokio::time;

const LINE_LIMIT_BYTES: usize = 256 * 1024 * 1024;
const STOP_GRACE_MS: u64 = 10_000;
const THREAD_CLOSE_WAIT_MS: u64 = 10_000;
const TURN_STALL_MS: u64 = 15 * 60_000;
const TOOL_STALL_MS: u64 = 60 * 60_000;
const RETRY_STALL_MS: u64 = 25 * 60_000;
const STALL_CHECK_MS: u64 = 60_000;
const STDERR_END_WAIT_MS: u64 = 250;
const PROBE_TIMEOUT_MS: u64 = 10_000;
const PROBE_OUTPUT_LIMIT: usize = 64 * 1024;

type TurnKey = (String, String);
type Shared = Arc<Mutex<Core>>;

enum InternalAction {
    Interrupt(TurnKey),
    Check { generation: u64, default_ms: u64 },
}
type OutSender = mpsc::UnboundedSender<Value>;

fn crash_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\bpanicked at\b|^(?:\S+\s+)?FATAL\s|^(?:[A-Za-z]*Error|error|fatal)(?: ?\[[^\]]+\])?:\s*\S").unwrap())
}
fn timestamp_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\s+").unwrap())
}
fn token_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(?i)(?:sk|sess|Bearer|token)[-_a-zA-Z0-9.=]{8,}").unwrap())
}
fn email_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}").unwrap())
}
fn windows_sandbox_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(?s)^(?:execution error|Failed to create unified exec process): .*\b(?:CryptUnprotectData failed|registered Core)\b").unwrap())
}
fn linux_sandbox_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^\s*bwrap: (?:Failed to make / slave|setting up uid map|No permissions to creat(?:e a new|ing new) namespace|Creating new namespace failed|pivot_root\b|loopback: Failed RTM_NEW(?:ADDR|LINK))").unwrap())
}
fn ansi_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new("\x1b(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^\x1b\x07]*(?:\x07|\x1b\\\\)|[@-Z\\-_])").unwrap())
}

fn redact_diagnostic(message: &str) -> String {
    let out = token_re().replace_all(message, "[redacted]");
    email_re().replace_all(&out, "[redacted-email]").into_owned()
}

#[derive(Clone, Serialize)]
struct Failure {
    kind: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Box<Value>>,
}

fn fail(kind: &str, message: String) -> Failure {
    Failure { kind: kind.to_string(), message, code: None, data: None }
}

struct Steer {
    delivery_id: String,
    text: String,
    accepted: bool,
    rpc_id: i64,
}

struct Clock {
    thread_id: String,
    last_activity: Instant,
    open_items: HashSet<String>,
    retrying: bool,
}

#[derive(Clone)]
enum ProbeCache {
    Ok,
    Failure(String),
}

#[derive(Clone, Default)]
struct Config {
    default_timeout_ms: u64,
    executable: String,
    env: HashMap<String, String>,
    sandbox_unavailable: String,
    turn_stalled: String,
    unresponsive: String,
    too_large: String,
}

struct Core {
    config: Config,
    started: bool,
    stopping: bool,
    generation: u64,
    failed_generation: Option<u64>,
    child_pid: Option<u32>,
    child_stdin: Option<mpsc::Sender<String>>,
    pending: HashMap<String, oneshot::Sender<Result<Value, Failure>>>,
    next_id: i64,
    probing: bool,
    tool_requests: HashMap<String, TurnKey>,
    server_request_ids: HashMap<String, Value>,
    host_requests: HashMap<String, TurnKey>,
    interrupted_turns: HashSet<TurnKey>,
    live_turns: HashSet<TurnKey>,
    unsandboxed_turns: HashSet<TurnKey>,
    open_turns: HashSet<String>,
    stop_watches: HashMap<TurnKey, Vec<String>>,
    abandoned_turns: HashMap<TurnKey, (String, u128)>,
    subagent_parents: HashMap<String, String>,
    stopped_parents: HashSet<String>,
    turn_clocks: HashMap<TurnKey, Clock>,
    steers: HashMap<TurnKey, Vec<Steer>>,
    late_steers: HashSet<i64>,
    user_inputs: HashMap<TurnKey, HashSet<String>>,
    thread_closings: HashMap<String, watch::Sender<bool>>,
    thread_work: i64,
    sandbox_warnings: HashMap<String, String>,
    probe_cache: Option<ProbeCache>,
    probe_running: bool,
    stall_last: Instant,
    interrupt_tx: Option<mpsc::UnboundedSender<InternalAction>>,
}

impl Core {
    fn new() -> Self {
        Core {
            config: Config::default(),
            started: false,
            stopping: false,
            generation: 0,
            failed_generation: None,
            child_pid: None,
            child_stdin: None,
            pending: HashMap::new(),
            next_id: 1,
            probing: false,
            tool_requests: HashMap::new(),
            server_request_ids: HashMap::new(),
            host_requests: HashMap::new(),
            interrupted_turns: HashSet::new(),
            live_turns: HashSet::new(),
            unsandboxed_turns: HashSet::new(),
            open_turns: HashSet::new(),
            stop_watches: HashMap::new(),
            abandoned_turns: HashMap::new(),
            subagent_parents: HashMap::new(),
            stopped_parents: HashSet::new(),
            turn_clocks: HashMap::new(),
            steers: HashMap::new(),
            late_steers: HashSet::new(),
            user_inputs: HashMap::new(),
            thread_closings: HashMap::new(),
            thread_work: 0,
            sandbox_warnings: HashMap::new(),
            probe_cache: None,
            probe_running: false,
            stall_last: Instant::now(),
            interrupt_tx: None,
        }
    }

    fn mark_thread_closed(&mut self, thread_id: &str) {
        if let Some(sender) = self.thread_closings.remove(thread_id) {
            let _ = sender.send(true);
        }
    }

    fn forget_turns(&mut self) {
        self.stop_watches.clear();
        self.live_turns.clear();
        self.unsandboxed_turns.clear();
        self.abandoned_turns.clear();
        self.subagent_parents.clear();
        self.stopped_parents.clear();
        self.turn_clocks.clear();
        self.host_requests.clear();
        self.steers.clear();
        self.late_steers.clear();
        self.user_inputs.clear();
        self.open_turns.clear();
        let closings: Vec<String> = self.thread_closings.keys().cloned().collect();
        for thread_id in closings {
            self.mark_thread_closed(&thread_id);
        }
    }

    fn closing_sender(&mut self, thread_id: &str) -> watch::Sender<bool> {
        if let Some(sender) = self.thread_closings.get(thread_id) {
            return sender.clone();
        }
        let (sender, _) = watch::channel(false);
        self.thread_closings.insert(thread_id.to_string(), sender.clone());
        sender
    }
}

#[derive(Default)]
struct DiagState {
    last_record: Option<String>,
    last_crash: Option<String>,
}

fn epoch_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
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
    let hex: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let joined: String = hex.concat();
    format!("{}-{}-{}-{}-{}", &joined[0..8], &joined[8..12], &joined[12..16], &joined[16..20], &joined[20..32])
}

fn counter() -> u64 {
    static VALUE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    VALUE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

fn as_record(value: &Value) -> Option<&Map<String, Value>> {
    value.as_object()
}
fn str_field(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(|item| item.as_str()).map(|item| item.to_string())
}
fn thread_id_of(params: &Value) -> Option<String> {
    str_field(params, "threadId")
}
fn turn_key_of(params: &Value) -> Option<TurnKey> {
    let thread_id = thread_id_of(params)?;
    let turn_id = str_field(params, "turnId").or_else(|| params.get("turn").and_then(|turn| str_field(turn, "id")))?;
    Some((thread_id, turn_id))
}
fn input_text(content: &Value) -> String {
    let Some(parts) = content.as_array() else { return String::new() };
    parts
        .iter()
        .filter(|part| part.get("type").and_then(|t| t.as_str()) == Some("text"))
        .filter_map(|part| part.get("text").and_then(|t| t.as_str()))
        .collect::<Vec<&str>>()
        .join("\n")
}
fn pending_key(id: &Value) -> Option<String> {
    if let Some(number) = id.as_i64() {
        Some(format!("n:{number}"))
    } else if let Some(text) = id.as_str() {
        Some(format!("s:{text}"))
    } else { id.as_u64().map(|number| format!("n:{number}")) }
}
fn without_turn_context(params: &Value) -> Value {
    let Some(record) = as_record(params) else { return json!({}) };
    let mut out = Map::new();
    for (key, value) in record {
        if !matches!(key.as_str(), "memoryContext" | "sectionTeammates" | "savedLogins" | "turnStyleReminder") {
            out.insert(key.clone(), value.clone());
        }
    }
    Value::Object(out)
}
fn wire_params(method: &str, params: &Value) -> Value {
    if method == "thread/start" {
        return without_turn_context(params);
    }
    if method == "thread/resume" {
        let mut out = without_turn_context(params);
        if let Some(record) = out.as_object_mut() {
            record.insert("excludeTurns".to_string(), Value::Bool(true));
        }
        return out;
    }
    params.clone()
}
fn is_thread_closing(error: &Failure, thread_id: &str) -> bool {
    error.kind == "appServer"
        && error.code == Some(-32_600)
        && error.message.starts_with(&format!("thread {thread_id} is closing;"))
}
fn is_subagent_of(parents: &HashMap<String, String>, thread_id: &str, ancestor: &str) -> bool {
    let mut current = Some(thread_id.to_string());
    let mut guard = 0;
    while let Some(item) = current {
        if item == ancestor {
            return true;
        }
        guard += 1;
        if guard > 1000 {
            return false;
        }
        current = parents.get(&item).cloned();
    }
    false
}

async fn emit(out: &OutSender, value: Value) {
    let _ = out.send(value);
}
async fn emit_notification(out: &OutSender, method: &str, params: Value) {
    emit(out, json!({"event": "notification", "params": {"method": method, "params": params}})).await;
}
async fn emit_event(out: &OutSender, event: &str, params: Value) {
    emit(out, json!({"event": event, "params": params})).await;
}

async fn child_write(shared: &Shared, text: String) -> Result<(), Failure> {
    let sender = {
        let core = shared.lock().await;
        if !core.started {
            return Err(fail("stopped", "Codex App Server is not running.".to_string()));
        }
        core.child_stdin.clone()
    };
    match sender {
        Some(sender) => sender.send(text).await.map_err(|_| fail("stopped", "Codex App Server is not running.".to_string())),
        None => Err(fail("stopped", "Codex App Server is not running.".to_string())),
    }
}

async fn kill_tree(pid: Option<u32>) {
    let Some(pid) = pid else { return };
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGTERM);
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().await;
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
    }
}

async fn kill_tree_force(pid: Option<u32>) {
    let Some(pid) = pid else { return };
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
        libc::kill(pid as i32, libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().await;
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
    }
}

fn strip_timestamp(text: &str) -> String {
    timestamp_re().replace(text, "").into_owned()
}

async fn fail_core(shared: &Shared, out: &OutSender, generation: u64, message: String, detail: Option<String>) {
    let (aborts, pending, was_stopping) = {
        let mut core = shared.lock().await;
        if core.generation != generation || core.failed_generation == Some(generation) {
            return;
        }
        core.failed_generation = Some(generation);
        core.started = false;
        let was_stopping = core.stopping;
        let aborts: Vec<String> = core.tool_requests.keys().cloned().collect();
        core.tool_requests.clear();
        core.forget_turns();
        let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = core.pending.drain().map(|(_, sender)| sender).collect();
        (aborts, pending, was_stopping)
    };
    for id in aborts {
        emit_event(out, "toolAbort", json!({"id": id})).await;
    }
    for sender in pending {
        let _ = sender.send(Err(fail("closed", message.clone())));
    }
    if !was_stopping {
        emit_event(out, "exit", json!({"message": message, "detail": detail})).await;
    }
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

async fn start_child(shared: &Shared, out: OutSender, params: Value) -> Result<Value, Failure> {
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
    let messages = params.get("messages").cloned().unwrap_or_else(|| json!({}));
    let config = Config {
        default_timeout_ms: params.get("defaultTimeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000),
        executable: command.clone(),
        env: env.clone(),
        sandbox_unavailable: str_field(&messages, "sandboxUnavailable").unwrap_or_default(),
        turn_stalled: str_field(&messages, "turnStalled").unwrap_or_default(),
        unresponsive: str_field(&messages, "unresponsive").unwrap_or_default(),
        too_large: str_field(&messages, "tooLarge").unwrap_or_default(),
    };
    let generation = {
        let mut core = shared.lock().await;
        if core.started {
            return Ok(json!({"pid": core.child_pid}));
        }
        core.generation += 1;
        core.failed_generation = None;
        core.stopping = false;
        core.config = config;
        core.generation
    };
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
            emit_event(&out, "exit", json!({"message": message.clone(), "detail": null})).await;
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
        core.child_pid = pid;
        core.child_stdin = Some(stdin_tx);
    }
    if let Some(stdout) = stdout {
        let shared_stdout = shared.clone();
        let out_stdout = out.clone();
        tokio::spawn(run_stdout(shared_stdout, out_stdout, generation, stdout));
    }
    let diag = Arc::new(StdMutex::new(DiagState::default()));
    let stderr_ended = Arc::new(Notify::new());
    if let Some(stderr) = stderr {
        let diag_err = diag.clone();
        let ended_err = stderr_ended.clone();
        let out_err = out.clone();
        tokio::spawn(run_stderr(stderr, diag_err, ended_err, out_err));
    }
    let shared_wait = shared.clone();
    let out_wait = out.clone();
    let diag_wait = diag.clone();
    let ended_wait = stderr_ended.clone();
    tokio::spawn(async move {
        match child.wait().await {
            Ok(status) => {
                let _ = time::timeout(Duration::from_millis(STDERR_END_WAIT_MS), ended_wait.notified()).await;
                let (message, detail) = {
                    #[cfg(unix)]
                    {
                        use std::os::unix::process::ExitStatusExt;
                        if let Some(signal) = status.signal() {
                            (format!("Codex App Server exited with signal {}.", signal_name(signal)), None)
                        } else if status.code() == Some(0) {
                            ("Codex App Server exited with code 0.".to_string(), None)
                        } else {
                            let code_text = status.code().map(|c| c.to_string()).unwrap_or_else(|| "unknown".to_string());
                            let raw = {
                                let state = diag_wait.lock().unwrap();
                                state.last_crash.clone().or_else(|| state.last_record.clone())
                            };
                            (format!("Codex App Server exited with code {code_text}."), raw.map(|text| strip_timestamp(&text)))
                        }
                    }
                    #[cfg(not(unix))]
                    {
                        if status.success() {
                            ("Codex App Server exited with code 0.".to_string(), None)
                        } else {
                            let code_text = status.code().map(|c| c.to_string()).unwrap_or_else(|| "unknown".to_string());
                            let raw = {
                                let state = diag_wait.lock().unwrap();
                                state.last_crash.clone().or_else(|| state.last_record.clone())
                            };
                            (format!("Codex App Server exited with code {code_text}."), raw.map(|text| strip_timestamp(&text)))
                        }
                    }
                };
                fail_core(&shared_wait, &out_wait, generation, message, detail).await;
            }
            Err(error) => {
                fail_core(&shared_wait, &out_wait, generation, error.to_string(), None).await;
            }
        }
    });
    Ok(json!({"pid": pid}))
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
        let cleaned = redact_diagnostic(ansi_re().replace_all(&text, "").trim());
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
            if let Some(mut held) = self.undecided.take() {
                if self.decide(&mut held) {
                    continue;
                }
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

async fn emit_diag_record(diag: &Arc<StdMutex<DiagState>>, out: &OutSender, cleaned: String) {
    {
        let mut state = diag.lock().unwrap();
        state.last_record = Some(cleaned.clone());
        if crash_re().is_match(&cleaned) {
            state.last_crash = Some(cleaned.clone());
        }
    }
    emit_event(out, "diagnostic", json!({"message": cleaned})).await;
}

async fn run_stderr(mut stderr: tokio::process::ChildStderr, diag: Arc<StdMutex<DiagState>>, ended: Arc<Notify>, out: OutSender) {
    use tokio::io::AsyncReadExt;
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
                    emit_diag_record(&diag, &out, record).await;
                }
            }
        }
    }
    let mut records: Vec<String> = Vec::new();
    splitter.flush(&mut records);
    for record in records {
        emit_diag_record(&diag, &out, record).await;
    }
    ended.notify_waiters();
}

async fn run_stdout(shared: Shared, out: OutSender, generation: u64, stdout: tokio::process::ChildStdout) {
    let mut reader = BufReader::new(stdout);
    let mut buffer: Vec<u8> = Vec::new();
    loop {
        buffer.clear();
        let read = reader.read_until(b'\n', &mut buffer).await;
        match read {
            Ok(0) => return,
            Ok(_) => {}
            Err(_) => return,
        }
        if buffer.len() > LINE_LIMIT_BYTES {
            let message = {
                let core = shared.lock().await;
                if core.config.too_large.is_empty() { "Codex message too large.".to_string() } else { core.config.too_large.clone() }
            };
            fail_core(&shared, &out, generation, message, None).await;
            return;
        }
        let raw = String::from_utf8_lossy(&buffer);
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let parsed: Value = match serde_json::from_str(line) {
            Ok(value) => value,
            Err(error) => {
                fail_core(&shared, &out, generation, format!("Invalid JSONL from Codex App Server: {error}"), None).await;
                return;
            }
        };
        if !valid_rpc_message(&parsed) {
            fail_core(&shared, &out, generation, "Invalid JSON-RPC message from Codex App Server.".to_string(), None).await;
            return;
        }
        handle_message(&shared, &out, parsed).await;
    }
}

fn valid_rpc_message(value: &Value) -> bool {
    let Some(record) = as_record(value) else { return false };
    let has_method = record.contains_key("method");
    let has_id = record.contains_key("id");
    if has_method && !record.get("method").map(|m| m.is_string()).unwrap_or(false) {
        return false;
    }
    if has_id {
        let id = &record["id"];
        if !(id.is_string() || id.is_number()) {
            return false;
        }
    }
    has_method || has_id
}

async fn handle_message(shared: &Shared, out: &OutSender, message: Value) {
    let method = str_field(&message, "method");
    if let Some(method) = method {
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        if let Some(id) = message.get("id").cloned() {
            handle_server_request(shared, out, &method, id, params).await;
        } else {
            handle_notification(shared, out, &method, params).await;
        }
        return;
    }
    let Some(id) = message.get("id") else { return };
    let Some(key) = pending_key(id) else { return };
    let sender = {
        let mut core = shared.lock().await;
        core.pending.remove(&key)
    };
    let Some(sender) = sender else { return };
    if let Some(error) = message.get("error")
        && as_record(error).is_some() {
            let code = error.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
            let text = error.get("message").and_then(|m| m.as_str()).unwrap_or("Unknown error").to_string();
            let _ = sender.send(Err(Failure { kind: "appServer".to_string(), message: text, code: Some(code), data: error.get("data").cloned().map(Box::new) }));
            return;
        }
    let _ = sender.send(Ok(message.get("result").cloned().unwrap_or(Value::Null)));
}

async fn handle_server_request(shared: &Shared, out: &OutSender, method: &str, id: Value, params: Value) {
    let turn_key = turn_key_of(&params);
    let abandoned = {
        let core = shared.lock().await;
        turn_key.as_ref().map(|key| core.abandoned_turns.contains_key(key)).unwrap_or(false)
    };
    if abandoned {
        let _ = child_write(shared, format!("{}\n", json!({"id": id, "error": {"code": -32_000, "message": "OpenBot stopped this turn."}}))).await;
        return;
    }
    let shim_id = uuid_string();
    let signal = method == "item/tool/call" && thread_id_of(&params).is_some() && str_field(&params, "turnId").is_some();
    let mut aborted = false;
    {
        let mut core = shared.lock().await;
        core.server_request_ids.insert(shim_id.clone(), id);
        if let Some(key) = &turn_key
            && thread_id_of(&params).is_some() {
                core.host_requests.insert(shim_id.clone(), key.clone());
            }
        if signal
            && let Some(key) = &turn_key {
                if core.interrupted_turns.contains(key) {
                    aborted = true;
                } else {
                    core.tool_requests.insert(shim_id.clone(), key.clone());
                }
            }
    }
    let mut event_params = json!({"method": method, "id": shim_id, "params": params});
    if signal {
        event_params["signal"] = Value::Bool(true);
    }
    if aborted {
        event_params["aborted"] = Value::Bool(true);
    }
    emit_event(out, "request", event_params).await;
}

fn take_steer(core: &mut Core, method: &str, params: &Value, turn_key: &Option<TurnKey>) {
    if !matches!(method, "item/started" | "item/completed") {
        return;
    }
    let Some(key) = turn_key else { return };
    let Some(item) = params.get("item") else { return };
    if item.get("type").and_then(|t| t.as_str()) != Some("userMessage") {
        return;
    }
    let Some(item_id) = str_field(item, "id") else { return };
    let inputs = core.user_inputs.entry(key.clone()).or_default();
    if inputs.contains(&item_id) {
        return;
    }
    inputs.insert(item_id);
    let input_count = inputs.len();
    let text = input_text(item.get("content").unwrap_or(&Value::Null));
    if let Some(steers) = core.steers.get_mut(key) {
        let matched = steers.iter().position(|steer| steer.text == text);
        let taken = if let Some(index) = matched { index } else if input_count > 1 && !steers.is_empty() { 0 } else { usize::MAX };
        if taken != usize::MAX && taken < steers.len() {
            steers.remove(taken);
        }
    }
}

fn with_unread_steers(core: &mut Core, params: &Value, turn_key: &Option<TurnKey>) -> Value {
    let Some(key) = turn_key else { return params.clone() };
    let steers = core.steers.remove(key).unwrap_or_default();
    core.user_inputs.remove(key);
    if core.interrupted_turns.contains(key) {
        return params.clone();
    }
    let mut unread = Vec::new();
    for steer in steers {
        if steer.accepted {
            unread.push(Value::String(steer.delivery_id));
        } else {
            core.late_steers.insert(steer.rpc_id);
        }
    }
    if unread.is_empty() {
        return params.clone();
    }
    let Some(record) = as_record(params) else { return params.clone() };
    let Some(turn) = record.get("turn").and_then(|t| t.as_object()) else { return params.clone() };
    let mut new_turn = turn.clone();
    new_turn.insert("unreadSteers".to_string(), Value::Array(unread));
    let mut out = record.clone();
    out.insert("turn".to_string(), Value::Object(new_turn));
    Value::Object(out)
}

fn note_activity(core: &mut Core, thread_id: &str, retry: bool) {
    let now = Instant::now();
    let parents = core.subagent_parents.clone();
    for clock in core.turn_clocks.values_mut() {
        if !is_subagent_of(&parents, thread_id, &clock_thread(clock)) {
            continue;
        }
        if retry && clock.retrying {
            continue;
        }
        clock.retrying = retry;
        clock.last_activity = now;
    }
}

fn clock_thread(clock: &Clock) -> String {
    clock.thread_id.clone()
}

fn observe_clock(core: &mut Core, method: &str, params: &Value, turn_key: &Option<TurnKey>) {
    let Some(thread_id) = thread_id_of(params) else { return };
    if method == "turn/completed" {
        if let Some(key) = turn_key {
            core.turn_clocks.remove(key);
            core.host_requests.retain(|_, request_key| request_key != key);
        }
        return;
    }
    if method == "turn/started"
        && let Some(key) = turn_key {
            let turn_id = params.get("turn").and_then(|t| str_field(t, "id"));
            if turn_id.is_some() {
                core.turn_clocks.insert(key.clone(), Clock { thread_id: thread_id.clone(), last_activity: Instant::now(), open_items: HashSet::new(), retrying: false });
            }
        }
    let item = params.get("item");
    if let Some(key) = turn_key
        && let Some(clock) = core.turn_clocks.get_mut(key)
            && let Some(item) = item
                && let Some(item_id) = str_field(item, "id") {
                    let item_type = item.get("type").and_then(|t| t.as_str()).unwrap_or("");
                    if !matches!(item_type, "agentMessage" | "reasoning" | "userMessage" | "plan") {
                        if method == "item/started" {
                            clock.open_items.insert(item_id);
                        } else if method == "item/completed" {
                            clock.open_items.remove(&item_id);
                        }
                    }
                }
    if let Some(item) = item
        && item.get("type").and_then(|t| t.as_str()) == Some("userMessage") {
            return;
        }
    let retry = method == "error" && params.get("willRetry").and_then(|v| v.as_bool()).unwrap_or(false);
    note_activity(core, &thread_id, retry);
}

fn collect_stop_subagent(core: &Core, thread_id: &str, actions: &mut Vec<TurnKey>, visited: &mut HashSet<String>) {
    if !visited.insert(thread_id.to_string()) {
        return;
    }
    let prefix = thread_id.to_string();
    for key in &core.live_turns {
        if key.0 == prefix {
            actions.push(key.clone());
        }
    }
    let children: Vec<String> = core.subagent_parents.iter().filter(|(_, parent)| *parent == thread_id).map(|(child, _)| child.clone()).collect();
    for child in children {
        collect_stop_subagent(core, &child, actions, visited);
    }
}

fn observe_subagents(core: &mut Core, method: &str, params: &Value, actions: &mut Vec<TurnKey>) {
    let Some(thread_id) = thread_id_of(params) else { return };
    if method == "turn/started" {
        let Some(turn_id) = params.get("turn").and_then(|t| str_field(t, "id")) else { return };
        let parent = core.subagent_parents.get(&thread_id).cloned();
        if let Some(parent) = parent {
            if core.stopped_parents.contains(&parent) {
                actions.push((thread_id.clone(), turn_id));
            }
        } else if !core.interrupted_turns.contains(&(thread_id.clone(), turn_id)) {
            core.stopped_parents.remove(&thread_id);
        }
        return;
    }
    if !matches!(method, "item/started" | "item/completed") {
        return;
    }
    let Some(item) = params.get("item") else { return };
    let item_type = item.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let mut children: Vec<String> = Vec::new();
    if item_type == "collabAgentToolCall" {
        let tool = item.get("tool").and_then(|t| t.as_str()).unwrap_or("");
        if matches!(tool, "spawnAgent" | "resumeAgent" | "sendInput")
            && let Some(receivers) = item.get("receiverThreadIds").and_then(|v| v.as_array()) {
                children = receivers.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
            }
    } else if item_type == "subAgentActivity"
        && let Some(agent_thread) = str_field(item, "agentThreadId") {
            children.push(agent_thread);
        }
    for child in children {
        if core.subagent_parents.get(&child) == Some(&thread_id) || is_subagent_of(&core.subagent_parents, &thread_id, &child) {
            continue;
        }
        core.subagent_parents.insert(child.clone(), thread_id.clone());
        if core.stopped_parents.contains(&thread_id) {
            let mut visited = HashSet::new();
            collect_stop_subagent(core, &child, actions, &mut visited);
        }
    }
}

async fn handle_notification(shared: &Shared, out: &OutSender, method: &str, params: Value) {
    let mut emit_params = params.clone();
    let mut tool_aborts: Vec<String> = Vec::new();
    let mut interrupt_actions: Vec<TurnKey> = Vec::new();
    let mut warning: Option<(String, String)> = None;
    let mut swallowed = false;
    {
        let mut core = shared.lock().await;
        let turn_key = turn_key_of(&params);
        if let Some(key) = &turn_key
            && core.abandoned_turns.contains_key(key) {
                if method == "turn/completed" {
                    core.abandoned_turns.remove(key);
                }
                swallowed = true;
            }
        if !swallowed {
            if method == "turn/started"
                && let Some(key) = &turn_key {
                    core.live_turns.insert(key.clone());
                }
            take_steer(&mut core, method, &params, &turn_key);
            if method == "turn/completed" {
                emit_params = with_unread_steers(&mut core, &params, &turn_key);
            }
            observe_clock(&mut core, method, &params, &turn_key);
            if method == "turn/completed"
                && let Some(key) = &turn_key {
                    core.stop_watches.remove(key);
                    core.live_turns.remove(key);
                    core.unsandboxed_turns.remove(key);
                }
            observe_subagents(&mut core, method, &params, &mut interrupt_actions);
            if method == "turn/completed"
                && let (Some(thread_id), Some(turn_id)) = (thread_id_of(&params), params.get("turn").and_then(|t| str_field(t, "id"))) {
                    let key = (thread_id, turn_id);
                    let ids: Vec<String> = core.tool_requests.iter().filter(|(_, value)| **value == key).map(|(id, _)| id.clone()).collect();
                    for id in ids {
                        core.tool_requests.remove(&id);
                        tool_aborts.push(id);
                    }
                    core.interrupted_turns.remove(&key);
                }
            if method == "thread/closed"
                && let Some(thread_id) = thread_id_of(&params) {
                    core.mark_thread_closed(&thread_id);
                }
            if method == "turn/completed" {
                if let (Some(thread_id), Some(turn_id)) = (thread_id_of(&params), params.get("turn").and_then(|t| str_field(t, "id")))
                    && core.sandbox_warnings.get(&thread_id) == Some(&turn_id) {
                        core.sandbox_warnings.remove(&thread_id);
                    }
            } else if method == "item/completed" {
                let thread_id = thread_id_of(&params);
                let turn_id = str_field(&params, "turnId");
                let item = params.get("item");
                if let (Some(thread_id), Some(turn_id), Some(item)) = (thread_id, turn_id, item) {
                    let failed = item.get("type").and_then(|t| t.as_str()) == Some("commandExecution")
                        && item.get("status").and_then(|t| t.as_str()) == Some("failed");
                    let output = str_field(item, "aggregatedOutput").unwrap_or_default();
                    let key = (thread_id.clone(), turn_id.clone());
                    if failed
                        && !output.is_empty()
                        && (windows_sandbox_re().is_match(&output) || linux_sandbox_re().is_match(&output))
                        && core.sandbox_warnings.get(&thread_id) != Some(&turn_id)
                        && !core.unsandboxed_turns.contains(&key)
                    {
                        core.sandbox_warnings.insert(thread_id.clone(), turn_id.clone());
                        warning = Some((thread_id, turn_id));
                    }
                }
            }
        }
    }
    if swallowed {
        return;
    }
    for id in tool_aborts {
        emit_event(out, "toolAbort", json!({"id": id})).await;
    }
    for (thread_id, turn_id) in interrupt_actions {
        if thread_id.is_empty() {
            continue;
        }
        let sender = {
            let core = shared.lock().await;
            core.interrupt_tx.clone()
        };
        if let Some(sender) = sender {
            let _ = sender.send(InternalAction::Interrupt((thread_id, turn_id)));
        }
    }
    emit_notification(out, method, emit_params).await;
    if let Some((thread_id, turn_id)) = warning {
        let message = {
            let core = shared.lock().await;
            core.config.sandbox_unavailable.clone()
        };
        emit_notification(out, "warning", json!({"threadId": thread_id, "turnId": turn_id, "message": message})).await;
    }
}

async fn abandon_turn(shared: &Shared, out: &OutSender, thread_id: &str, turn_id: &str, status: &str) {
    let generation = {
        let core = shared.lock().await;
        if !core.live_turns.contains(&(thread_id.to_string(), turn_id.to_string())) {
            return;
        }
        core.generation
    };
    let request_ids: Vec<String> = {
        let mut core = shared.lock().await;
        core.stop_watches.remove(&(thread_id.to_string(), turn_id.to_string())).unwrap_or_default()
    };
    handle_notification(shared, out, "turn/completed", json!({"threadId": thread_id, "turn": {"id": turn_id, "status": status}})).await;
    {
        let mut core = shared.lock().await;
        if core.generation != generation {
            return;
        }
        core.abandoned_turns.insert((thread_id.to_string(), turn_id.to_string()), (thread_id.to_string(), epoch_ms()));
    }
    emit_event(out, "abandoned", json!({"threadId": thread_id, "turnId": turn_id})).await;
    for key in request_ids {
        let sender = {
            let mut core = shared.lock().await;
            core.pending.remove(&key)
        };
        if let Some(sender) = sender {
            let _ = sender.send(Ok(json!({})));
        }
    }
}

async fn spawn_probe(shared: Shared, out: OutSender, generation: u64, thread_id: String, turn_id: String, cwd: String) {
    let cached_failure: Option<String> = {
        let mut core = shared.lock().await;
        if core.probe_running {
            return;
        }
        match &core.probe_cache {
            Some(ProbeCache::Failure(line)) => Some(line.clone()),
            Some(ProbeCache::Ok) => return,
            None => {
                core.probe_running = true;
                None
            }
        }
    };
    let failure: Option<String> = if let Some(line) = cached_failure {
        Some(line)
    } else {
        let (executable, env) = {
            let core = shared.lock().await;
            (core.config.executable.clone(), core.config.env.clone())
        };
        let outcome = run_probe(&executable, &env, &cwd).await;
        let mut core = shared.lock().await;
        core.probe_running = false;
        match &outcome {
            ProbeOutcome::Unavailable => {
                core.probe_cache = None;
                None
            }
            ProbeOutcome::Ok => {
                core.probe_cache = Some(ProbeCache::Ok);
                None
            }
            ProbeOutcome::Failure(line) => {
                core.probe_cache = Some(ProbeCache::Failure(line.clone()));
                Some(line.clone())
            }
        }
    };
    if failure.is_none() {
        return;
    }
    let mut should_warn = false;
    {
        let mut core = shared.lock().await;
        let key = (thread_id.clone(), turn_id.clone());
        if core.generation == generation && core.live_turns.contains(&key) && core.sandbox_warnings.get(&thread_id) != Some(&turn_id) {
            core.sandbox_warnings.insert(thread_id.clone(), turn_id.clone());
            should_warn = true;
        }
    }
    if should_warn {
        let message = {
            let core = shared.lock().await;
            core.config.sandbox_unavailable.clone()
        };
        emit_notification(&out, "warning", json!({"threadId": thread_id, "turnId": turn_id, "message": message})).await;
    }
}

enum ProbeOutcome {
    Unavailable,
    Ok,
    Failure(String),
}

async fn run_probe(executable: &str, env: &HashMap<String, String>, cwd: &str) -> ProbeOutcome {
    let mut cmd = Command::new(executable);
    cmd.args(["sandbox", "--", "/bin/true"]).env_clear().envs(env.iter()).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped());
    if !cwd.is_empty() {
        cmd.current_dir(cwd);
    }
    let spawned = cmd.spawn();
    let mut child = match spawned {
        Ok(child) => child,
        Err(_) => return ProbeOutcome::Unavailable,
    };
    let mut stderr = child.stderr.take();
    let collect = tokio::spawn(async move {
        let mut text = String::new();
        if let Some(pipe) = stderr.take() {
            let mut pipe = BufReader::new(pipe);
            let mut buffer = Vec::new();
            loop {
                buffer.clear();
                match pipe.read_until(b'\n', &mut buffer).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if text.len() < PROBE_OUTPUT_LIMIT {
                            text.push_str(&String::from_utf8_lossy(&buffer));
                        }
                    }
                }
            }
        }
        text
    });
    match time::timeout(Duration::from_millis(PROBE_TIMEOUT_MS), child.wait()).await {
        Ok(Ok(_)) => {
            let text = collect.await.unwrap_or_default();
            for line in text.lines() {
                if linux_sandbox_re().is_match(line) {
                    return ProbeOutcome::Failure(line.trim().to_string());
                }
            }
            ProbeOutcome::Ok
        }
        _ => {
            collect.abort();
            let _ = child.kill().await;
            ProbeOutcome::Unavailable
        }
    }
}

fn track_steer(params: &Value, rpc_id: i64) -> Option<(TurnKey, Steer)> {
    let thread_id = thread_id_of(params)?;
    let turn_id = str_field(params, "expectedTurnId")?;
    let delivery_id = str_field(params, "clientUserMessageId")?;
    let text = input_text(params.get("input").unwrap_or(&Value::Null));
    Some(((thread_id, turn_id), Steer { delivery_id, text, accepted: false, rpc_id }))
}

async fn rpc_once(shared: &Shared, out: &OutSender, method: &str, params: Value, timeout_override: Option<u64>) -> Result<Value, Failure> {
    let (timeout_ms, generation, rpc_id) = {
        let mut core = shared.lock().await;
        if !core.started {
            return Err(fail("stopped", "Codex App Server is not running.".to_string()));
        }
        if matches!(method, "turn/start" | "turn/steer")
            && let Some(thread_id) = thread_id_of(&params)
                && core.abandoned_turns.values().any(|(abandoned_thread, _)| *abandoned_thread == thread_id) {
                    return Err(fail("busy", "Codex is in a turn that it started itself.".to_string()));
                }
        let timeout_ms = timeout_override.unwrap_or(core.config.default_timeout_ms);
        let generation = core.generation;
        let rpc_id = core.next_id;
        core.next_id += 1;
        (timeout_ms, generation, rpc_id)
    };
    let steer_key: Option<TurnKey> = if method == "turn/steer" {
        if let Some((key, steer)) = track_steer(&params, rpc_id) {
            let mut core = shared.lock().await;
            core.steers.entry(key.clone()).or_default().push(steer);
            Some(key)
        } else {
            None
        }
    } else {
        None
    };
    let delivery_id = if method == "turn/steer" { str_field(&params, "clientUserMessageId") } else { None };
    let counted = matches!(method, "thread/start" | "thread/resume" | "thread/fork" | "thread/compact/start" | "turn/start" | "turn/steer");
    let (tx, rx) = oneshot::channel::<Result<Value, Failure>>();
    {
        let mut core = shared.lock().await;
        if counted {
            core.thread_work += 1;
        }
        core.pending.insert(pending_key(&json!(rpc_id)).unwrap(), tx);
    }
    let wire = wire_params(method, &params);
    let write_result = child_write(shared, format!("{}\n", json!({"method": method, "id": rpc_id, "params": wire}))).await;
    if let Err(error) = write_result {
        {
            let mut core = shared.lock().await;
            core.pending.remove(&pending_key(&json!(rpc_id)).unwrap());
            if counted {
                core.thread_work -= 1;
            }
        }
        drop_steer(shared, &steer_key, rpc_id).await;
        return Err(error);
    }
    if method == "turn/interrupt"
        && let (Some(thread_id), Some(turn_id)) = (thread_id_of(&params), str_field(&params, "turnId")) {
            let key = (thread_id.clone(), turn_id.clone());
            let mut aborts: Vec<String> = Vec::new();
            let mut subagent_actions: Vec<TurnKey> = Vec::new();
            {
                let mut core = shared.lock().await;
                core.interrupted_turns.insert(key.clone());
                let ids: Vec<String> = core.tool_requests.iter().filter(|(_, value)| **value == key).map(|(id, _)| id.clone()).collect();
                for id in &ids {
                    core.tool_requests.remove(id);
                    aborts.push(id.clone());
                }
                core.stop_watches.entry(key.clone()).or_default().push(pending_key(&json!(rpc_id)).unwrap());
                core.stopped_parents.insert(thread_id.clone());
                let children: Vec<String> = core.subagent_parents.iter().filter(|(_, parent)| *parent == &thread_id).map(|(child, _)| child.clone()).collect();
                for child in children {
                    let mut visited = HashSet::new();
                    collect_stop_subagent(&core, &child, &mut subagent_actions, &mut visited);
                }
            }
            for id in aborts {
                emit_event(out, "toolAbort", json!({"id": id})).await;
            }
            for action in subagent_actions {
                let sender = {
                    let core = shared.lock().await;
                    core.interrupt_tx.clone()
                };
                if let Some(sender) = sender {
                    let _ = sender.send(InternalAction::Interrupt(action));
                }
            }
            let shared_watch = shared.clone();
            let out_watch = out.clone();
            tokio::spawn(async move {
                time::sleep(Duration::from_millis(STOP_GRACE_MS)).await;
                let live = {
                    let core = shared_watch.lock().await;
                    core.generation == generation && core.live_turns.contains(&(thread_id.clone(), turn_id.clone())) && core.stop_watches.contains_key(&(thread_id.clone(), turn_id.clone()))
                };
                if live {
                    abandon_turn(&shared_watch, &out_watch, &thread_id, &turn_id, "interrupted").await;
                }
            });
        }
    let outcome = time::timeout(Duration::from_millis(timeout_ms), rx).await;
    let decrement = |core: &mut Core| {
        if counted {
            core.thread_work -= 1;
        }
    };
    match outcome {
        Ok(Ok(Ok(result))) => {
            let mut unread_emit: Option<(String, String, String)> = None;
            let mut probe_trigger: Option<(String, String, String)> = None;
            {
                let mut core = shared.lock().await;
                decrement(&mut core);
                if let (Some(key), Some(delivery)) = (&steer_key, delivery_id) {
                    if core.late_steers.remove(&rpc_id) {
                        unread_emit = Some((key.0.clone(), key.1.clone(), delivery));
                    } else if let Some(steers) = core.steers.get_mut(key)
                        && let Some(steer) = steers.iter_mut().find(|steer| steer.rpc_id == rpc_id)
                    {
                        steer.accepted = true;
                    }
                }
                if method == "turn/start"
                    && let Some(thread_id) = thread_id_of(&params) {
                        core.open_turns.insert(thread_id.clone());
                        if let Some(turn_id) = result.get("turn").and_then(|turn| str_field(turn, "id")) {
                            let key = (thread_id.clone(), turn_id.clone());
                            core.live_turns.insert(key.clone());
                            let danger = params.get("sandboxPolicy").and_then(|policy| str_field(policy, "type")) == Some("dangerFullAccess".to_string());
                            if danger {
                                core.unsandboxed_turns.insert(key.clone());
                            }
                            let workspace_write = params.get("sandboxPolicy").and_then(|policy| str_field(policy, "type")) == Some("workspaceWrite".to_string());
                            if cfg!(target_os = "linux") && workspace_write
                                && let Some(cwd) = str_field(&params, "cwd") {
                                    probe_trigger = Some((thread_id, turn_id, cwd));
                                }
                        }
                    }
            }
            if let Some((thread_id, turn_id, delivery)) = unread_emit {
                emit_notification(out, "openbot/unread-steers", json!({"threadId": thread_id, "turnId": turn_id, "unreadSteers": [delivery]})).await;
            }
            if let Some((thread_id, turn_id, cwd)) = probe_trigger {
                let shared_probe = shared.clone();
                let out_probe = out.clone();
                tokio::spawn(spawn_probe(shared_probe, out_probe, generation, thread_id, turn_id, cwd));
            }
            Ok(result)
        }
        Ok(Ok(Err(failure))) => {
            {
                let mut core = shared.lock().await;
                decrement(&mut core);
            }
            drop_steer(shared, &steer_key, rpc_id).await;
            Err(failure)
        }
        Ok(Err(_)) => {
            {
                let mut core = shared.lock().await;
                decrement(&mut core);
            }
            drop_steer(shared, &steer_key, rpc_id).await;
            Err(fail("stopped", "Codex App Server stopped.".to_string()))
        }
        Err(_) => {
            {
                let mut core = shared.lock().await;
                decrement(&mut core);
                core.pending.remove(&pending_key(&json!(rpc_id)).unwrap());
            }
            drop_steer(shared, &steer_key, rpc_id).await;
            maybe_check_answering(shared, out, generation, timeout_ms).await;
            Err(fail("timeout", format!("Codex request timed out: {method}")))
        }
    }
}

async fn drop_steer(shared: &Shared, key: &Option<TurnKey>, rpc_id: i64) {
    let Some(key) = key else { return };
    let mut core = shared.lock().await;
    core.late_steers.remove(&rpc_id);
    if let Some(steers) = core.steers.get_mut(key) {
        steers.retain(|steer| steer.rpc_id != rpc_id);
        if steers.is_empty() {
            core.steers.remove(key);
        }
    }
}

async fn maybe_check_answering(shared: &Shared, _out: &OutSender, generation: u64, timeout_ms: u64) {
    let (default_ms, sender) = {
        let mut core = shared.lock().await;
        if core.probing || !core.started || core.generation != generation || timeout_ms < core.config.default_timeout_ms {
            return;
        }
        core.probing = true;
        (core.config.default_timeout_ms, core.interrupt_tx.clone())
    };
    if let Some(sender) = sender {
        let _ = sender.send(InternalAction::Check { generation, default_ms });
    } else {
        let mut core = shared.lock().await;
        core.probing = false;
    }
}

async fn do_check_answering(shared: &Shared, out: &OutSender, generation: u64, default_ms: u64) {
    let result = rpc_once(shared, out, "config/read", json!({"includeLayers": false}), Some(default_ms)).await;
    {
        let mut core = shared.lock().await;
        core.probing = false;
    }
    if let Err(failure) = result {
        if failure.kind != "timeout" {
            return;
        }
        let still = {
            let core = shared.lock().await;
            core.generation == generation && core.started
        };
        if still {
            let message = {
                let core = shared.lock().await;
                core.config.unresponsive.clone()
            };
            fail_core(shared, out, generation, message, None).await;
        }
    }
}

async fn rpc_main(shared: &Shared, out: &OutSender, method: &str, params: Value, timeout_override: Option<u64>) -> Result<Value, Failure> {
    if method != "thread/resume" {
        return rpc_once(shared, out, method, params, timeout_override).await;
    }
    let Some(thread_id) = thread_id_of(&params) else {
        return rpc_once(shared, out, method, params, timeout_override).await;
    };
    let first = rpc_once(shared, out, method, params.clone(), timeout_override).await;
    match first {
        Ok(value) => {
            let mut core = shared.lock().await;
            core.mark_thread_closed(&thread_id);
            Ok(value)
        }
        Err(error) => {
            if !is_thread_closing(&error, &thread_id) {
                return Err(error);
            }
            let sender = {
                let mut core = shared.lock().await;
                if core.thread_closings.contains_key(&thread_id) {
                    Some(core.closing_sender(&thread_id))
                } else {
                    None
                }
            };
            if let Some(sender) = sender {
                let mut receiver = sender.subscribe();
                let _ = time::timeout(Duration::from_millis(THREAD_CLOSE_WAIT_MS), async {
                    loop {
                        if *receiver.borrow() {
                            break;
                        }
                        if receiver.changed().await.is_err() {
                            break;
                        }
                    }
                }).await;
            }
            match rpc_once(shared, out, method, params, timeout_override).await {
                Ok(value) => {
                    let mut core = shared.lock().await;
                    core.mark_thread_closed(&thread_id);
                    Ok(value)
                }
                Err(second) => Err(second),
            }
        }
    }
}

async fn release_thread(shared: &Shared, out: &OutSender, thread_id: &str) -> Result<Value, Failure> {
    let (preexisting, sender) = {
        let mut core = shared.lock().await;
        if !core.started {
            return Ok(json!({}));
        }
        let preexisting = core.thread_closings.contains_key(thread_id);
        let sender = core.closing_sender(thread_id);
        (preexisting, sender)
    };
    let _ = sender;
    let result = rpc_once(shared, out, "thread/unsubscribe", json!({"threadId": thread_id}), None).await;
    match result {
        Ok(value) => {
            let status = str_field(&value, "status").unwrap_or_default();
            if status == "notLoaded" || (status == "notSubscribed" && !preexisting) {
                let mut core = shared.lock().await;
                core.mark_thread_closed(thread_id);
            }
            Ok(value)
        }
        Err(error) => {
            if !preexisting {
                let mut core = shared.lock().await;
                core.mark_thread_closed(thread_id);
            }
            Err(error)
        }
    }
}

async fn stop_child(shared: &Shared, out: &OutSender) {
    let (pid, generation, aborts, pending) = {
        let mut core = shared.lock().await;
        if !core.started && core.child_pid.is_none() {
            return;
        }
        core.stopping = true;
        core.started = false;
        let generation = core.generation;
        let pid = core.child_pid.take();
        let aborts: Vec<String> = core.tool_requests.keys().cloned().collect();
        core.tool_requests.clear();
        core.child_stdin = None;
        core.forget_turns();
        let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = core.pending.drain().map(|(_, sender)| sender).collect();
        (pid, generation, aborts, pending)
    };
    for id in aborts {
        emit_event(out, "toolAbort", json!({"id": id})).await;
    }
    for sender in pending {
        let _ = sender.send(Err(fail("stopped", "Codex App Server stopped.".to_string())));
    }
    kill_tree(pid).await;
    let deadline = Instant::now() + Duration::from_millis(STOP_GRACE_MS);
    loop {
        {
            let core = shared.lock().await;
            if core.failed_generation == Some(generation) {
                break;
            }
        }
        if Instant::now() >= deadline {
            kill_tree_force(pid).await;
            break;
        }
        time::sleep(Duration::from_millis(10)).await;
    }
}

async fn stall_loop(shared: Shared, out: OutSender) {
    loop {
        time::sleep(Duration::from_millis(STALL_CHECK_MS)).await;
        let candidates: Vec<(String, String)> = {
            let mut core = shared.lock().await;
            if core.turn_clocks.is_empty() {
                core.stall_last = Instant::now();
                Vec::new()
            } else {
                let now = Instant::now();
                let asleep_ms = now.duration_since(core.stall_last).as_millis().saturating_sub(STALL_CHECK_MS as u128) as u64;
                core.stall_last = now;
                let keys: Vec<TurnKey> = core.turn_clocks.keys().cloned().collect();
                let mut found = Vec::new();
                for key in keys {
                    let Some(clock) = core.turn_clocks.get_mut(&key) else { continue };
                    if asleep_ms > STALL_CHECK_MS {
                        let adjusted = clock.last_activity + Duration::from_millis(asleep_ms);
                        clock.last_activity = if adjusted > now { now } else { adjusted };
                    }
                    let silent = now.duration_since(clock.last_activity).as_millis() as u64;
                    let limit = if !clock.open_items.is_empty() { TOOL_STALL_MS } else if clock.retrying { RETRY_STALL_MS } else { TURN_STALL_MS };
                    if silent < limit {
                        continue;
                    }
                    if core.subagent_parents.contains_key(&key.0) || core.interrupted_turns.contains(&key) {
                        continue;
                    }
                    let host_is_sub = core.host_requests.values().any(|request_key| {
                        let source = &request_key.0;
                        is_subagent_of(&core.subagent_parents, source, &key.0)
                    });
                    if host_is_sub {
                        continue;
                    }
                    found.push(key);
                }
                found
            }
        };
        for (thread_id, turn_id) in candidates {
            let sender = {
                let core = shared.lock().await;
                core.interrupt_tx.clone()
            };
            if let Some(sender) = sender {
                let _ = sender.send(InternalAction::Interrupt((thread_id.clone(), turn_id.clone())));
            }
            let message = {
                let core = shared.lock().await;
                core.config.turn_stalled.clone()
            };
            handle_notification(&shared, &out, "error", json!({"threadId": thread_id, "turnId": turn_id, "message": message, "causeCode": "stalled"})).await;
            abandon_turn(&shared, &out, &thread_id, &turn_id, "failed").await;
        }
    }
}

fn state_snapshot(core: &Core) -> Value {
    json!({
        "running": core.started,
        "liveTurns": core.live_turns.iter().map(|(thread, turn)| json!({"threadId": thread, "turnId": turn})).collect::<Vec<_>>(),
        "openTurns": core.open_turns.iter().collect::<Vec<_>>(),
        "threadWork": core.thread_work,
        "abandoned": core.abandoned_turns.values().map(|(thread, at)| json!({"threadId": thread, "at": *at})).collect::<Vec<_>>(),
    })
}

async fn send_reply(out: &OutSender, request_id: Option<u64>, value: Result<Value, Failure>) {
    let Some(id) = request_id else { return };
    match value {
        Ok(result) => emit(out, json!({"id": id, "result": result})).await,
        Err(error) => emit(out, json!({"id": id, "error": error})).await,
    }
}

async fn dispatch(shared: Shared, out: OutSender, message: Value) {
    let request_id = message.get("id").and_then(|v| v.as_u64());
    let method = str_field(&message, "method").unwrap_or_default();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    match method.as_str() {
        "start" => send_reply(&out, request_id, start_child(&shared, out.clone(), params).await).await,
        "request" => {
            let rpc_method = str_field(&params, "rpcMethod").unwrap_or_default();
            let rpc_params = params.get("params").cloned().unwrap_or(Value::Null);
            let timeout_ms = params.get("timeoutMs").and_then(|v| v.as_u64());
            send_reply(&out, request_id, rpc_main(&shared, &out, &rpc_method, rpc_params, timeout_ms).await).await;
        }
        "notify" => {
            let rpc_method = str_field(&params, "rpcMethod").unwrap_or_default();
            let rpc_params = params.get("params").cloned().unwrap_or_else(|| json!({}));
            let _ = child_write(&shared, format!("{}\n", json!({"method": rpc_method, "params": rpc_params}))).await;
        }
        "respond" | "respondError" => {
            let shim_id = match params.get("id") {
                Some(Value::String(text)) => text.clone(),
                Some(Value::Number(number)) => number.to_string(),
                _ => String::new(),
            };
            let codex_id = {
                let mut core = shared.lock().await;
                core.server_request_ids.remove(&shim_id)
            };
            if let Some(codex_id) = codex_id {
                {
                    let mut core = shared.lock().await;
                    core.tool_requests.remove(&shim_id);
                    if let Some(host) = core.host_requests.remove(&shim_id) {
                        let thread_id = host.0.clone();
                        let parents = core.subagent_parents.clone();
                        let keys: Vec<TurnKey> = core.turn_clocks.keys().cloned().collect();
                        let now = Instant::now();
                        for key in keys {
                            if is_subagent_of(&parents, &thread_id, &key.0)
                                && let Some(clock) = core.turn_clocks.get_mut(&key) {
                                    clock.last_activity = now;
                                }
                        }
                    }
                }
                let payload = if method == "respond" {
                    json!({"id": codex_id, "result": params.get("result").cloned().unwrap_or(Value::Null)})
                } else {
                    json!({"id": codex_id, "error": params.get("error").cloned().unwrap_or(Value::Null)})
                };
                let _ = child_write(&shared, format!("{payload}\n")).await;
            }
        }
        "stop" => {
            stop_child(&shared, &out).await;
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "state" => {
            let core = shared.lock().await;
            send_reply(&out, request_id, Ok(state_snapshot(&core))).await;
        }
        "releaseThread" => {
            let thread_id = str_field(&params, "threadId").unwrap_or_default();
            send_reply(&out, request_id, release_thread(&shared, &out, &thread_id).await).await;
        }
        _ => {
            send_reply(&out, request_id, Err(fail("unknown", format!("Unknown daemon method: {method}")))).await;
        }
    }
}

#[tokio::main(flavor = "multi_thread")]
async fn main() {
    let shared: Shared = Arc::new(Mutex::new(Core::new()));
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Value>();
    tokio::spawn(async move {
        let mut writer = tokio::io::stdout();
        while let Some(value) = out_rx.recv().await {
            let line = format!("{}\n", value);
            if writer.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            let _ = writer.flush().await;
        }
    });
    let stall_shared = shared.clone();
    let stall_out = out_tx.clone();
    tokio::spawn(stall_loop(stall_shared, stall_out));
    let (interrupt_tx, mut interrupt_rx) = mpsc::unbounded_channel::<InternalAction>();
    {
        let mut core = shared.lock().await;
        core.interrupt_tx = Some(interrupt_tx);
    }
    let interrupt_shared = shared.clone();
    let interrupt_out = out_tx.clone();
    tokio::spawn(async move {
        while let Some(action) = interrupt_rx.recv().await {
            let worker_shared = interrupt_shared.clone();
            let worker_out = interrupt_out.clone();
            match action {
                InternalAction::Interrupt((thread_id, turn_id)) => {
                    tokio::spawn(async move {
                        let _ = rpc_once(&worker_shared, &worker_out, "turn/interrupt", json!({"threadId": thread_id, "turnId": turn_id}), None).await;
                    });
                }
                InternalAction::Check { generation, default_ms } => {
                    tokio::spawn(async move {
                        do_check_answering(&worker_shared, &worker_out, generation, default_ms).await;
                    });
                }
            }
        }
    });
    let signal_shared = shared.clone();
    let signal_out = out_tx.clone();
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
        stop_child(&signal_shared, &signal_out).await;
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
        let out_dispatch = out_tx.clone();
        tokio::spawn(dispatch(shared_dispatch, out_dispatch, value));
    }
    stop_child(&shared, &out_tx).await;
}
