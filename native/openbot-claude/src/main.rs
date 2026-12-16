use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, watch, Mutex, Notify};
use tokio::time;

type Shared = Arc<Mutex<Core>>;
type OutSender = mpsc::UnboundedSender<Value>;

#[derive(Clone, Serialize)]
struct Failure {
    kind: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data_kind: Option<String>,
}

fn fail(kind: &str, message: String) -> Failure {
    Failure { kind: kind.to_string(), message, code: None, data_kind: None }
}

fn fail_data(kind: &str, message: String, data_kind: &str) -> Failure {
    Failure { kind: kind.to_string(), message, code: None, data_kind: Some(data_kind.to_string()) }
}

struct Core {
    started: bool,
    stopping: bool,
    failed: bool,
    child_pid: Option<u32>,
    stdin_tx: Option<mpsc::Sender<Vec<u8>>>,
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
            exited,
        }
    }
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

const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0] as u32;
        let second = *chunk.get(1).unwrap_or(&0) as u32;
        let third = *chunk.get(2).unwrap_or(&0) as u32;
        let triple = (first << 16) | (second << 8) | third;
        out.push(B64[(triple >> 18) as usize & 63] as char);
        out.push(B64[(triple >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(triple >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[triple as usize & 63] as char } else { '=' });
    }
    out
}

fn base64_decode(text: &str) -> Vec<u8> {
    let mut table = [255u8; 256];
    for (index, byte) in B64.iter().enumerate() {
        table[*byte as usize] = index as u8;
    }
    let cleaned: Vec<u8> = text.bytes().filter(|byte| table[*byte as usize] != 255).collect();
    let mut out = Vec::with_capacity(cleaned.len() * 3 / 4);
    for chunk in cleaned.chunks(4) {
        if chunk.len() < 2 {
            break;
        }
        let value = |index: usize| table[chunk[index] as usize] as u32;
        let triple = (value(0) << 18) | (value(1) << 12) | (chunk.get(2).map_or(0, |_| value(2)) << 6) | chunk.get(3).map_or(0, |_| value(3));
        out.push((triple >> 16) as u8);
        if chunk.len() > 2 {
            out.push((triple >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(triple as u8);
        }
    }
    out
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
        3 => "SIGQUIT".to_string(),
        6 => "SIGABRT".to_string(),
        9 => "SIGKILL".to_string(),
        15 => "SIGTERM".to_string(),
        other => other.to_string(),
    }
}

fn signal_number(name: &str) -> i32 {
    match name {
        "SIGHUP" => 1,
        "SIGINT" => 2,
        "SIGQUIT" => 3,
        "SIGABRT" => 6,
        "SIGUSR1" => 10,
        "SIGUSR2" => 12,
        "SIGTERM" => 15,
        "SIGKILL" => 9,
        _ => 15,
    }
}

async fn run_reader(
    mut reader: impl tokio::io::AsyncRead + Unpin,
    ended: Arc<Notify>,
    out: OutSender,
    event: &'static str,
) {
    let mut buffer = [0u8; 8192];
    loop {
        match reader.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(count) => {
                emit_event(&out, event, json!({"data": base64_encode(&buffer[..count])})).await;
            }
        }
    }
    ended.notify_one();
}

async fn start_child(shared: &Shared, out: OutSender, params: Value) -> Result<Value, Failure> {
    {
        let core = shared.lock().await;
        if core.started {
            return Err(fail("alreadyRunning", "Claude process is already running.".to_string()));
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
        Err(error) => return Err(fail("spawn", error.to_string())),
    };
    let pid = child.id();
    let (stdin_tx, mut stdin_rx) = mpsc::channel::<Vec<u8>>(64);
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            while let Some(bytes) = stdin_rx.recv().await {
                if stdin.write_all(&bytes).await.is_err() {
                    break;
                }
            }
        });
    }
    let stdout_ended = Arc::new(Notify::new());
    if let Some(stdout) = child.stdout.take() {
        let ended = stdout_ended.clone();
        let out_stdout = out.clone();
        tokio::spawn(run_reader(BufReader::new(stdout), ended, out_stdout, "stdout"));
    }
    let stderr_ended = Arc::new(Notify::new());
    if let Some(stderr) = child.stderr.take() {
        let ended = stderr_ended.clone();
        let out_stderr = out.clone();
        tokio::spawn(run_reader(BufReader::new(stderr), ended, out_stderr, "stderr"));
    }
    {
        let mut core = shared.lock().await;
        core.started = true;
        core.stopping = false;
        core.failed = false;
        core.child_pid = pid;
        core.stdin_tx = Some(stdin_tx);
        let _ = core.exited.send(false);
    }
    let shared_wait = shared.clone();
    let out_wait = out.clone();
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
        let message = match &status {
            Ok(_) => format!("Claude process closed ({detail})."),
            Err(error) => error.to_string(),
        };
        let already_failed = {
            let core = shared_wait.lock().await;
            core.failed
        };
        if already_failed {
            return;
        }
        let stopping = {
            let mut core = shared_wait.lock().await;
            if core.failed {
                return;
            }
            core.failed = true;
            core.started = false;
            let _ = core.exited.send(true);
            core.stopping
        };
        emit_event(&out_wait, "exit", json!({"message": message, "code": code, "signal": signal, "stopping": stopping})).await;
    });
    Ok(json!({"pid": pid}))
}

