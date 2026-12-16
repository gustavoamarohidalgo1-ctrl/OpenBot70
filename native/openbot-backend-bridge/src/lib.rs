mod acp_client;
mod acp_daemon_client;
mod agent_memory_planning;
mod agent_service;
mod agent_tasks;
mod boot_recovery;
mod browser_control_sessions;
mod claude_client;
mod codex_api_models;
mod context_compaction;
mod crm_source_sync;
mod crm_write;
mod delta_buffer;
mod duplication_gate;
mod idle_thread_pool;
mod instructions_changes;
mod local_mcp_bridge;
mod mailbox_delivery_gate;
mod mcp_handoff_log;
mod media_catalog;
mod memory_hold;
mod memory_review_cursors;
mod model_catalog;
mod pending_agent_sets;
mod pending_server_requests;
mod pi_client;
mod plan_continuation;
mod plan_updates;
mod provider_accounts;
mod provider_diagnostics;
mod provider_runtime;
mod provider_sign_in_waits;
mod routine_scheduler;
mod thread_items;
mod thread_lifecycle;
mod turn_context;
mod usage_limit_gate;
mod user_browsing_log;

use serde_json::Value;
use std::cell::Cell;
use std::ffi::{CStr, c_char};
use std::os::raw::c_int;
use std::panic::catch_unwind;

struct PendingReply {
    input: Vec<u8>,
    capacity: usize,
    answer: String,
}

thread_local! {
    static PENDING_REPLY: Cell<Option<PendingReply>> = const { Cell::new(None) };
}

fn run(request: Value) -> Result<Value, String> {
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    if op.starts_with("planContinuation.") {
        plan_continuation::run(request)
    } else if op.starts_with("providerAccounts.") {
        provider_accounts::run(request)
    } else if op.starts_with("providerRuntime.") {
        provider_runtime::run(request)
    } else if op.starts_with("profileSave.") || op.starts_with("sessionSettings.") {
        pending_agent_sets::run(request)
    } else if op.starts_with("pendingServerRequests.") {
        pending_server_requests::run(request)
    } else if op.starts_with("piClient.") || op.starts_with("piDaemonClient.") {
        pi_client::run(request)
    } else if op.starts_with("providerSignInWaits.") {
        provider_sign_in_waits::run(request)
    } else if op.starts_with("planUpdates.") {
        plan_updates::run(request)
    } else if op.starts_with("turnContext.") {
        turn_context::run(request)
    } else if op.starts_with("providerDiagnostics.") {
        provider_diagnostics::run(request)
    } else if op.starts_with("instructionsChanges.") {
        instructions_changes::run(request)
    } else if op.starts_with("memoryReviewCursors.") {
        memory_review_cursors::run(request)
    } else if op.starts_with("idleThreadPool.") {
        idle_thread_pool::run(request)
    } else if op.starts_with("mailboxDeliveryGate.") {
        mailbox_delivery_gate::run(request)
    } else if op.starts_with("duplicationGate.") {
        duplication_gate::run(request)
    } else if op.starts_with("acpClient.") {
        acp_client::run(request)
    } else if op.starts_with("acpDaemonClient.") {
        acp_daemon_client::run(request)
    } else if op.starts_with("mcpHandoffLog.") {
        mcp_handoff_log::run(request)
    } else if op.starts_with("claudeClient.") {
        claude_client::run(request)
    } else if op.starts_with("agentTasks.") {
        agent_tasks::run(request)
    } else if op.starts_with("agentMemoryPlanning.") {
        agent_memory_planning::run(request)
    } else if op.starts_with("agentService.") {
        agent_service::run(request)
    } else if op.starts_with("deltaBuffer.") {
        delta_buffer::run(request)
    } else if op.starts_with("threadLifecycle.") {
        thread_lifecycle::run(request)
    } else if op.starts_with("routineScheduler.") {
        routine_scheduler::run(request)
    } else if op.starts_with("localMcpBridge.") {
        local_mcp_bridge::run(request)
    } else if op.starts_with("modelCatalog.") {
        model_catalog::run(request)
    } else if op.starts_with("mediaCatalog.") {
        media_catalog::run(request)
    } else if op.starts_with("memoryHold.") {
        memory_hold::run(request)
    } else if op.starts_with("codexApiModels.") {
        codex_api_models::run(request)
    } else if op.starts_with("browserControlSessions.") {
        browser_control_sessions::run(request)
    } else if op.starts_with("crmWrite.") {
        crm_write::run(request)
    } else if op.starts_with("crmSourceSync.") {
        crm_source_sync::run(request)
    } else if op.starts_with("bootRecovery.") {
        boot_recovery::run(request)
    } else if op.starts_with("contextCompaction.") {
        context_compaction::run(request)
    } else if op.starts_with("userBrowsingLog.") {
        user_browsing_log::run(request)
    } else if op.starts_with("usageLimitGate.") {
        usage_limit_gate::run(request)
    } else if op.starts_with("threadItems.") {
        thread_items::run(request)
    } else {
        Err("invalidRequest".to_string())
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_backend_bridge_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
#[expect(
    clippy::missing_safety_doc,
    reason = "The safety contract is in native/README.md"
)]
pub unsafe extern "C" fn openbot_backend_bridge_next(
    request: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> c_int {
    if request.is_null() || out.is_null() || out_len == 0 {
        return -1;
    }
    let input = unsafe { CStr::from_ptr(request) };
    let caught = catch_unwind(|| -> Result<String, String> {
        if let Some(reply) = PENDING_REPLY.take()
            && out_len > reply.capacity
            && reply.input == input.to_bytes()
        {
            return Ok(reply.answer);
        }
        let text = input.to_str().map_err(|_| "invalidRequest".to_string())?;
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
        if out_len < 16 * 1024 * 1024 {
            PENDING_REPLY.set(Some(PendingReply {
                input: input.to_bytes().to_vec(),
                capacity: out_len,
                answer,
            }));
        }
        return 2;
    }
    let target = unsafe { std::slice::from_raw_parts_mut(out as *mut u8, out_len) };
    target[..bytes.len()].copy_from_slice(bytes);
    target[bytes.len()] = 0;
    0
}
