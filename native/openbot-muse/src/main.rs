use serde::Serialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch, Mutex};
use tokio::time;

const FRAME_LIMIT_BYTES: usize = 10_485_760;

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

struct CommandMemory {
    signature: String,
    ack: Option<String>,
}

struct Core {
    started: bool,
    initialized: bool,
    finished: bool,
    stopping: bool,
    child_pid: Option<u32>,
    stdin_tx: Option<mpsc::Sender<String>>,
    pending: HashMap<String, oneshot::Sender<Result<Value, Failure>>>,
    commands: HashMap<String, CommandMemory>,
    next_request_id: i64,
    mint_last_ms: i64,
    mint_sequence: u16,
    exited: watch::Sender<bool>,
    state_mode: bool,
    notif_tx: Option<mpsc::UnboundedSender<(String, Value)>>,
    initialized_result: Option<Value>,
    profile_generation: bool,
    secrets: Vec<String>,
    turn_failed_message: String,
    request_unsupported_message: String,
}

impl Core {
    fn new() -> Self {
        let (exited, _) = watch::channel(false);
        Core {
            started: false,
            initialized: false,
            finished: false,
            stopping: false,
            child_pid: None,
            stdin_tx: None,
            pending: HashMap::new(),
            commands: HashMap::new(),
            next_request_id: 1,
            mint_last_ms: -1,
            mint_sequence: 0,
            exited,
            state_mode: false,
            notif_tx: None,
            initialized_result: None,
            profile_generation: false,
            secrets: Vec::new(),
            turn_failed_message: String::new(),
            request_unsupported_message: String::new(),
        }
    }

    fn mint_command_id(&mut self) -> String {
        let mut now = epoch_ms() as i64;
        if now <= self.mint_last_ms {
            now = self.mint_last_ms;
            self.mint_sequence += 1;
            if self.mint_sequence > 0x0fff {
                now += 1;
                self.mint_sequence = 0;
            }
        } else {
            self.mint_sequence = 0;
        }
        self.mint_last_ms = now;
        let mut bytes = [0u8; 16];
        if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
            use std::io::Read;
            let _ = file.read_exact(&mut bytes);
        }
        let mut timestamp = now;
        for index in (0..6).rev() {
            bytes[index] = (timestamp & 0xff) as u8;
            timestamp >>= 8;
        }
        bytes[6] = 0x70 | ((self.mint_sequence >> 8) & 0x0f) as u8;
        bytes[7] = (self.mint_sequence & 0xff) as u8;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        let joined: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        format!("{}-{}-{}-{}-{}", &joined[0..8], &joined[8..12], &joined[12..16], &joined[16..20], &joined[20..32])
    }
}

fn epoch_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn str_field(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(|item| item.as_str()).map(|item| item.to_string())
}