async fn child_write(shared: &Shared, bytes: Vec<u8>) -> Result<(), Failure> {
    let sender = {
        let core = shared.lock().await;
        if !core.started {
            return Err(fail("notRunning", "Claude process is not running.".to_string()));
        }
        core.stdin_tx.clone()
    };
    match sender {
        Some(sender) => sender.send(bytes).await.map_err(|_| fail("notRunning", "Claude process is not running.".to_string())),
        None => Err(fail("notRunning", "Claude process is not running.".to_string())),
    }
}

async fn stdin_end(shared: &Shared) {
    let mut core = shared.lock().await;
    core.stdin_tx = None;
}

async fn kill_child(shared: &Shared, signal: &str) -> bool {
    let pid = {
        let core = shared.lock().await;
        if !core.started || core.failed {
            return false;
        }
        core.child_pid
    };
    let Some(pid) = pid else { return false };
    #[cfg(windows)]
    {
        windows_kill_tree(pid).await;
    }
    #[cfg(unix)]
    {
        signal_group(pid, signal_number(signal));
    }
    true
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

fn claude_text(content: &Value) -> String {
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

struct STurn {
    id: String,
    message_index: usize,
    items: Vec<Value>,
    deferred_text: Vec<Value>,
    stopped: bool,
    finishing: bool,
    waiting_on_user: i64,
    unprompted: bool,
}

struct SProc {
    key: String,
    secrets: Mutex<Vec<String>>,
    stdin_tx: Mutex<Option<mpsc::Sender<Vec<u8>>>>,
    pending: Mutex<HashMap<String, tokio::sync::oneshot::Sender<Result<Value, Failure>>>>,
    callbacks: Mutex<HashMap<String, String>>,
    pid: Mutex<Option<u32>>,
    exited: watch::Sender<bool>,
    stopping: Mutex<bool>,
    turn: Mutex<Option<STurn>>,
    session_id: Mutex<Option<String>>,
    initialization: Mutex<Option<Value>>,
    applied_model: Mutex<Option<String>>,
    applied_effort: Mutex<Option<String>>,
    applied_fast_mode: Mutex<Option<bool>>,
    usage_cost: Mutex<f64>,
    usage_counter: Mutex<String>,
}

impl SProc {
    fn new(key: String) -> Self {
        let (exited, _) = watch::channel(false);
        SProc {
            key,
            secrets: Mutex::new(Vec::new()),
            stdin_tx: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            callbacks: Mutex::new(HashMap::new()),
            pid: Mutex::new(None),
            exited,
            stopping: Mutex::new(false),
            turn: Mutex::new(None),
            session_id: Mutex::new(None),
            initialization: Mutex::new(None),
            applied_model: Mutex::new(None),
            applied_effort: Mutex::new(None),
            applied_fast_mode: Mutex::new(None),
            usage_cost: Mutex::new(0.0),
            usage_counter: Mutex::new(uuid_string()),
        }
    }
}

struct StateCore {
    procs: HashMap<String, Arc<SProc>>,
}

type StateShared = Arc<Mutex<StateCore>>;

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
        let mut x = epoch_ms() as u64 ^ (std::process::id() as u64) << 32;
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

async fn emit_notification(out: &OutSender, method: &str, params: Value) {
    emit_event(out, "notification", json!({"method": method, "params": params})).await;
}

async fn proc_write(proc: &SProc, text: String) -> Result<(), Failure> {
    let sender = proc.stdin_tx.lock().await.clone();
    match sender {
        Some(sender) => sender.send(text.into_bytes()).await.map_err(|_| fail("notRunning", "Claude process is not running.".to_string())),
        None => Err(fail("notRunning", "Claude process is not running.".to_string())),
    }
}

async fn control_rpc(proc: &SProc, request: Value, timeout_ms: Option<u64>) -> Result<Value, Failure> {
    let subtype = request.get("subtype").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let id = uuid_string();
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Value, Failure>>();
    {
        let stdin = proc.stdin_tx.lock().await;
        if stdin.is_none() {
            return Err(fail("notRunning", "Claude process is not running.".to_string()));
        }
        proc.pending.lock().await.insert(id.clone(), tx);
    }
    let mut full_request = request.as_object().cloned().unwrap_or_default();
    let line = json!({"type": "control_request", "request_id": id, "request": Value::Object(full_request.clone())});
    let _ = &mut full_request;
    if let Err(error) = proc_write(proc, format!("{line}\n")).await {
        proc.pending.lock().await.remove(&id);
        return Err(error);
    }
    match timeout_ms {
        Some(ms) => match time::timeout(Duration::from_millis(ms), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(fail("closed", "Claude process closed (unknown).".to_string())),
            Err(_) => {
                proc.pending.lock().await.remove(&id);
                Err(fail_data("timeout", subtype.clone(), &subtype))
            }
        },
        None => match rx.await {
            Ok(result) => result,
            Err(_) => Err(fail("closed", "Claude process closed (unknown).".to_string())),
        },
    }
}

async fn stop_sproc(proc: &SProc) {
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
        })
        .await;
        if !*exited.borrow() {
            signal_group(pid, libc::SIGKILL);
        }
    }
}

async fn spawn_state_proc(state: StateShared, out: OutSender, proc: Arc<SProc>, spec: &Value) -> Result<(), Failure> {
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
    let (stdin_tx, mut stdin_rx) = mpsc::channel::<Vec<u8>>(64);
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            while let Some(bytes) = stdin_rx.recv().await {
                if stdin.write_all(&bytes).await.is_err() {
                    break;
                }
            }
        });
    }
    let stdout_ended = Arc::new(Notify::new());
    if let Some(stdout) = child.stdout.take() {
        let ended = stdout_ended.clone();
        let proc_stdout = proc.clone();
        let out_stdout = out.clone();
        let state_stdout = state.clone();
        tokio::spawn(run_state_reader(state_stdout, out_stdout, proc_stdout, ended, stdout));
    }
    let stderr_ended = Arc::new(Notify::new());
    if let Some(stderr) = child.stderr.take() {
        let ended = stderr_ended.clone();
        let out_stderr = out.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stderr);
            let mut buffer = [0u8; 8192];
            loop {
                match reader.read(&mut buffer).await {
                    Ok(0) | Err(_) => break,
                    Ok(count) => {
                        let text = String::from_utf8_lossy(&buffer[..count]).into_owned();
                        emit_event(&out_stderr, "diagnostic", json!({"message": text})).await;
                    }
                }
            }
            ended.notify_one();
        });
    }
    {
        *proc.stdin_tx.lock().await = Some(stdin_tx);
        *proc.pid.lock().await = pid;
    }
    let proc_wait = proc.clone();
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
        let message = match &status {
            Ok(_) => format!("Claude process closed ({detail})."),
            Err(error) => error.to_string(),
        };
        let _ = proc_wait.exited.send(true);
        handle_proc_exit(&state, &out, &proc_wait, message, code, signal).await;
    });
    Ok(())
}

fn item_upsert(items: &mut Vec<Value>, item: Value) {
    let id = item.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if let Some(existing) = items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(id.as_str())) {
        *existing = item;
    } else {
        items.push(item);
    }
}

async fn finish_state_turn(out: &OutSender, proc: &SProc, status: &str, error_message: Option<String>) {
    let taken: Option<STurn> = {
        let mut guard = proc.turn.lock().await;
        match guard.as_mut() {
            Some(turn) if !turn.finishing => {
                turn.finishing = true;
                guard.take()
            }
            _ => None,
        }
    };
    let Some(turn) = taken else { return };
    for item in &turn.items {
        if item.get("type").and_then(|v| v.as_str()) == Some("toolCall")
            && item.get("status").and_then(|v| v.as_str()) == Some("in_progress")
        {
            let mut settled = item.clone();
            settled.as_object_mut().unwrap().insert(
                "status".to_string(),
                Value::String(if status == "failed" { "failed" } else { "completed" }.to_string()),
            );
            emit_notification(out, "item/completed", json!({"threadId": proc.key, "turnId": turn.id, "item": settled})).await;
        }
    }
    for item in &turn.deferred_text {
        emit_notification(out, "item/completed", json!({"threadId": proc.key, "turnId": turn.id, "item": item})).await;
    }
    if status == "failed" {
        let message = error_message.clone().unwrap_or_else(|| "Claude turn failed.".to_string());
        let secrets = proc.secrets.lock().await.clone();
        emit_notification(
            out,
            "error",
            json!({"threadId": proc.key, "turnId": turn.id, "message": mask_values(&message, &secrets), "causeCode": "provider_internal_error"}),
        )
        .await;
    }
    emit_notification(out, "turn/completed", json!({"threadId": proc.key, "turn": {"id": turn.id, "status": status}})).await;
}

async fn handle_assistant(out: &OutSender, proc: &SProc, record: &Value) {
    let message = record.get("message").cloned().unwrap_or(Value::Null);
    let content = message.get("content").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let secrets = proc.secrets.lock().await.clone();
    let stop_reason = message.get("stop_reason").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let message_id = message.get("id").and_then(|v| v.as_str()).map(|s| s.to_string());
    let mut notifications: Vec<(String, Value)> = Vec::new();
    {
        let mut guard = proc.turn.lock().await;
        let Some(turn) = guard.as_mut() else { return };
        if turn.finishing {
            return;
        }
        turn.message_index += 1;
        let base = message_id.clone().unwrap_or_else(|| format!("{}:message:{}", turn.id, turn.message_index - 1));
        for (index, block) in content.iter().enumerate() {
            let kind = block.get("type").and_then(|v| v.as_str()).unwrap_or_default();
            if kind == "text" {
                if let Some(text) = block.get("text").and_then(|v| v.as_str()) {
                    let item = json!({
                        "id": format!("{base}:text:{index}"),
                        "type": "agentMessage",
                        "text": mask_values(text, &secrets),
                        "phase": if stop_reason == "tool_use" { "commentary" } else { "final_answer" },
                    });
                    item_upsert(&mut turn.items, item.clone());
                    turn.deferred_text.push(item);
                }
            } else if kind == "thinking" {
                if let Some(thinking) = block.get("thinking").and_then(|v| v.as_str()) {
                    let masked = mask_values(thinking, &secrets);
                    let item = json!({
                        "id": format!("{base}:thinking:{index}"),
                        "type": "reasoning",
                        "text": masked.clone(),
                        "summary": [masked],
                    });
                    item_upsert(&mut turn.items, item.clone());
                    notifications.push(("item/completed".to_string(), json!({"threadId": proc.key, "turnId": turn.id, "item": item})));
                }
            } else if kind == "tool_use" {
                let tool_id = block.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let tool = block.get("name").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                let input = block.get("input").cloned().unwrap_or(Value::Null);
                let mut item = json!({
                    "id": tool_id,
                    "type": "toolCall",
                    "name": mask_values(&tool, &secrets),
                    "status": "in_progress",
                });
                if (tool == "Bash" || tool == "PowerShell")
                    && let Some(command) = input.get("command").and_then(|v| v.as_str())
                    && !command.is_empty()
                {
                    item.as_object_mut().unwrap().insert(
                        "command".to_string(),
                        Value::String(command.chars().take(100_000).collect()),
                    );
                }
                item_upsert(&mut turn.items, item.clone());
                notifications.push(("item/started".to_string(), json!({"threadId": proc.key, "turnId": turn.id, "item": item})));
            }
        }
    }
    for (method, params) in notifications {
        emit_notification(out, &method, params).await;
    }
}