fn canonical(value: &Value) -> String {
    match value {
        Value::Array(items) => format!("[{}]", items.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(record) => {
            let mut keys: Vec<&String> = record.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys.iter().map(|key| format!("{}:{}", serde_json::to_string(key).unwrap_or_default(), canonical(&record[*key]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => serde_json::to_string(other).unwrap_or_else(|_| "null".to_string()),
    }
}

fn fingerprint(value: &Value) -> String {
    let mut hasher = Sha256::new();
    hasher.update(canonical(value).as_bytes());
    hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
}

fn retry_delay_ms(attempt: usize) -> u64 {
    let ceiling = std::cmp::min(2_000u128, 50u128 * 2u128.pow((attempt.saturating_sub(1)).min(10) as u32)) as u64;
    let mut bytes = [0u8; 8];
    if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
        use std::io::Read;
        let _ = file.read_exact(&mut bytes);
    }
    let value = u64::from_le_bytes(bytes);
    if ceiling == 0 { 0 } else { value % (ceiling + 1) }
}

async fn emit(out: &OutSender, value: Value) {
    let _ = out.send(value);
}
async fn emit_event(out: &OutSender, event: &str, params: Value) {
    emit(out, json!({"event": event, "params": params})).await;
}
async fn emit_protocol_error(out: &OutSender, message: &str) {
    emit_event(out, "protocolError", json!({"message": message})).await;
}
async fn emit_notification(out: &OutSender, method: &str, params: Value) {
    emit_event(out, "notification", json!({"method": method, "params": params})).await;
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

async fn child_write(shared: &Shared, text: String) -> Result<(), Failure> {
    let sender = {
        let core = shared.lock().await;
        if core.finished {
            return Err(fail("protocol", "connection is closed".to_string()));
        }
        core.stdin_tx.clone()
    };
    match sender {
        Some(sender) => sender.send(text).await.map_err(|_| fail("protocol", "connection is closed".to_string())),
        None => Err(fail("protocol", "connection is closed".to_string())),
    }
}

async fn finish(shared: &Shared, out: &OutSender, message: String) {
    let pending: Vec<oneshot::Sender<Result<Value, Failure>>> = {
        let mut core = shared.lock().await;
        if core.finished {
            return;
        }
        core.finished = true;
        core.pending.drain().map(|(_, sender)| sender).collect()
    };
    for sender in pending {
        let _ = sender.send(Err(fail("protocol", message.clone())));
    }
    emit_event(out, "closed", json!({"message": message})).await;
}

async fn msp_request(shared: &Shared, method: &str, params: Option<Value>) -> Result<Value, Failure> {
    let id = {
        let mut core = shared.lock().await;
        if core.finished {
            return Err(fail("protocol", "connection is closed".to_string()));
        }
        let id = core.next_request_id;
        core.next_request_id += 1;
        id
    };
    let (tx, rx) = oneshot::channel::<Result<Value, Failure>>();
    {
        let mut core = shared.lock().await;
        core.pending.insert(format!("number:{id}"), tx);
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

async fn msp_command(shared: &Shared, method: &str, params: Value, command_id: Option<String>, max_attempts: usize) -> Result<Value, Failure> {
    let command_id = match command_id {
        Some(id) => id,
        None => {
            let mut core = shared.lock().await;
            core.mint_command_id()
        }
    };
    let params_object = params.as_object().cloned().unwrap_or_default();
    let mut command_params = params_object.clone();
    command_params.insert("commandId".to_string(), Value::String(command_id.clone()));
    let signature = fingerprint(&json!({"method": method, "params": Value::Object(command_params.clone())}));
    {
        let mut core = shared.lock().await;
        if let Some(memory) = core.commands.get(&command_id) {
            if memory.signature != signature {
                return Err(fail("protocol", format!("commandId {command_id} was reused with a different payload")));
            }
        } else {
            core.commands.insert(command_id.clone(), CommandMemory { signature, ack: None });
        }
    }
    let attempts = std::cmp::max(1, max_attempts);
    for attempt in 1..=attempts {
        match msp_request(shared, method, Some(Value::Object(command_params.clone()))).await {
            Ok(ack) => {
                if let Some(echo) = ack.get("commandId")
                    && echo.as_str() != Some(command_id.as_str())
                {
                    let shown = echo.as_str().unwrap_or("").to_string();
                    return Err(fail("protocol", format!("{method} ack commandId {shown} did not echo {command_id}")));
                }
                let ack_fp = fingerprint(&ack);
                {
                    let mut core = shared.lock().await;
                    if let Some(memory) = core.commands.get_mut(&command_id) {
                        if let Some(previous) = &memory.ack
                            && *previous != ack_fp
                        {
                            return Err(fail("protocol", format!("{method} replay for commandId {command_id} did not return a value-identical ack")));
                        }
                        memory.ack = Some(ack_fp);
                    }
                }
                return Ok(ack);
            }
            Err(error) => {
                let retryable = error.kind == "msp"
                    && ((error.code == Some(-32_001) && error.data_kind.as_deref() == Some("overloaded"))
                        || (error.code == Some(-32_031) && error.data_kind.as_deref() == Some("backpressured")));
                if !retryable || attempt == attempts {
                    return Err(error);
                }
                time::sleep(Duration::from_millis(retry_delay_ms(attempt))).await;
            }
        }
    }
    Err(fail("protocol", "unreachable command retry state".to_string()))
}

async fn run_stderr(mut stderr: tokio::process::ChildStderr, out: OutSender) {
    let mut buffer = [0u8; 8192];
    loop {
        match stderr.read(&mut buffer).await {
            Ok(0) | Err(_) => return,
            Ok(count) => {
                let chunk = String::from_utf8_lossy(&buffer[..count]).into_owned();
                emit_event(&out, "diagnostic", json!({"chunk": chunk})).await;
            }
        }
    }
}

async fn handle_frame(shared: &Shared, out: &OutSender, line_bytes: &[u8]) {
    if line_bytes.len() > FRAME_LIMIT_BYTES {
        emit_protocol_error(out, &format!("inbound frame exceeds {FRAME_LIMIT_BYTES} bytes")).await;
        return;
    }
    let text = String::from_utf8_lossy(line_bytes);
    let line = text.strip_suffix('\r').unwrap_or(&text);
    if line.trim().is_empty() {
        return;
    }
    let parsed: Value = match serde_json::from_str(line) {
        Ok(value) => value,
        Err(_) => {
            emit_protocol_error(out, "inbound frame is not valid JSON").await;
            return;
        }
    };
    let Some(record) = parsed.as_object() else {
        emit_protocol_error(out, "inbound frame is not a JSON-RPC 2.0 object").await;
        return;
    };
    if record.get("jsonrpc").and_then(|v| v.as_str()) != Some("2.0") {
        emit_protocol_error(out, "inbound frame is not a JSON-RPC 2.0 object").await;
        return;
    }
    let method = record.get("method").and_then(|v| v.as_str()).map(|s| s.to_string());
    if let Some(method) = method {
        let params = record.get("params").cloned().unwrap_or(Value::Null);
        if let Some(id) = record.get("id") {
            let valid_id = id.as_i64().is_some_and(|value| value > 0);
            if !valid_id {
                emit_protocol_error(out, "server request id must be a positive integer").await;
                return;
            }
            let state_mode = {
                let core = shared.lock().await;
                core.state_mode
            };
            if state_mode {
                if method == "approval/request" || method == "userInput/request" {
                    let _ = child_write(shared, format!("{}\n", json!({"jsonrpc": "2.0", "id": id, "result": {}}))).await;
                } else {
                    let message = {
                        let core = shared.lock().await;
                        core.request_unsupported_message.clone()
                    };
                    let _ = child_write(shared, format!("{}\n", json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32603, "message": message, "data": {"kind": "internal"}}}))).await;
                }
                return;
            }
            emit_event(out, "serverRequest", json!({"id": id, "method": method, "params": params})).await;
            return;
        }
        let (state_mode, notif_tx) = {
            let core = shared.lock().await;
            (core.state_mode, core.notif_tx.clone())
        };
        if state_mode {
            if let Some(tx) = notif_tx {
                let _ = tx.send((method, params));
            }
            return;
        }
        emit_event(out, "notification", json!({"method": method, "params": params})).await;
        return;
    }
    let Some(id) = record.get("id") else {
        emit_protocol_error(out, "response has no usable id").await;
        return;
    };
    let key = if let Some(number) = id.as_i64() {
        format!("number:{number}")
    } else if let Some(text) = id.as_str() {
        format!("string:{text}")
    } else {
        emit_protocol_error(out, "response has no usable id").await;
        return;
    };
    let sender = {
        let mut core = shared.lock().await;
        core.pending.remove(&key)
    };
    let Some(sender) = sender else {
        let shown = id.as_i64().map(|v| v.to_string()).or_else(|| id.as_str().map(|s| s.to_string())).unwrap_or_default();
        emit_protocol_error(out, &format!("response for unknown request id {shown}")).await;
        return;
    };
    let has_result = record.contains_key("result");
    let has_error = record.contains_key("error");
    if has_result == has_error {
        let _ = sender.send(Err(fail("protocol", "response must carry exactly one of result or error".to_string())));
        emit_protocol_error(out, "response must carry exactly one of result or error").await;
        return;
    }
    if has_result {
        let result = record.get("result").cloned().unwrap_or(Value::Null);
        if !result.is_object() {
            let _ = sender.send(Err(fail("protocol", "response result must be an object".to_string())));
        } else {
            let _ = sender.send(Ok(result));
        }
        return;
    }
    let error = record.get("error").cloned().unwrap_or(Value::Null);
    let error_record = error.as_object();
    let valid = error_record.is_some_and(|item| {
        item.get("code").and_then(|v| v.as_i64()).is_some()
            && item.get("message").and_then(|v| v.as_str()).is_some()
            && item.get("data").and_then(|d| d.as_object()).is_some_and(|data| data.get("kind").and_then(|k| k.as_str()).is_some())
    });
    if !valid {
        let _ = sender.send(Err(fail("protocol", "error response has an invalid error object".to_string())));
        return;
    }
    let error_record = error_record.unwrap();
    let code = error_record.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    let message = error_record.get("message").and_then(|v| v.as_str()).unwrap_or("Unknown error").to_string();
    let data_kind = error_record.get("data").and_then(|d| d.get("kind")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let _ = sender.send(Err(Failure { kind: "msp".to_string(), message, code: Some(code), data_kind }));
}

async fn run_stdout(shared: Shared, out: OutSender, stdout: tokio::process::ChildStdout) {
    let mut reader = BufReader::new(stdout);
    let mut buffer: Vec<u8> = Vec::new();
    let mut dropping = false;
    let mut chunk: Vec<u8> = Vec::new();
    loop {
        chunk.clear();
        match reader.read_until(b'\n', &mut chunk).await {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        buffer.extend_from_slice(&chunk);
        if dropping {
            if let Some(pos) = buffer.iter().position(|byte| *byte == b'\n') {
                buffer.drain(..=pos);
                dropping = false;
            } else {
                buffer.clear();
                continue;
            }
        }
        while let Some(pos) = buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..pos).collect();
            buffer.drain(..1);
            handle_frame(&shared, &out, &line).await;
        }
        if buffer.len() > FRAME_LIMIT_BYTES {
            emit_protocol_error(&out, &format!("inbound frame exceeds {FRAME_LIMIT_BYTES} bytes")).await;
            buffer.clear();
            dropping = true;
        }
    }
    if !dropping && !buffer.is_empty() {
        emit_protocol_error(&out, "inbound frame ended without a newline").await;
    }
    finish(&shared, &out, "connection reached EOF".to_string()).await;
}

async fn start_child(shared: &Shared, out: OutSender, params: Value) -> Result<Value, Failure> {
    {
        let core = shared.lock().await;
        if core.started {
            return Ok(json!({"pid": core.child_pid}));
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
            emit_event(&out, "closed", json!({"message": message.clone()})).await;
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
        core.stdin_tx = Some(stdin_tx);
        core.profile_generation = params.get("profileGeneration").and_then(|v| v.as_bool()).unwrap_or(false);
        if let Some(messages) = params.get("messages") {
            core.turn_failed_message = messages.get("turnFailed").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            core.request_unsupported_message = messages.get("requestUnsupported").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        }
        if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
            for value in values.iter().filter_map(|item| item.as_str()) {
                if !value.is_empty() && !core.secrets.iter().any(|secret| secret == value) {
                    core.secrets.push(value.to_string());
                }
            }
        }
        let _ = core.exited.send(false);
    }
    if let Some(stdout) = stdout {
        let shared_stdout = shared.clone();
        let out_stdout = out.clone();
        tokio::spawn(run_stdout(shared_stdout, out_stdout, stdout));
    }
    if let Some(stderr) = stderr {
        let out_err = out.clone();
        tokio::spawn(run_stderr(stderr, out_err));
    }
    let shared_wait = shared.clone();
    tokio::spawn(async move {
        let _ = child.wait().await;
        let mut core = shared_wait.lock().await;
        core.started = false;
        let _ = core.exited.send(true);
    });
    Ok(json!({"pid": pid}))
}

async fn do_initialize(shared: &Shared, params: Value) -> Result<Value, Failure> {
    {
        let mut core = shared.lock().await;
        if core.initialized {
            return Err(fail("protocol", "initialize may be sent only once per connection".to_string()));
        }
        core.initialized = true;
    }
    let result = msp_request(shared, "initialize", Some(params)).await?;
    let fingerprint = result.get("schema").and_then(|schema| schema.get("fingerprint")).and_then(|v| v.as_str());
    if fingerprint.is_none() {
        return Err(fail("protocol", "initialize result has no schema fingerprint".to_string()));
    }
    let frame = json!({"jsonrpc": "2.0", "method": "initialized"});
    let _ = child_write(shared, format!("{frame}\n")).await;
    Ok(result)
}

async fn stop_child(shared: &Shared, out: &OutSender, shutdown_timeout_ms: u64) {
    let (pid, exited_receiver) = {
        let mut core = shared.lock().await;
        core.stopping = true;
        core.stdin_tx = None;
        (core.child_pid, core.exited.subscribe())
    };
    finish(shared, out, "connection closed".to_string()).await;
    let Some(pid) = pid else { return };
    #[cfg(windows)]
    {
        windows_kill_tree(pid).await;
    }
    #[cfg(unix)]
    {
        let _ = time::timeout(Duration::from_millis(shutdown_timeout_ms), async {
            loop {
                let mut receiver = exited_receiver.clone();
                if *receiver.borrow() {
                    break;
                }
                if receiver.changed().await.is_err() {
                    break;
                }
            }
        }).await;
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

async fn dispatch(shared: Shared, state: StateShared, out: OutSender, message: Value) {
    let request_id = message.get("id").and_then(|v| v.as_u64());
    let method = str_field(&message, "method").unwrap_or_default();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    match method.as_str() {
        "start" => send_reply(&out, request_id, start_child(&shared, out.clone(), params).await).await,
        "initialize" => {
            let init_params = params.get("params").cloned().unwrap_or_else(|| json!({}));
            send_reply(&out, request_id, do_initialize(&shared, init_params).await).await;
        }
        "request" => {
            let rpc_method = str_field(&params, "method").unwrap_or_default();
            let rpc_params = params.get("params").cloned();
            send_reply(&out, request_id, msp_request(&shared, &rpc_method, rpc_params).await).await;
        }
        "command" => {
            let rpc_method = str_field(&params, "method").unwrap_or_default();
            let rpc_params = params.get("params").cloned().unwrap_or_else(|| json!({}));
            let command_id = str_field(&params, "commandId");
            let max_attempts = params.get("maxAttempts").and_then(|v| v.as_u64()).unwrap_or(3) as usize;
            send_reply(&out, request_id, msp_command(&shared, &rpc_method, rpc_params, command_id, max_attempts).await).await;
        }
        "notify" => {
            let rpc_method = str_field(&params, "method").unwrap_or_default();
            let mut frame = Map::new();
            frame.insert("jsonrpc".to_string(), Value::String("2.0".to_string()));
            frame.insert("method".to_string(), Value::String(rpc_method));
            if let Some(rpc_params) = params.get("params") {
                frame.insert("params".to_string(), rpc_params.clone());
            }
            let _ = child_write(&shared, format!("{}\n", Value::Object(frame))).await;
        }
        "respond" => {
            let id = params.get("id").cloned().unwrap_or(Value::Null);
            let result = params.get("result").cloned().unwrap_or(Value::Null);
            let _ = child_write(&shared, format!("{}\n", json!({"jsonrpc": "2.0", "id": id, "result": result}))).await;
        }
        "respondError" => {
            let id = params.get("id").cloned().unwrap_or(Value::Null);
            let error = params.get("error").cloned().unwrap_or(Value::Null);
            let _ = child_write(&shared, format!("{}\n", json!({"jsonrpc": "2.0", "id": id, "error": error}))).await;
        }
        "stop" => {
            let shutdown_ms = params.get("shutdownTimeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000);
            stop_child(&shared, &out, shutdown_ms).await;
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "ensureHost" => send_reply(&out, request_id, ensure_host(&shared, &state, &out, params).await).await,
        "threadStart" => send_reply(&out, request_id, thread_start(&shared, &state, params).await).await,
        "turnStart" => {
            let compact = params.get("compact").and_then(|v| v.as_bool()).unwrap_or(false);
            send_reply(&out, request_id, turn_start(&shared, &state, &out, params, compact).await).await;
        }
        "turnSteer" => send_reply(&out, request_id, turn_steer(&shared, &state, params).await).await,
        "turnInterrupt" => send_reply(&out, request_id, turn_interrupt(&shared, &state, params).await).await,
        "modelList" => send_reply(&out, request_id, model_list(&shared).await).await,
        "releaseThread" => send_reply(&out, request_id, release_thread(&shared, &state, params).await).await,
        "readHistory" => send_reply(&out, request_id, read_history_stream(&shared, &state, &out, params).await).await,
        "cancelRead" => {
            let read_id = str_field(&params, "readId").unwrap_or_default();
            let mut guard = state.lock().await;
            guard.cancelled_reads.insert(read_id);
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "respondApproval" => {
            let daemon_id = str_field(&params, "daemonId").unwrap_or_default();
            let result = params.get("result").cloned().unwrap_or(Value::Null);
            let mut guard = state.lock().await;
            let mut taken: Vec<oneshot::Sender<Value>> = Vec::new();
            for thread in guard.threads.values_mut() {
                let keys: Vec<String> = thread.approvals.iter().filter(|(_, pending)| pending.daemon_id == daemon_id).map(|(key, _)| key.clone()).collect();
                for key in keys {
                    if let Some(pending) = thread.approvals.remove(&key) {
                        taken.push(pending.tx);
                    }
                }
            }
            drop(guard);
            for tx in taken {
                let _ = tx.send(result.clone());
            }
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "respondUserInput" => {
            let daemon_id = str_field(&params, "daemonId").unwrap_or_default();
            let answers = params.get("answers").cloned().unwrap_or_else(|| json!([]));
            let mut guard = state.lock().await;
            let mut taken: Vec<oneshot::Sender<Value>> = Vec::new();
            for thread in guard.threads.values_mut() {
                let keys: Vec<String> = thread.approvals.iter().filter(|(_, pending)| pending.daemon_id == daemon_id).map(|(key, _)| key.clone()).collect();
                for key in keys {
                    if let Some(pending) = thread.approvals.remove(&key) {
                        taken.push(pending.tx);
                    }
                }
            }
            drop(guard);
            for tx in taken {
                let _ = tx.send(answers.clone());
            }
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        "addSecrets" => {
            if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
                let secrets: Vec<String> = values.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
                merge_secrets(&shared, &secrets).await;
            }
            send_reply(&out, request_id, Ok(json!({}))).await;
        }
        _ => {
            send_reply(&out, request_id, Err(fail("unknown", format!("Unknown daemon method: {method}")))).await;
        }
    }
}

#[derive(Clone)]
struct MuseItem {
    item_id: String,
    kind: String,
    revision: i64,
    status: String,
    turn_id: Option<String>,
    text: Option<String>,
    summary: Option<Vec<String>>,
    tool: Option<String>,
    args: Option<String>,
    visible_output: Option<String>,
    command_text: Option<String>,
    exit_code: Option<i64>,
    failure_reason: Option<String>,
    outcome: Option<String>,
}

fn state_fail(code: &str) -> Failure {
    Failure { kind: "state".to_string(), message: code.to_string(), code: None, data_kind: Some(code.to_string()) }
}

fn decode_item(value: &Value) -> Result<MuseItem, Failure> {
    let invalid = || fail("protocol", "invalid Muse item".to_string());
    let record = value.as_object().ok_or_else(invalid)?;
    let item_id = record.get("itemId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or_else(invalid)?.to_string();
    let kind = record.get("kind").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or_else(invalid)?.to_string();
    let revision = record.get("revision").and_then(|v| v.as_i64()).ok_or_else(invalid)?;
    let status = record.get("status").and_then(|v| v.as_str()).ok_or_else(invalid)?.to_string();
    let opt_string = |key: &str| -> Result<Option<String>, Failure> {
        match record.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(text)) => Ok(Some(text.clone())),
            Some(_) => Err(invalid()),
        }
    };
    let summary = match record.get("summary") {
        None | Some(Value::Null) => None,
        Some(Value::Array(items)) => {
            let mut values = Vec::new();
            for item in items {
                match item.as_str() {
                    Some(text) => values.push(text.to_string()),
                    None => return Err(invalid()),
                }
            }
            Some(values)
        }
        Some(_) => return Err(invalid()),
    };
    let exit_code = match record.get("exitCode") {
        None | Some(Value::Null) => None,
        Some(Value::Number(number)) => match number.as_i64() {
            Some(value) => Some(value),
            None => return Err(invalid()),
        },
        Some(_) => return Err(invalid()),
    };
    Ok(MuseItem {
        item_id,
        kind,
        revision,
        status,
        turn_id: opt_string("turnId")?,
        text: opt_string("text")?,
        summary,
        tool: opt_string("tool")?,
        args: opt_string("args")?,
        visible_output: opt_string("visibleOutput")?,
        command_text: opt_string("commandText")?,
        exit_code,
        failure_reason: opt_string("failureReason")?,
        outcome: opt_string("outcome")?,
    })
}

fn without_turn_context(text: &str) -> String {
    const TAGS: [&str; 12] = [
        "openbot_saved_memories",
        "openbot_saved_memories_update",
        "openbot_section_teammates",
        "openbot_agent_instructions",
        "openbot_saved_logins",
        "openbot_agent_context",
        "openbot_turn_style",
        "openbot_reply_language",
        "openbot_steer",
        "openbot_background_wake",
        "openbot_session_reload",
        "openbot_stop",
    ];
    let mut rest = text;
    while let Some(stripped) = rest.strip_prefix('<') {
        let Some(close) = stripped.find('>') else { break };
        let tag = &stripped[..close];
        if !TAGS.contains(&tag) {
            break;
        }
        let after_open = &stripped[close + 1..];
        let Some(content) = after_open.strip_prefix('\n') else { break };
        let closing = format!("\n</{tag}>");
        let Some(end) = content.find(&closing) else { break };
        let mut consumed = 1 + close + 1 + end + closing.len();
        let bytes = text.as_bytes();
        let base = text.len() - rest.len();
        while base + consumed < bytes.len() && bytes[base + consumed] == b'\n' {
            consumed += 1;
        }
        rest = &text[base + consumed..];
    }
    rest.to_string()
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

fn stream_delta(turn: &mut TurnState, item_id: &str, field: &str, delta: &str, secrets: &[String]) -> String {
    let key = format!("{item_id}:{field}");
    let accumulated = format!("{}{delta}", turn.delta_pending.get(&key).cloned().unwrap_or_default());
    let masked = mask_values(&accumulated, secrets);
    let masked_chars: Vec<char> = masked.chars().collect();
    let mut held = 0usize;
    for secret in secrets {
        let secret_chars: Vec<char> = secret.chars().collect();
        let max_len = std::cmp::min(secret_chars.len().saturating_sub(1), masked_chars.len());
        for length in (1..=max_len).rev() {
            if length <= held {
                break;
            }
            let suffix: String = masked_chars[masked_chars.len() - length..].iter().collect();
            if secret.starts_with(&suffix) {
                held = length;
                break;
            }
        }
    }
    if held > 0 {
        let suffix: String = masked_chars[masked_chars.len() - held..].iter().collect();
        turn.delta_pending.insert(key, suffix);
    } else {
        turn.delta_pending.remove(&key);
    }
    masked_chars[..masked_chars.len() - held].iter().collect()
}

struct TurnState {
    id: String,
    compact: bool,
    items: HashMap<String, MuseItem>,
    delta_pending: HashMap<String, String>,
}

struct PendingApproval {
    daemon_id: String,
    tx: oneshot::Sender<Value>,
}

struct ThreadState {
    instructions: String,
    instructions_sent: Option<String>,
    turn: Option<TurnState>,
    approvals: HashMap<String, PendingApproval>,
    replayed: HashSet<String>,
}

struct State {
    threads: HashMap<String, ThreadState>,
    failed: bool,
    cancelled_reads: HashSet<String>,
}

type StateShared = Arc<Mutex<State>>;

async fn fail_connection(shared: &Shared, state: &StateShared, out: &OutSender) {
    {
        let mut state_guard = state.lock().await;
        if state_guard.failed {
            return;
        }
        state_guard.failed = true;
    }
    emit_event(out, "exit", json!({"messageCode": "connectionFailed"})).await;
    finish(shared, out, "connection closed".to_string()).await;
}

fn public_item(item: &MuseItem, turn: Option<&mut TurnState>, secrets: &[String]) -> Value {
    let redact = |text: &str, field: &str, turn: &mut Option<&mut TurnState>| -> String {
        match turn {
            Some(turn_state) if item.status == "inProgress" => stream_delta(turn_state, &item.item_id, field, text, secrets),
            _ => mask_values(text, secrets),
        }
    };
    let mut turn_ref: Option<&mut TurnState> = turn;
    let tool = mask_values(item.tool.as_deref().unwrap_or(&item.kind), secrets);
    let text_value = item.text.as_deref().map(|text| {
        let redacted = redact(text, "text", &mut turn_ref);
        without_turn_context(&redacted)
    });
    let summary_values: Vec<Value> = item
        .summary
        .clone()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(index, text)| {
            let redacted = redact(text, &format!("summary.{index}"), &mut turn_ref);
            json!({"type": "summaryText", "text": redacted})
        })
        .collect();
    let args_value = item.args.as_deref().map(|text| redact(text, "args", &mut turn_ref));
    let output_value = item.visible_output.as_deref().map(|text| redact(text, "output", &mut turn_ref));
    let command_value = item.command_text.as_deref().map(|text| redact(text, "commandText", &mut turn_ref));
    let failure_value = item.failure_reason.as_deref().map(|text| redact(text, "failureReason", &mut turn_ref));
    let common = |extra: Map<String, Value>| {
        let mut map = Map::new();
        map.insert("id".to_string(), Value::String(item.item_id.clone()));
        map.insert("status".to_string(), Value::String(item.status.clone()));
        map.extend(extra);
        Value::Object(map)
    };
    match item.kind.as_str() {
        "agentMessage" => {
            let mut extra = Map::new();
            extra.insert("type".to_string(), Value::String("agentMessage".to_string()));
            extra.insert("text".to_string(), Value::String(text_value.unwrap_or_default()));
            common(extra)
        }
        "userMessage" => {
            let mut extra = Map::new();
            extra.insert("type".to_string(), Value::String("userMessage".to_string()));
            extra.insert("content".to_string(), json!([{"type": "inputText", "text": text_value.unwrap_or_default()}]));
            common(extra)
        }
        "reasoning" => {
            let mut extra = Map::new();
            extra.insert("type".to_string(), Value::String("reasoning".to_string()));
            extra.insert("summary".to_string(), Value::Array(summary_values));
            common(extra)
        }
        "userShell" | "commandExecution" => {
            let mut extra = Map::new();
            extra.insert("type".to_string(), Value::String("commandExecution".to_string()));
            extra.insert("command".to_string(), Value::String(command_value.unwrap_or_default()));
            extra.insert("aggregatedOutput".to_string(), Value::String(output_value.unwrap_or_default()));
            extra.insert("exitCode".to_string(), item.exit_code.map(Value::from).unwrap_or(Value::Null));
            common(extra)
        }
        "compaction" => {
            let mut extra = Map::new();
            extra.insert("type".to_string(), Value::String("contextCompaction".to_string()));
            common(extra)
        }
        _ => {
            let mut extra = Map::new();
            extra.insert("type".to_string(), Value::String("mcpToolCall".to_string()));
            extra.insert("server".to_string(), Value::String("muse".to_string()));
            extra.insert("tool".to_string(), Value::String(tool));
            extra.insert("arguments".to_string(), Value::String(args_value.unwrap_or_default()));
            extra.insert("result".to_string(), Value::String(output_value.unwrap_or_else(|| text_value.clone().unwrap_or_default())));
            extra.insert("error".to_string(), failure_value.map(Value::String).unwrap_or(Value::Null));
            common(extra)
        }
    }
}

async fn publish_item(state: &StateShared, out: &OutSender, secrets: &[String], thread_id: &str, item: MuseItem) {
    let params = {
        let mut guard = state.lock().await;
        let Some(thread) = guard.threads.get_mut(thread_id) else { return };
        let Some(turn) = thread.turn.as_mut() else { return };
        if let Some(expected) = &item.turn_id
            && *expected != turn.id
            && !turn.compact
        {
            return;
        }
        if let Some(old) = turn.items.get(&item.item_id)
            && old.revision >= item.revision
        {
            return;
        }
        let turn_id = turn.id.clone();
        turn.items.insert(item.item_id.clone(), item.clone());
        if item.status != "inProgress" {
            let prefix = format!("{}:", item.item_id);
            turn.delta_pending.retain(|key, _| !key.starts_with(&prefix));
        }
        let public = public_item(&item, thread.turn.as_mut(), secrets);
        json!({"threadId": thread_id, "turnId": turn_id, "item": public})
    };
    let method = if item.status == "inProgress" { "item/started" } else { "item/completed" };
    emit_notification(out, method, params).await;
}

async fn secrets_snapshot(shared: &Shared) -> Vec<String> {
    let core = shared.lock().await;
    core.secrets.clone()
}

async fn merge_secrets(shared: &Shared, values: &[String]) {
    let mut core = shared.lock().await;
    for value in values {
        if !value.is_empty() && !core.secrets.contains(value) {
            core.secrets.push(value.clone());
        }
    }
}

async fn abort_pending(state: &StateShared, out: &OutSender, thread_id: &str, prefix: Option<&str>) {
    let daemon_ids: Vec<String> = {
        let mut guard = state.lock().await;
        let Some(thread) = guard.threads.get_mut(thread_id) else { return };
        let keys: Vec<String> = thread
            .approvals
            .iter()
            .filter(|(key, _)| prefix.is_none_or(|prefix| key.starts_with(prefix)))
            .map(|(key, _)| key.clone())
            .collect();
        let mut ids = Vec::new();
        for key in keys {
            if let Some(pending) = thread.approvals.remove(&key) {
                ids.push(pending.daemon_id);
            }
        }
        ids
    };
    for daemon_id in daemon_ids {
        emit_event(out, "abortRequest", json!({"daemonId": daemon_id})).await;
    }
}

async fn finish_turn(shared: &Shared, state: &StateShared, out: &OutSender, thread_id: &str, status: &str) {
    let (turn_id, compact) = {
        let mut guard = state.lock().await;
        let Some(thread) = guard.threads.get_mut(thread_id) else { return };
        let Some(turn) = thread.turn.take() else { return };
        (turn.id.clone(), turn.compact)
    };
    if status == "failed" && !compact {
        let secrets = secrets_snapshot(shared).await;
        let _ = secrets;
        let mut guard = state.lock().await;
        if let Some(thread) = guard.threads.get_mut(thread_id) {
            thread.instructions_sent = None;
        }
    }
    abort_pending(state, out, thread_id, None).await;
    emit_notification(out, "turn/completed", json!({"threadId": thread_id, "turn": {"id": turn_id, "status": status}})).await;
}

fn decode_session_id(value: &Value) -> Result<String, Failure> {
    match value.get("session").and_then(|session| session.get("sessionId")).and_then(|v| v.as_str()) {
        Some(id) if !id.is_empty() => Ok(id.to_string()),
        _ => Err(state_fail("museInvalidProtocol")),
    }
}

async fn state_history(
    shared: &Shared,
    thread_id: &str,
    mut terminals: Option<&mut HashMap<String, String>>,
) -> Result<Vec<MuseItem>, Failure> {
    let result = msp_request(shared, "session/read", Some(json!({"sessionId": thread_id, "excludeItems": false}))).await?;
    if decode_session_id(&result)? != thread_id {
        return Err(state_fail("museHistoryOwner"));
    }
    let history = match result.get("history") {
        Some(value) if value.is_object() => value.clone(),
        _ => return Err(state_fail("museHistoryMissing")),
    };
    let decode_items = |value: &Value| -> Result<Vec<MuseItem>, Failure> {
        let mut items = Vec::new();
        for entry in value.as_array().ok_or_else(|| state_fail("museInvalidProtocol"))? {
            items.push(decode_item(entry)?);
        }
        Ok(items)
    };
    if terminals.is_none() {
        if let Some(items) = history.get("items")
            && !items.is_null()
        {
            return decode_items(items);
        }
        let mode_snapshot = history.get("mode").and_then(|v| v.as_str()) == Some("snapshot");
        let version = history.get("snapshot").and_then(|s| s.get("schemaVersion")).and_then(|v| v.as_i64());
        if mode_snapshot && version == Some(1)
            && let Some(items) = history.get("snapshot").and_then(|s| s.get("state")).and_then(|s| s.get("items")) {
                return decode_items(items);
            }
    }
    let mut order: Vec<String> = Vec::new();
    let mut items_by_id: HashMap<String, MuseItem> = HashMap::new();
    let mut cursors: HashSet<String> = HashSet::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut params = json!({"sessionId": thread_id, "limit": 100, "direction": "forward"});
        if let Some(cursor_value) = &cursor {
            params["cursor"] = Value::String(cursor_value.clone());
        }
        let page = msp_request(shared, "view/page", Some(params)).await?;
        let events = page.get("events").and_then(|v| v.as_array()).ok_or_else(|| state_fail("museInvalidProtocol"))?.clone();
        for event in &events {
            let event_session = event.get("params").and_then(|p| p.get("sessionId")).and_then(|v| v.as_str());
            if event_session != Some(thread_id) {
                return Err(state_fail("museHistoryMismatch"));
            }
            let method = event.get("method").and_then(|v| v.as_str()).unwrap_or_default();
            let event_params = event.get("params").cloned().unwrap_or(Value::Null);
            if method == "turn/completed"
                && let Some(map) = terminals.as_deref_mut()
                && let Some(terminal_turn) = event_params.get("turnId").and_then(|v| v.as_str())
                && let Some(terminal_name) = event_params.get("terminal").and_then(|v| v.as_str())
            {
                let status = match terminal_name {
                    "completed" => "completed",
                    "cancelled" => "interrupted",
                    _ => "failed",
                };
                map.insert(terminal_turn.to_string(), status.to_string());
            }
            if method == "item/started" || method == "item/updated" || method == "item/completed" {
                let item = decode_item(event_params.get("item").ok_or_else(|| state_fail("museInvalidProtocol"))?)?;
                let previous = items_by_id.get(&item.item_id);
                if previous.is_none_or(|old| item.revision > old.revision) {
                    if previous.is_none() {
                        order.push(item.item_id.clone());
                    }
                    items_by_id.insert(item.item_id.clone(), item);
                }
            }
        }
        cursor = match page.get("nextCursor") {
            Some(Value::String(text)) => Some(text.clone()),
            Some(Value::Null) | None => None,
            Some(_) => return Err(state_fail("museInvalidProtocol")),
        };
        if let Some(next_cursor) = &cursor {
            if cursors.contains(next_cursor) {
                return Err(state_fail("museHistoryStalled"));
            }
            cursors.insert(next_cursor.clone());
        }
        if cursor.is_none() {
            break;
        }
    }
    Ok(order.iter().filter_map(|id| items_by_id.get(id).cloned()).collect())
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
        _ => "application/octet-stream",
    }
    .to_string()
}

async fn muse_prompt(input: &Value) -> Result<Vec<Value>, Failure> {
    use base64::Engine;
    let mut output: Vec<Value> = Vec::new();
    if let Some(items) = input.as_array() {
        for item in items {
            let Some(record) = item.as_object() else { continue };
            let kind = record.get("type").and_then(|v| v.as_str()).unwrap_or_default();
            if kind == "text"
                && let Some(text) = record.get("text").and_then(|v| v.as_str())
            {
                output.push(json!({"type": "text", "text": text}));
            } else if kind == "mention"
                && let Some(path) = record.get("path").and_then(|v| v.as_str())
            {
                output.push(json!({"type": "text", "text": format!("Attached local file: {path}")}));
            } else if kind == "localImage"
                && let Some(path) = record.get("path").and_then(|v| v.as_str())
            {
                let bytes = tokio::fs::read(path).await.map_err(|error| fail("io", error.to_string()))?;
                output.push(json!({"type": "image", "base64Data": base64::engine::general_purpose::STANDARD.encode(bytes), "mediaType": mime_for_path(path)}));
            }
        }
    }
    if output.is_empty() {
        return Err(state_fail("museEmptyInput"));
    }
    Ok(output)
}

async fn run_approval(shared: Shared, state: StateShared, out: OutSender, thread_id: String, approval: Value, rx: oneshot::Receiver<Value>) {
    let Ok(result) = rx.await else { return };
    let decision = result.get("decision").and_then(|v| v.as_str()).unwrap_or_default();
    let accept = decision == "accept" || decision == "approved";
    let choices = approval.get("availableChoices").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let find_choice = |wanted_decision: &str, wanted_scope: Option<&str>| {
        choices.iter().find(|choice| {
            choice.get("decision").and_then(|v| v.as_str()) == Some(wanted_decision)
                && wanted_scope.is_none_or(|scope| choice.get("scope").and_then(|v| v.as_str()) == Some(scope))
        })
    };
    let choice = if accept {
        find_choice("approved", Some("once"))
    } else {
        find_choice("denied", None).or_else(|| find_choice("abort", None))
    };
    let Some(choice) = choice else {
        fail_connection(&shared, &state, &out).await;
        return;
    };
    let command_params = json!({
        "sessionId": thread_id,
        "approvalId": approval.get("approvalId").cloned().unwrap_or(Value::Null),
        "requirementId": approval.get("currentRequirementId").cloned().unwrap_or(Value::Null),
        "choiceId": choice.get("choiceId").cloned().unwrap_or(Value::Null),
    });
    if msp_command(&shared, "approval/decide", command_params, None, 1).await.is_err() {
        fail_connection(&shared, &state, &out).await;
    }
}

async fn run_user_input(shared: Shared, state: StateShared, out: OutSender, thread_id: String, user_input_id: String, rx: oneshot::Receiver<Value>) {
    let Ok(answers) = rx.await else { return };
    let params = json!({"sessionId": thread_id, "userInputId": user_input_id, "answers": answers});
    if msp_command(&shared, "userInput/answer", params, None, 1).await.is_err() {
        fail_connection(&shared, &state, &out).await;
    }
}

async fn handle_state_notification(shared: &Shared, state: &StateShared, out: &OutSender, method: &str, params: Value) -> Result<(), Failure> {
    let secrets = secrets_snapshot(shared).await;
    let thread_id = match params.get("sessionId").and_then(|v| v.as_str()) {
        Some(id) => id.to_string(),
        None => return Ok(()),
    };
    let exists = {
        let guard = state.lock().await;
        guard.threads.contains_key(&thread_id)
    };
    if !exists {
        return Ok(());
    }
    let cursor = params.get("viewCursor").and_then(|v| v.as_str()).map(|s| s.to_string());
    if let Some(cursor_value) = &cursor {
        let mut guard = state.lock().await;
        if let Some(thread) = guard.threads.get_mut(&thread_id)
            && thread.replayed.remove(cursor_value)
        {
            return Ok(());
        }
    }
    match method {
        "view/gap" => {
            let mut after = params.get("after").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?.to_string();
            let next = params.get("next").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?.to_string();
            let mut visited: HashSet<String> = HashSet::new();
            while !visited.contains(&after) {
                visited.insert(after.clone());
                let page = msp_request(shared, "view/page", Some(json!({"sessionId": thread_id, "cursor": after, "direction": "forward", "limit": 100}))).await?;
                let events = page.get("events").and_then(|v| v.as_array()).ok_or_else(|| state_fail("museInvalidProtocol"))?.clone();
                for event in &events {
                    let event_params = event.get("params").cloned().unwrap_or(Value::Null);
                    let event_cursor = event_params.get("viewCursor").and_then(|v| v.as_str()).map(|s| s.to_string());
                    if event_cursor.as_deref() == Some(next.as_str()) {
                        return Ok(());
                    }
                    if event_params.get("sessionId").and_then(|v| v.as_str()) != Some(thread_id.as_str()) {
                        return Err(state_fail("museHistoryMismatch"));
                    }
                    let event_method = event.get("method").and_then(|v| v.as_str()).unwrap_or_default();
                    Box::pin(handle_state_notification(shared, state, out, event_method, event_params.clone())).await?;
                    if let Some(value) = event_cursor {
                        let mut guard = state.lock().await;
                        if let Some(thread) = guard.threads.get_mut(&thread_id) {
                            thread.replayed.insert(value);
                        }
                    }
                }
                let next_cursor = match page.get("nextCursor") {
                    Some(Value::String(text)) => Some(text.clone()),
                    Some(Value::Null) | None => None,
                    Some(_) => return Err(state_fail("museInvalidProtocol")),
                };
                let Some(next_cursor) = next_cursor else {
                    return Err(state_fail("museRecoveryFailed"));
                };
                after = next_cursor;
            }
            Err(state_fail("museHistoryStalled"))
        }
        "approval/requested" | "approval/updated" => {
            let approval_id = params.get("approvalId").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?.to_string();
            let source_index_ok = params.get("currentRequirementId").and_then(|r| r.get("sourceIndex")).and_then(|v| v.as_i64()).is_some();
            if !source_index_ok {
                return Err(state_fail("museInvalidProtocol"));
            }
            let source_index = params.get("currentRequirementId").and_then(|r| r.get("sourceIndex")).and_then(|v| v.as_i64()).unwrap_or(0);
            let key = format!("{approval_id}:{source_index}");
            let already = {
                let guard = state.lock().await;
                guard.threads.get(&thread_id).is_some_and(|thread| thread.approvals.contains_key(&key))
            };
            if already {
                return Ok(());
            }
            abort_pending(state, out, &thread_id, Some(&format!("{approval_id}:"))).await;
            let daemon_id = uuid_string();
            let subject = params.get("subject").cloned().unwrap_or(Value::Null);
            let command = subject.get("command").and_then(|v| v.as_str()).map(|s| s.to_string());
            let reason = subject.get("path").and_then(|v| v.as_str()).or_else(|| subject.get("kind").and_then(|v| v.as_str())).unwrap_or_default().to_string();
            let (tx, rx) = oneshot::channel::<Value>();
            let profile_generation = {
                let core = shared.lock().await;
                core.profile_generation
            };
            if profile_generation {
                let _ = tx.send(json!({"decision": "decline"}));
            } else {
                let mut guard = state.lock().await;
                if let Some(thread) = guard.threads.get_mut(&thread_id) {
                    thread.approvals.insert(key, PendingApproval { daemon_id: daemon_id.clone(), tx });
                }
                drop(guard);
                let turn_id = {
                    let guard = state.lock().await;
                    guard.threads.get(&thread_id).and_then(|thread| thread.turn.as_ref().map(|turn| turn.id.clone()))
                };
                emit_event(out, "serverRequest", json!({"daemonId": daemon_id, "kind": "approval", "threadId": thread_id, "turnId": turn_id, "command": command, "reason": reason})).await;
            }
            let shared_task = shared.clone();
            let state_task = state.clone();
            let out_task = out.clone();
            let approval_task = params.clone();
            tokio::spawn(run_approval(shared_task, state_task, out_task, thread_id.clone(), approval_task, rx));
            Ok(())
        }
        "approval/resolved" => {
            let approval_id = params.get("approvalId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            abort_pending(state, out, &thread_id, Some(&format!("{approval_id}:"))).await;
            Ok(())
        }
        "userInput/requested" => {
            let user_input_id = params.get("userInputId").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?.to_string();
            let key = format!("input:{user_input_id}");
            let already = {
                let guard = state.lock().await;
                guard.threads.get(&thread_id).is_some_and(|thread| thread.approvals.contains_key(&key))
            };
            if already {
                return Ok(());
            }
            let daemon_id = uuid_string();
            let (tx, rx) = oneshot::channel::<Value>();
            {
                let mut guard = state.lock().await;
                if let Some(thread) = guard.threads.get_mut(&thread_id) {
                    thread.approvals.insert(key, PendingApproval { daemon_id: daemon_id.clone(), tx });
                }
            }
            let turn_id = {
                let guard = state.lock().await;
                guard.threads.get(&thread_id).and_then(|thread| thread.turn.as_ref().map(|turn| turn.id.clone()))
            };
            emit_event(out, "serverRequest", json!({"daemonId": daemon_id, "kind": "userInput", "threadId": thread_id, "turnId": turn_id, "input": params})).await;
            let shared_task = shared.clone();
            let state_task = state.clone();
            let out_task = out.clone();
            tokio::spawn(run_user_input(shared_task, state_task, out_task, thread_id.clone(), user_input_id, rx));
            Ok(())
        }
        "userInput/settled" => {
            let user_input_id = params.get("userInputId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            abort_pending(state, out, &thread_id, Some(&format!("input:{user_input_id}"))).await;
            Ok(())
        }
        "item/started" | "item/updated" | "item/completed" => {
            let item_value = params.get("item").ok_or_else(|| state_fail("museInvalidProtocol"))?;
            let item = decode_item(item_value)?;
            let is_compaction = item.kind == "compaction";
            let status = item.status.clone();
            let outcome = item.outcome.clone();
            publish_item(state, out, &secrets, &thread_id, item).await;
            if is_compaction && status == "completed" {
                let mut guard = state.lock().await;
                if let Some(thread) = guard.threads.get_mut(&thread_id) {
                    thread.instructions_sent = None;
                }
            }
            let compact_turn = {
                let guard = state.lock().await;
                guard.threads.get(&thread_id).and_then(|thread| thread.turn.as_ref().map(|turn| turn.compact))
            };
            if compact_turn == Some(true) && is_compaction && status != "inProgress" {
                let finish_status = if status == "completed" && outcome.as_deref() != Some("noop") { "completed" } else { "failed" };
                finish_turn(shared, state, out, &thread_id, finish_status).await;
            }
            Ok(())
        }
        "item/delta" => {
            let item_id = params.get("itemId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            let delta = params.get("delta").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            let field = params.get("field").and_then(|v| v.as_str()).unwrap_or("text").to_string();
            let mut emitted: Option<(String, String, String)> = None;
            {
                let mut guard = state.lock().await;
                if let Some(thread) = guard.threads.get_mut(&thread_id)
                    && let Some(turn) = thread.turn.as_mut()
                    && let Some(item) = turn.items.get(&item_id).cloned()
                {
                    let event_name = if item.kind == "agentMessage" && field == "text" {
                        "item/agentMessage/delta"
                    } else if item.kind == "reasoning" {
                        "item/reasoning/summaryTextDelta"
                    } else {
                        "item/commandExecution/outputDelta"
                    };
                    let delta_field = if field == "visibleOutput" { "output".to_string() } else { field.clone() };
                    let safe = stream_delta(turn, &item_id, &delta_field, &delta, &secrets);
                    if !safe.is_empty() {
                        emitted = Some((event_name.to_string(), turn.id.clone(), safe));
                    }
                }
            }
            if let Some((event_name, turn_id, safe_delta)) = emitted {
                emit_notification(out, &event_name, json!({"threadId": thread_id, "turnId": turn_id, "itemId": item_id, "delta": safe_delta, "summaryIndex": 0})).await;
            }
            Ok(())
        }
        "session/tokenUsage" => {
            let turn_id = params.get("turnId").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?.to_string();
            let cumulative = params.get("cumulative").ok_or_else(|| state_fail("museInvalidProtocol"))?;
            let number = |key: &str| cumulative.get(key).and_then(|v| v.as_i64()).unwrap_or(0);
            emit_notification(out, "openbot/usage", json!({"threadId": thread_id, "turnId": turn_id, "usage": {"inputTokens": number("promptTokens"), "outputTokens": number("outputTokens"), "cachedReadTokens": number("cacheReadTokens"), "cachedWriteTokens": number("cacheWriteTokens")}})).await;
            Ok(())
        }
        "turn/completed" => {
            let terminal_turn = params.get("turnId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            let terminal_name = params.get("terminal").and_then(|v| v.as_str()).unwrap_or_default().to_string();
            let active = {
                let guard = state.lock().await;
                guard.threads.get(&thread_id).and_then(|thread| thread.turn.as_ref().map(|turn| (turn.id.clone(), turn.compact)))
            };
            let Some((active_id, compact)) = active else { return Ok(()) };
            if compact || terminal_turn != active_id {
                return Ok(());
            }
            let history = state_history(shared, &thread_id, None).await?;
            for item in history {
                publish_item(state, out, &secrets, &thread_id, item).await;
            }
            if terminal_name == "failed" {
                let error_message = params.get("error").and_then(|e| e.get("message")).and_then(|v| v.as_str()).map(|s| s.to_string());
                let reason = params.get("reason").and_then(|v| v.as_str()).map(|s| s.to_string());
                let turn_failed = {
                    let core = shared.lock().await;
                    core.turn_failed_message.clone()
                };
                let raw = error_message.or(reason.clone()).unwrap_or(turn_failed);
                emit_notification(out, "error", json!({"threadId": thread_id, "turnId": terminal_turn, "error": {"message": mask_values(&raw, &secrets)}, "willRetry": false, "unexplained": params.get("error").is_none() && reason.is_none()})).await;
            }
            let status = match terminal_name.as_str() {
                "completed" => "completed",
                "cancelled" => "interrupted",
                _ => "failed",
            };
            finish_turn(shared, state, out, &thread_id, status).await;
            Ok(())
        }
        _ => Ok(()),
    }
}

async fn ensure_host(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    if let Some(values) = params.get("secrets").and_then(|v| v.as_array()) {
        let secrets: Vec<String> = values.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        merge_secrets(shared, &secrets).await;
    }
    let already = {
        let core = shared.lock().await;
        core.initialized_result.clone()
    };
    if let Some(result) = already {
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
        start_child(shared, out.clone(), start_params).await?;
        let mut core = shared.lock().await;
        core.state_mode = true;
    }
    let init_params = params.get("initializeParams").cloned().unwrap_or_else(|| json!({}));
    let result = do_initialize(shared, init_params).await?;
    {
        let mut core = shared.lock().await;
        core.initialized_result = Some(result.clone());
    }
    let _ = state;
    Ok(result)
}

async fn thread_start(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let resume = params.get("resume").and_then(|v| v.as_bool()).unwrap_or(false);
    let id = params.get("sessionId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if id.is_empty() {
        return Err(state_fail("museUnknownSession"));
    }
    {
        let mut guard = state.lock().await;
        if let Some(thread) = guard.threads.get_mut(&id) {
            if let Some(instructions) = params.get("developerInstructions").and_then(|v| v.as_str()) {
                thread.instructions = instructions.to_string();
            }
            return Ok(json!({"thread": {"id": id}}));
        }
    }
    let cwd = params.get("cwd").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let mcp_config = params.get("mcpConfig").cloned().unwrap_or_else(|| json!({}));
    let model = params.get("model").and_then(|v| v.as_str()).map(|s| s.to_string());
    let mut command_params = json!({"sessionId": id, "config": {"mcpServers": mcp_config}});
    if resume {
        command_params["excludeItems"] = Value::Bool(true);
    } else {
        command_params["workspaceRoot"] = Value::String(cwd.clone());
        command_params["providerId"] = Value::String("meta".to_string());
        command_params["approvalMode"] = Value::String("promptUnmatched".to_string());
        if let Some(model_id) = model.filter(|value| value != "default") {
            command_params["modelId"] = Value::String(model_id);
        }
    }
    let method = if resume { "session/resume" } else { "session/start" };
    let result = msp_command(shared, method, command_params, None, 1).await?;
    let returned = decode_session_id(&result)?;
    if returned != id {
        return Err(state_fail("museSessionMismatch"));
    }
    let mut guard = state.lock().await;
    guard.threads.insert(id.clone(), ThreadState {
        instructions: params.get("developerInstructions").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
        instructions_sent: None,
        turn: None,
        approvals: HashMap::new(),
        replayed: HashSet::new(),
    });
    Ok(json!({"thread": {"id": id}}))
}

async fn turn_start(shared: &Shared, state: &StateShared, out: &OutSender, params: Value, compact: bool) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let (instructions, instructions_sent) = {
        let guard = state.lock().await;
        let Some(thread) = guard.threads.get(&thread_id) else {
            return Err(state_fail("museUnknownSession"));
        };
        if thread.turn.is_some() {
            return Err(state_fail("museBusy"));
        }
        (thread.instructions.clone(), thread.instructions_sent.clone())
    };
    if let Some(model) = params.get("model").and_then(|v| v.as_str()).filter(|value| *value != "default") {
        msp_command(shared, "session/setModel", json!({"sessionId": thread_id, "model": {"modelId": model, "providerId": "meta"}}), None, 1).await?;
    }
    let mut input: Vec<Value> = if compact { Vec::new() } else { muse_prompt(params.get("input").unwrap_or(&Value::Null)).await? };
    let send_instructions = !compact && !instructions.is_empty() && instructions_sent.as_deref() != Some(instructions.as_str());
    if send_instructions {
        input.insert(0, json!({"type": "text", "text": instructions.clone()}));
    }
    let workspace_roots: Vec<Value> = if compact {
        Vec::new()
    } else {
        params.get("_workspaceRoots").and_then(|v| v.as_array()).cloned().unwrap_or_default()
    };
    let turn_id = {
        let mut core = shared.lock().await;
        core.mint_command_id()
    };
    {
        let mut guard = state.lock().await;
        if let Some(thread) = guard.threads.get_mut(&thread_id) {
            thread.turn = Some(TurnState { id: turn_id.clone(), compact, items: HashMap::new(), delta_pending: HashMap::new() });
            if send_instructions {
                thread.instructions_sent = Some(instructions.clone());
            }
        }
    }
    emit_notification(out, "turn/started", json!({"threadId": thread_id, "turn": {"id": turn_id, "status": "inProgress"}})).await;
    let effort = params.get("effort").and_then(|v| v.as_str()).map(|s| s.to_string());
    let mut command_params = json!({"sessionId": thread_id});
    if !compact {
        command_params["input"] = Value::Array(input);
        command_params["workspaceRoots"] = Value::Array(workspace_roots);
        command_params["ifBusy"] = Value::String("queue".to_string());
        if let Some(effort_value) = effort {
            command_params["reasoningEffort"] = Value::String(effort_value);
        }
    }
    let method = if compact { "session/compact" } else { "turn/start" };
    let result = match msp_command(shared, method, command_params, Some(turn_id.clone()), 1).await {
        Ok(result) => result,
        Err(error) => {
            finish_turn(shared, state, out, &thread_id, "failed").await;
            return Err(error);
        }
    };
    if compact {
        if result.get("status").and_then(|v| v.as_str()) != Some("accepted") {
            finish_turn(shared, state, out, &thread_id, "failed").await;
            return Err(state_fail("museCompactRejected"));
        }
    } else if result.get("turnId").and_then(|v| v.as_str()) != Some(turn_id.as_str()) {
        fail_connection(shared, state, out).await;
        return Err(state_fail("museTurnMismatch"));
    }
    Ok(json!({"turn": {"id": turn_id, "status": "inProgress"}, "_instructionsSent": if send_instructions { Value::String(instructions) } else { Value::Null }}))
}

async fn turn_steer(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let turn_id = {
        let guard = state.lock().await;
        let Some(thread) = guard.threads.get(&thread_id) else {
            return Err(state_fail("museUnknownSession"));
        };
        let Some(turn) = &thread.turn else {
            return Err(state_fail("museNoActiveTurn"));
        };
        turn.id.clone()
    };
    let input = muse_prompt(params.get("input").unwrap_or(&Value::Null)).await?;
    msp_command(shared, "turn/steer", json!({"sessionId": thread_id, "expectedTurnId": turn_id, "input": input}), None, 1).await?;
    Ok(json!({"turn": {"id": turn_id, "status": "inProgress"}, "turnId": turn_id}))
}

async fn turn_interrupt(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let turn_id = {
        let guard = state.lock().await;
        match guard.threads.get(&thread_id) {
            None => return Err(state_fail("museUnknownSession")),
            Some(thread) => thread.turn.as_ref().map(|turn| turn.id.clone()),
        }
    };
    if let Some(turn_id) = turn_id {
        msp_command(shared, "turn/interrupt", json!({"sessionId": thread_id, "turnId": turn_id}), None, 1).await?;
    }
    Ok(json!({}))
}

async fn model_list(shared: &Shared) -> Result<Value, Failure> {
    let result = msp_request(shared, "model/list", Some(json!({}))).await?;
    let provider_id = result.get("providerId").and_then(|v| v.as_str()).unwrap_or_default();
    let models = result.get("models").and_then(|v| v.as_array()).ok_or_else(|| state_fail("museInvalidProtocol"))?;
    let mut data: Vec<Value> = Vec::new();
    for row in models {
        let model_id = row.get("modelId").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?;
        let label = row.get("displayLabel").and_then(|v| v.as_str()).ok_or_else(|| state_fail("museInvalidProtocol"))?;
        let row_provider = row.get("providerId").and_then(|v| v.as_str()).unwrap_or_default();
        if row_provider != "meta" {
            continue;
        }
        let efforts: Vec<Value> = match row.get("variants") {
            Some(Value::Array(variants)) => variants.iter().filter_map(|v| v.as_str()).map(|effort| json!({"reasoningEffort": effort})).collect(),
            _ => ["low", "medium", "high", "xhigh", "max"].iter().map(|effort| json!({"reasoningEffort": effort})).collect(),
        };
        data.push(json!({
            "model": model_id,
            "displayName": label,
            "defaultReasoningEffort": row.get("defaultReasoningEffort").and_then(|v| v.as_str()).unwrap_or("high"),
            "supportedReasoningEfforts": efforts,
        }));
    }
    if provider_id != "meta" {
        return Err(state_fail("museUnexpectedProvider"));
    }
    Ok(json!({"data": data}))
}

async fn release_thread(shared: &Shared, state: &StateShared, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    {
        let guard = state.lock().await;
        match guard.threads.get(&thread_id) {
            None => return Ok(json!({})),
            Some(thread) if thread.turn.is_some() => return Err(state_fail("museBusy")),
            Some(_) => {}
        }
    }
    let timeout_ms = params.get("timeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000);
    match time::timeout(Duration::from_millis(timeout_ms), msp_request(shared, "view/unsubscribe", Some(json!({"sessionId": thread_id})))).await {
        Ok(Ok(_)) => {}
        Ok(Err(error)) => return Err(error),
        Err(_) => return Err(Failure { kind: "timeout".to_string(), message: "view/unsubscribe".to_string(), code: None, data_kind: None }),
    }
    let mut guard = state.lock().await;
    guard.threads.remove(&thread_id);
    Ok(json!({}))
}

async fn read_history_stream(shared: &Shared, state: &StateShared, out: &OutSender, params: Value) -> Result<Value, Failure> {
    let thread_id = params.get("threadId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let read_id = params.get("readId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let full = params.get("items").and_then(|v| v.as_str()) == Some("full");
    let secrets = secrets_snapshot(shared).await;
    let mut terminals: HashMap<String, String> = HashMap::new();
    let items = state_history(shared, &thread_id, Some(&mut terminals)).await?;
    let mut order: Vec<String> = Vec::new();
    let mut by_turn: HashMap<String, Vec<MuseItem>> = HashMap::new();
    for item in items {
        let Some(turn_id) = item.turn_id.clone() else { continue };
        if !by_turn.contains_key(&turn_id) {
            order.push(turn_id.clone());
        }
        by_turn.entry(turn_id).or_default().push(item);
    }
    for id in terminals.keys() {
        if !by_turn.contains_key(id) {
            order.push(id.clone());
            by_turn.insert(id.clone(), Vec::new());
        }
    }
    for turn_id in order.iter().rev() {
        {
            let guard = state.lock().await;
            if guard.cancelled_reads.contains(&read_id) {
                return Ok(json!({}));
            }
        }
        let turn_items = by_turn.get(turn_id).cloned().unwrap_or_default();
        let fragment_items: Vec<Value> = if full {
            turn_items.iter().map(|item| public_item(item, None, &secrets)).collect()
        } else {
            Vec::new()
        };
        let mut fragment = Map::new();
        fragment.insert("turnId".to_string(), Value::String(turn_id.clone()));
        if let Some(status) = terminals.get(turn_id) {
            fragment.insert("status".to_string(), Value::String(status.clone()));
        }
        fragment.insert("items".to_string(), Value::Array(fragment_items));
        fragment.insert("complete".to_string(), Value::Bool(true));
        emit_event(out, "historyFragment", json!({"readId": read_id, "fragment": Value::Object(fragment)})).await;
    }
    Ok(json!({}))
}

#[tokio::main(flavor = "multi_thread")]
async fn main() {
    let shared: Shared = Arc::new(Mutex::new(Core::new()));
    let state: StateShared = Arc::new(Mutex::new(State { threads: HashMap::new(), failed: false, cancelled_reads: HashSet::new() }));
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
            if handle_state_notification(&worker_shared, &worker_state, &worker_out, &method, params).await.is_err() {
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
        stop_child(&signal_shared, &signal_out, 5_000).await;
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
    stop_child(&shared, &out_tx, 5_000).await;
}