async fn handle_stream_event(out: &OutSender, proc: &SProc, record: &Value) {
    let event = record.get("event").cloned().unwrap_or(Value::Null);
    if event.get("type").and_then(|v| v.as_str()) != Some("content_block_delta") {
        return;
    }
    let delta = event.get("delta").cloned().unwrap_or(Value::Null);
    let delta_type = delta.get("type").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let is_text = delta_type == "text_delta";
    if !is_text && delta_type != "thinking_delta" {
        return;
    }
    let text = delta.get("text").and_then(|v| v.as_str()).or_else(|| delta.get("thinking").and_then(|v| v.as_str())).unwrap_or_default().to_string();
    let index = event.get("index").and_then(|v| v.as_i64()).unwrap_or(0);
    let secrets = proc.secrets.lock().await.clone();
    let masked = mask_values(&text, &secrets);
    let (item_id, turn_id, started) = {
        let mut guard = proc.turn.lock().await;
        let Some(turn) = guard.as_mut() else { return };
        if turn.finishing {
            return;
        }
        let id = format!("{}:message:{}:{}:{}", turn.id, turn.message_index, if is_text { "text" } else { "thinking" }, index);
        let existing = turn.items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(id.as_str()));
        let is_new = existing.is_none();
        let item = if is_text {
            json!({"id": id, "type": "agentMessage", "phase": "commentary", "text": ""})
        } else {
            json!({"id": id, "type": "reasoning", "text": ""})
        };
        if is_new {
            turn.items.push(item);
        }
        (id, turn.id.clone(), is_new)
    };
    if started {
        let item = if is_text {
            json!({"id": item_id, "type": "agentMessage", "phase": "commentary", "text": ""})
        } else {
            json!({"id": item_id, "type": "reasoning", "text": ""})
        };
        emit_notification(out, "item/started", json!({"threadId": proc.key, "turnId": turn_id, "item": item})).await;
        let mut guard = proc.turn.lock().await;
        if let Some(turn) = guard.as_mut()
            && let Some(existing) = turn.items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(item_id.as_str()))
        {
            existing.as_object_mut().unwrap().insert("text".to_string(), Value::String(masked.clone()));
        }
    } else {
        let mut guard = proc.turn.lock().await;
        if let Some(turn) = guard.as_mut()
            && let Some(existing) = turn.items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(item_id.as_str()))
        {
            let current = existing.get("text").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            existing.as_object_mut().unwrap().insert("text".to_string(), Value::String(mask_values(&format!("{current}{text}"), &secrets)));
        }
    }
    emit_notification(
        out,
        if is_text { "item/agentMessage/delta" } else { "item/reasoning/summaryTextDelta" },
        json!({"threadId": proc.key, "turnId": turn_id, "itemId": item_id, "delta": masked, "summaryIndex": 0}),
    )
    .await;
}

async fn handle_user_results(out: &OutSender, proc: &SProc, record: &Value) {
    let message = record.get("message").cloned().unwrap_or(Value::Null);
    let content = message.get("content").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let secrets = proc.secrets.lock().await.clone();
    let mut notifications: Vec<Value> = Vec::new();
    let mut guard = proc.turn.lock().await;
    let Some(turn) = guard.as_mut() else { return };
    if turn.finishing {
        return;
    }
    for block in &content {
        if block.get("type").and_then(|v| v.as_str()) != Some("tool_result") {
            continue;
        }
        let Some(tool_id) = block.get("tool_use_id").and_then(|v| v.as_str()).map(|s| s.to_string()) else { continue };
        let Some(item) = turn.items.iter_mut().find(|entry| entry.get("id").and_then(|v| v.as_str()) == Some(tool_id.as_str())) else { continue };
        let failed = block.get("is_error").and_then(|v| v.as_bool()) == Some(true);
        let output_text = claude_text(block.get("content").unwrap_or(&Value::Null));
        let bounded = if output_text.chars().count() <= 100_000 {
            output_text.clone()
        } else {
            let half = 50_000usize;
            let head: String = output_text.chars().take(half).collect();
            let tail: String = output_text.chars().skip(output_text.chars().count() - half).collect();
            format!("{head}\n…\n{tail}")
        };
        let obj = item.as_object_mut().unwrap();
        obj.insert("status".to_string(), Value::String(if failed { "failed" } else { "completed" }.to_string()));
        if failed {
            if !bounded.is_empty() {
                obj.insert("error".to_string(), Value::String(mask_values(&bounded, &secrets)));
            }
        } else if !bounded.is_empty() {
            obj.insert("output".to_string(), Value::String(mask_values(&bounded, &secrets)));
        }
        notifications.push(json!({"threadId": proc.key, "turnId": turn.id, "item": item.clone()}));
    }
    drop(guard);
    for params in notifications {
        emit_notification(out, "item/completed", params).await;
    }
}

async fn handle_result(out: &OutSender, proc: &SProc, record: &Value) {
    let turn_id = {
        let guard = proc.turn.lock().await;
        guard.as_ref().map(|turn| turn.id.clone())
    };
    let Some(turn_id) = turn_id else { return };
    if let Some(model_usage) = record.get("modelUsage").filter(|usage| usage.is_object()) {
        let total_cost = record.get("total_cost_usd").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let (counter_id, decreased) = {
            let mut cost = proc.usage_cost.lock().await;
            let mut counter = proc.usage_counter.lock().await;
            if total_cost < *cost {
                *counter = uuid_string();
            }
            let decreased = total_cost < *cost;
            *cost = total_cost.max(*cost);
            (counter.clone(), decreased)
        };
        let _ = decreased;
        emit_notification(
            out,
            "openbot/usage",
            json!({"threadId": proc.key, "turnId": turn_id, "counterId": counter_id, "modelUsage": model_usage}),
        )
        .await;
    }
    let subtype = record.get("subtype").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let is_error = record.get("is_error").and_then(|v| v.as_bool()) == Some(true);
    let errors: Vec<String> = record
        .get("errors")
        .and_then(|v| v.as_array())
        .map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let terminal_reason = record.get("terminal_reason").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let interrupted = terminal_reason == "aborted_streaming"
        || terminal_reason == "aborted_tools"
        || errors.iter().any(|error| {
            let lowered = error.to_lowercase();
            lowered.contains("interrupt") || lowered.contains("abort")
        });
    let result_text = record.get("result").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let (status, message) = if interrupted {
        ("interrupted", None)
    } else if subtype == "success" && !is_error {
        ("completed", None)
    } else if !errors.is_empty() {
        ("failed", Some(errors.join("\n")))
    } else if is_error && !result_text.is_empty() {
        ("failed", Some(result_text.clone()))
    } else {
        ("failed", Some(subtype.clone()))
    };
    if status == "completed" && !result_text.is_empty() && result_text != "No response requested." {
        let has_text = {
            let guard = proc.turn.lock().await;
            guard.as_ref().map(|turn| {
                turn.items.iter().any(|item| {
                    item.get("type").and_then(|v| v.as_str()) == Some("agentMessage")
                        && item.get("text").and_then(|v| v.as_str()).map(|text| !text.trim().is_empty()).unwrap_or(false)
                })
            }).unwrap_or(false)
        };
        if !has_text {
            let secrets = proc.secrets.lock().await.clone();
            let item = json!({
                "id": format!("{turn_id}:result"),
                "type": "agentMessage",
                "text": mask_values(&result_text, &secrets),
                "phase": "final_answer",
            });
            let mut guard = proc.turn.lock().await;
            if let Some(turn) = guard.as_mut() {
                turn.deferred_text.push(item);
            }
        }
    }
    finish_state_turn(out, proc, status, message).await;
}

async fn handle_state_line(state: &StateShared, out: &OutSender, proc: &SProc, record: Value) {
    let record_type = record.get("type").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if record_type == "control_response" {
        let response = record.get("response").cloned().unwrap_or(Value::Null);
        let Some(id) = response.get("request_id").and_then(|v| v.as_str()).map(|s| s.to_string()) else { return };
        let sender = proc.pending.lock().await.remove(&id);
        let Some(sender) = sender else { return };
        if response.get("subtype").and_then(|v| v.as_str()) == Some("success") {
            let _ = sender.send(Ok(response.get("response").cloned().unwrap_or(json!({}))));
        } else {
            let message = response.get("error").and_then(|v| v.as_str()).unwrap_or("Claude control request failed.").to_string();
            let _ = sender.send(Err(fail("request", message)));
        }
        return;
    }
    if record_type == "control_request" {
        let request = record.get("request").cloned().unwrap_or(Value::Null);
        let subtype = request.get("subtype").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let request_id = str_field(&record, "request_id").unwrap_or_default();
        if subtype == "initialize" {
            let response = json!({"type": "control_response", "response": {"subtype": "success", "request_id": request_id, "response": {}}});
            let _ = proc_write(proc, format!("{response}\n")).await;
            return;
        }
        if ["can_use_tool", "elicitation", "request_user_dialog"].contains(&subtype.as_str()) {
            {
                let mut guard = proc.turn.lock().await;
                if let Some(turn) = guard.as_mut() {
                    turn.waiting_on_user += 1;
                }
            }
            let callback_id = uuid_string();
            proc.callbacks.lock().await.insert(callback_id.clone(), request_id);
            emit_event(out, "callback", json!({"callbackId": callback_id, "threadId": proc.key, "request": request})).await;
            return;
        }
        let response = json!({"type": "control_response", "response": {"subtype": "error", "request_id": request_id, "error": format!("unsupported control request: {subtype}")}});
        let _ = proc_write(proc, format!("{response}\n")).await;
        return;
    }
    match record_type.as_str() {
        "system" => {
            if record.get("subtype").and_then(|v| v.as_str()) == Some("init")
                && let Some(session_id) = record.get("session_id").and_then(|v| v.as_str())
            {
                *proc.session_id.lock().await = Some(session_id.to_string());
            }
        }
        "assistant" => handle_assistant(out, proc, &record).await,
        "stream_event" => handle_stream_event(out, proc, &record).await,
        "user" => handle_user_results(out, proc, &record).await,
        "result" => handle_result(out, proc, &record).await,
        _ => {}
    }
    let _ = state;
}

async fn run_state_reader(
    state: StateShared,
    out: OutSender,
    proc: Arc<SProc>,
    ended: Arc<Notify>,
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
        if line.len() > 256 * 1024 * 1024 {
            break;
        }
        if !chunk.ends_with(b"\n") {
            continue;
        }
        let text = String::from_utf8_lossy(&line).trim().to_string();
        line.clear();
        if text.is_empty() {
            continue;
        }
        let Ok(record) = serde_json::from_str::<Value>(&text) else { continue };
        handle_state_line(&state, &out, &proc, record).await;
    }
    ended.notify_one();
}

async fn handle_proc_exit(state: &StateShared, out: &OutSender, proc: &SProc, message: String, code: Option<i32>, signal: Option<String>) {
    let stopping = *proc.stopping.lock().await;
    let pending: Vec<tokio::sync::oneshot::Sender<Result<Value, Failure>>> = proc.pending.lock().await.drain().map(|(_, sender)| sender).collect();
    for sender in pending {
        let _ = sender.send(Err(fail("closed", message.clone())));
    }
    let has_turn = proc.turn.lock().await.is_some();
    if has_turn {
        let stopped = proc.turn.lock().await.as_ref().map(|turn| turn.stopped).unwrap_or(false);
        if stopped {
            finish_state_turn(out, proc, "interrupted", None).await;
        } else {
            finish_state_turn(out, proc, "failed", Some(message.clone())).await;
        }
    }
    {
        let mut guard = state.lock().await;
        guard.procs.remove(&proc.key);
    }
    if !stopping {
        emit_event(
            out,
            "threadExit",
            json!({"threadId": proc.key, "error": {"message": message, "code": code, "signal": signal}}),
        )
        .await;
    }
}

async fn lookup_sproc(state: &StateShared, key: &str) -> Option<Arc<SProc>> {
    state.lock().await.procs.get(key).cloned()
}

fn parse_secrets(params: &Value) -> Vec<String> {
    params
        .get("secrets")
        .and_then(|v| v.as_array())
        .map(|items| items.iter().filter_map(|item| item.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

async fn state_thread_start(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let key = str_field(&params, "threadId").unwrap_or_else(uuid_string);
    let proc = Arc::new(SProc::new(key.clone()));
    *proc.secrets.lock().await = parse_secrets(&params);
    *proc.applied_model.lock().await = params.get("model").and_then(|v| v.as_str()).map(|s| s.to_string());
    *proc.applied_effort.lock().await = params.get("effort").and_then(|v| v.as_str()).map(|s| s.to_string());
    {
        let mut guard = state.lock().await;
        guard.procs.insert(key.clone(), proc.clone());
    }
    let result: Result<Value, Failure> = async {
        spawn_state_proc(state.clone(), out.clone(), proc.clone(), params.get("spawn").unwrap_or(&Value::Null)).await?;
        let mut initialize = json!({"subtype": "initialize"});
        if let Some(system_prompt) = params.get("systemPromptAppend").and_then(|v| v.as_str())
            && !system_prompt.is_empty()
        {
            initialize.as_object_mut().unwrap().insert("systemPrompt".to_string(), Value::String(system_prompt.to_string()));
        }
        let start_timeout = params.get("startTimeoutMs").and_then(|v| v.as_u64()).unwrap_or(120_000);
        let initialization = control_rpc(&proc, initialize, Some(start_timeout)).await?;
        *proc.initialization.lock().await = Some(initialization.clone());
        Ok(json!({"threadId": key, "initialization": initialization}))
    }
    .await;
    if result.is_err() {
        state.lock().await.procs.remove(&key);
        stop_sproc(&proc).await;
    }
    result
}

async fn ensure_no_turn(proc: &SProc, busy_message: &str) -> Result<(), Failure> {
    let guard = proc.turn.lock().await;
    match guard.as_ref() {
        Some(turn) if turn.unprompted => Err(fail_data("turnActive", busy_message.to_string(), "turnActive")),
        Some(_) => Err(fail_data("busy", busy_message.to_string(), "busy")),
        None => Ok(()),
    }
}

async fn open_state_turn(out: &OutSender, proc: &SProc, turn_id: String, blocks: Value, uuid: String) -> Result<Value, Failure> {
    {
        let mut guard = proc.turn.lock().await;
        *guard = Some(STurn {
            id: turn_id.clone(),
            message_index: 0,
            items: Vec::new(),
            deferred_text: Vec::new(),
            stopped: false,
            finishing: false,
            waiting_on_user: 0,
            unprompted: false,
        });
    }
    emit_notification(out, "turn/started", json!({"threadId": proc.key, "turn": {"id": turn_id, "status": "inProgress"}})).await;
    let line = json!({
        "type": "user",
        "message": {"role": "user", "content": blocks},
        "parent_tool_use_id": null,
        "uuid": uuid,
        "session_id": proc.key,
    });
    proc_write(proc, format!("{line}\n")).await?;
    Ok(json!({"turn": {"id": turn_id, "status": "inProgress"}, "turnId": turn_id}))
}

async fn state_turn_start(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_sproc(state, &thread_id).await else {
        return Err(fail_data("unknownSession", format!("Unknown Claude session: {thread_id}"), "unknownSession"));
    };
    let busy = params.get("busyMessage").and_then(|v| v.as_str()).unwrap_or("Claude turn failed.").to_string();
    ensure_no_turn(&proc, &busy).await?;
    if let Some(model) = params.get("model").and_then(|v| v.as_str()) {
        let applied = proc.applied_model.lock().await.clone();
        if applied.as_deref() != Some(model) {
            control_rpc(&proc, json!({"subtype": "set_model", "model": model}), Some(30_000)).await?;
            *proc.applied_model.lock().await = Some(model.to_string());
        }
    }
    if let Some(effort_value) = params.get("effortLevel") {
        let desired = effort_value.as_str().map(|s| s.to_string());
        let applied = proc.applied_effort.lock().await.clone();
        if applied != desired {
            let mut settings = serde_json::Map::new();
            settings.insert(
                "effortLevel".to_string(),
                desired.clone().map(Value::String).unwrap_or(Value::Null),
            );
            control_rpc(&proc, json!({"subtype": "apply_flag_settings", "settings": Value::Object(settings)}), Some(30_000)).await?;
            *proc.applied_effort.lock().await = desired;
        }
    }
    if let Some(fast_mode) = params.get("fastMode").and_then(|v| v.as_bool()) {
        let applied = *proc.applied_fast_mode.lock().await;
        if applied != Some(fast_mode) {
            control_rpc(
                &proc,
                json!({"subtype": "apply_flag_settings", "settings": {"fastMode": fast_mode}}),
                Some(30_000),
            )
            .await?;
            *proc.applied_fast_mode.lock().await = Some(fast_mode);
        }
    }
    ensure_no_turn(&proc, &busy).await?;
    let turn_id = str_field(&params, "clientTurnId").filter(|s| !s.is_empty()).unwrap_or_else(uuid_string);
    let uuid = str_field(&params, "uuid").filter(|s| !s.is_empty()).unwrap_or_else(|| turn_id.clone());
    let blocks = params.get("blocks").cloned().unwrap_or(Value::Null);
    open_state_turn(&out, &proc, turn_id, blocks, uuid).await
}

async fn state_turn_steer(state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_sproc(state, &thread_id).await else {
        return Err(fail_data("unknownSession", format!("Unknown Claude session: {thread_id}"), "unknownSession"));
    };
    let expected = str_field(&params, "expectedTurnId").unwrap_or_default();
    {
        let guard = proc.turn.lock().await;
        let matches = matches!(guard.as_ref(), Some(turn) if turn.id == expected && !turn.stopped && !turn.finishing);
        if !matches {
            let message = params.get("steerChangedMessage").and_then(|v| v.as_str()).unwrap_or("steer changed").to_string();
            return Err(fail_data("steerChanged", message, "steerChanged"));
        }
    }
    let mut line = json!({
        "type": "user",
        "message": {"role": "user", "content": params.get("blocks").cloned().unwrap_or(Value::Null)},
        "parent_tool_use_id": null,
        "uuid": str_field(&params, "uuid").unwrap_or_else(uuid_string),
        "session_id": thread_id,
    });
    if params.get("priorityNow").and_then(|v| v.as_bool()) == Some(true) {
        line.as_object_mut().unwrap().insert("priority".to_string(), Value::String("now".to_string()));
    }
    proc_write(&proc, format!("{line}\n")).await?;
    Ok(json!({"turnId": expected}))
}

async fn state_turn_interrupt(state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_sproc(state, &thread_id).await else { return Ok(json!({})) };
    let has_turn = {
        let mut guard = proc.turn.lock().await;
        match guard.as_mut() {
            Some(turn) => {
                turn.stopped = true;
                true
            }
            None => false,
        }
    };
    if has_turn {
        let _ = control_rpc(&proc, json!({"subtype": "interrupt"}), Some(30_000)).await;
    }
    Ok(json!({}))
}

async fn state_compact(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_sproc(state, &thread_id).await else {
        return Err(fail_data("unknownSession", format!("Unknown Claude session: {thread_id}"), "unknownSession"));
    };
    let busy = params.get("busyMessage").and_then(|v| v.as_str()).unwrap_or("Claude turn failed.").to_string();
    ensure_no_turn(&proc, &busy).await?;
    let turn_id = str_field(&params, "turnId").filter(|s| !s.is_empty()).unwrap_or_else(uuid_string);
    open_state_turn(&out, &proc, turn_id.clone(), json!([{"type": "text", "text": "/compact"}]), turn_id).await
}

async fn state_probe(state: &StateShared, out: OutSender, params: Value) -> Result<Value, Failure> {
    let key = format!("temp:probe:{}", uuid_string());
    let proc = Arc::new(SProc::new(key));
    *proc.secrets.lock().await = parse_secrets(&params);
    let result: Result<Value, Failure> = async {
        spawn_state_proc(state.clone(), out.clone(), proc.clone(), params.get("spawn").unwrap_or(&Value::Null)).await?;
        let start_timeout = params.get("startTimeoutMs").and_then(|v| v.as_u64()).unwrap_or(120_000);
        let initialization = control_rpc(&proc, json!({"subtype": "initialize"}), Some(start_timeout)).await?;
        let mut result = json!({"initialization": initialization});
        if params.get("mode").and_then(|v| v.as_str()) == Some("usage") {
            let usage = control_rpc(&proc, json!({"subtype": "get_usage", "skip_behaviors": true}), Some(start_timeout)).await?;
            result.as_object_mut().unwrap().insert("usage".to_string(), usage);
        }
        Ok(result)
    }
    .await;
    stop_sproc(&proc).await;
    result
}

async fn state_release_thread(state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    if let Some(proc) = lookup_sproc(state, &thread_id).await {
        state.lock().await.procs.remove(&thread_id);
        stop_sproc(&proc).await;
    }
    Ok(json!({}))
}

async fn stop_all(shared: &Shared, state: &StateShared) {
    let _ = state_stop_all(state).await;
    stop_child(shared).await;
}

async fn state_stop_all(state: &StateShared) -> Result<Value, Failure> {
    let procs: Vec<Arc<SProc>> = {
        let mut guard = state.lock().await;
        let list: Vec<Arc<SProc>> = guard.procs.values().cloned().collect();
        guard.procs.clear();
        list
    };
    for proc in procs {
        stop_sproc(&proc).await;
    }
    Ok(json!({}))
}

async fn state_callback_result(state: &StateShared, params: Value, is_error: bool) {
    let callback_id = str_field(&params, "callbackId").unwrap_or_default();
    let thread_id = str_field(&params, "threadId").unwrap_or_default();
    let Some(proc) = lookup_sproc(state, &thread_id).await else { return };
    let request_id = proc.callbacks.lock().await.remove(&callback_id);
    let Some(request_id) = request_id else { return };
    {
        let mut guard = proc.turn.lock().await;
        if let Some(turn) = guard.as_mut() {
            turn.waiting_on_user = (turn.waiting_on_user - 1).max(0);
        }
    }
    let response = if is_error {
        let message = params.get("error").and_then(|v| v.get("message")).and_then(|v| v.as_str()).unwrap_or("callback failed").to_string();
        json!({"type": "control_response", "response": {"subtype": "error", "request_id": request_id, "error": message}})
    } else {
        let result = params.get("result").cloned().unwrap_or(Value::Null);
        json!({"type": "control_response", "response": {"subtype": "success", "request_id": request_id, "response": result}})
    };
    let _ = proc_write(&proc, format!("{response}\n")).await;
}

async fn dispatch(shared: Shared, state: StateShared, out: OutSender, message: Value) {
    let request_id = message.get("id").and_then(|v| v.as_u64());
    let method = str_field(&message, "method").unwrap_or_default();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    match method.as_str() {
        "start" => send_reply(&out, request_id, start_child(&shared, out.clone(), params).await).await,
        "write" => {
            let data = params.get("data").and_then(|v| v.as_str()).unwrap_or_default();
            let _ = child_write(&shared, base64_decode(data)).await;
        }
        "stdinEnd" => stdin_end(&shared).await,
        "kill" => {
            let signal = str_field(&params, "signal").unwrap_or_else(|| "SIGTERM".to_string());
            let killed = kill_child(&shared, &signal).await;
            send_reply(&out, request_id, Ok(json!({"killed": killed}))).await;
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
        "probe" => send_reply(&out, request_id, state_probe(&state, out.clone(), params).await).await,
        "releaseThread" => send_reply(&out, request_id, state_release_thread(&state, params).await).await,
        "stopAll" => send_reply(&out, request_id, state_stop_all(&state).await).await,
        "controlPassthrough" => {
            let thread_id = str_field(&params, "threadId").unwrap_or_default();
            let request = params.get("request").cloned().unwrap_or(Value::Null);
            let result = match lookup_sproc(&state, &thread_id).await {
                Some(proc) => control_rpc(&proc, request, Some(30_000)).await,
                None => Err(fail("notRunning", "Claude process is not running.".to_string())),
            };
            send_reply(&out, request_id, result).await;
        }
        "callbackResult" => state_callback_result(&state, params, false).await,
        "callbackError" => state_callback_result(&state, params, true).await,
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
    let mut last_input: Option<tokio::task::JoinHandle<()>> = None;
    loop {
        buffer.clear();
        match reader.read_until(b'\n', &mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let line = String::from_utf8_lossy(&buffer);
        let Ok(value) = serde_json::from_str::<Value>(line.trim()) else { continue };
        let method = value.get("method").and_then(Value::as_str);
        let ordered = matches!(method, Some("start" | "write" | "stdinEnd"));
        let request = dispatch(shared.clone(), state.clone(), out_tx.clone(), value);
        if ordered {
            let previous = last_input.take();
            last_input = Some(tokio::spawn(async move {
                if let Some(pending) = previous {
                    let _ = pending.await;
                }
                request.await;
            }));
        } else {
            tokio::spawn(request);
        }
    }
    stop_all(&shared, &state).await;
}
