import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";

const root = resolve(import.meta.dir, "..");
const manifestPath = join(root, "native", "Cargo.toml");
const target = `${process.platform}-${process.arch}`;
const release = join(root, "native", "target", "release");
const output = join(root, "build", "native", target);

interface CargoTarget {
  readonly name: string;
  readonly kind: readonly string[];
}

interface CargoPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string | null;
  readonly manifest_path: string;
  readonly targets: readonly CargoTarget[];
}

interface CargoMetadata {
  readonly packages: readonly CargoPackage[];
}

interface LicenseEntry {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly files: readonly string[];
}

function artifactName(name: string): string {
  if (process.platform === "win32") return `${name}.exe`;
  return name;
}

function isMetadata(value: unknown): value is CargoMetadata {
  if (!isDynamicRecord(value) || !Array.isArray(value.packages)) return false;
  return value.packages.every(
    (item) =>
      isDynamicRecord(item) &&
      typeof item.name === "string" &&
      typeof item.version === "string" &&
      typeof item.manifest_path === "string" &&
      Array.isArray(item.targets) &&
      item.targets.every(
        (target) =>
          isDynamicRecord(target) &&
          typeof target.name === "string" &&
          Array.isArray(target.kind) &&
          target.kind.every((kind) => typeof kind === "string"),
      ),
  );
}

const libraryName =
  process.platform === "win32"
    ? "openbot_native.dll"
    : process.platform === "darwin"
      ? "libopenbot_native.dylib"
      : "libopenbot_native.so";
const routineScheduleLibraryName =
  process.platform === "win32"
    ? "openbot_routine_schedule.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_schedule.dylib"
      : "libopenbot_routine_schedule.so";
const routineQuietLibraryName =
  process.platform === "win32"
    ? "openbot_routine_quiet.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_quiet.dylib"
      : "libopenbot_routine_quiet.so";
const conversationMergeLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_merge.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_merge.dylib"
      : "libopenbot_conversation_merge.so";
const skillLoadsLibraryName =
  process.platform === "win32"
    ? "openbot_skill_loads.dll"
    : process.platform === "darwin"
      ? "libopenbot_skill_loads.dylib"
      : "libopenbot_skill_loads.so";
const instructionUpdatesLibraryName =
  process.platform === "win32"
    ? "openbot_instruction_updates.dll"
    : process.platform === "darwin"
      ? "libopenbot_instruction_updates.dylib"
      : "libopenbot_instruction_updates.so";
const toolDiscoveryLibraryName =
  process.platform === "win32"
    ? "openbot_tool_discovery.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_discovery.dylib"
      : "libopenbot_tool_discovery.so";
const historyFormatLibraryName =
  process.platform === "win32"
    ? "openbot_history_format.dll"
    : process.platform === "darwin"
      ? "libopenbot_history_format.dylib"
      : "libopenbot_history_format.so";
const personalityLibraryName =
  process.platform === "win32"
    ? "openbot_personality.dll"
    : process.platform === "darwin"
      ? "libopenbot_personality.dylib"
      : "libopenbot_personality.so";
const deliveryPromptsLibraryName =
  process.platform === "win32"
    ? "openbot_delivery_prompts.dll"
    : process.platform === "darwin"
      ? "libopenbot_delivery_prompts.dylib"
      : "libopenbot_delivery_prompts.so";
const automationLibraryName =
  process.platform === "win32"
    ? "openbot_automation.dll"
    : process.platform === "darwin"
      ? "libopenbot_automation.dylib"
      : "libopenbot_automation.so";
const turnLifecycleLibraryName =
  process.platform === "win32"
    ? "openbot_turn_lifecycle.dll"
    : process.platform === "darwin"
      ? "libopenbot_turn_lifecycle.dylib"
      : "libopenbot_turn_lifecycle.so";
const mcpMaskLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_mask.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_mask.dylib"
      : "libopenbot_mcp_mask.so";
const routineFlowGraphLibraryName =
  process.platform === "win32"
    ? "openbot_routine_flow_graph.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_flow_graph.dylib"
      : "libopenbot_routine_flow_graph.so";
const flatBackgroundLibraryName =
  process.platform === "win32"
    ? "openbot_flat_background.dll"
    : process.platform === "darwin"
      ? "libopenbot_flat_background.dylib"
      : "libopenbot_flat_background.so";
const githubMatchingLibraryName =
  process.platform === "win32"
    ? "openbot_github_matching.dll"
    : process.platform === "darwin"
      ? "libopenbot_github_matching.dylib"
      : "libopenbot_github_matching.so";
const planContinuationLibraryName =
  process.platform === "win32"
    ? "openbot_plan_continuation.dll"
    : process.platform === "darwin"
      ? "libopenbot_plan_continuation.dylib"
      : "libopenbot_plan_continuation.so";
const backendBridgeLibraryName =
  process.platform === "win32"
    ? "openbot_backend_bridge.dll"
    : process.platform === "darwin"
      ? "libopenbot_backend_bridge.dylib"
      : "libopenbot_backend_bridge.so";
const kimiUsageLibraryName =
  process.platform === "win32"
    ? "openbot_kimi_usage.dll"
    : process.platform === "darwin"
      ? "libopenbot_kimi_usage.dylib"
      : "libopenbot_kimi_usage.so";
const opencodeConfigLibraryName =
  process.platform === "win32"
    ? "openbot_opencode_config.dll"
    : process.platform === "darwin"
      ? "libopenbot_opencode_config.dylib"
      : "libopenbot_opencode_config.so";
const memoryReviewLibraryName =
  process.platform === "win32"
    ? "openbot_memory_review.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_review.dylib"
      : "libopenbot_memory_review.so";
const workspacePathsLibraryName =
  process.platform === "win32"
    ? "openbot_workspace_paths.dll"
    : process.platform === "darwin"
      ? "libopenbot_workspace_paths.dylib"
      : "libopenbot_workspace_paths.so";
const mcpMediaLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_media.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_media.dylib"
      : "libopenbot_mcp_media.so";
const opencodeDefaultsLibraryName =
  process.platform === "win32"
    ? "openbot_opencode_defaults.dll"
    : process.platform === "darwin"
      ? "libopenbot_opencode_defaults.dylib"
      : "libopenbot_opencode_defaults.so";
const browserElementPickerLibraryName =
  process.platform === "win32"
    ? "openbot_browser_element_picker.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_element_picker.dylib"
      : "libopenbot_browser_element_picker.so";
const webhookRoutineLibraryName =
  process.platform === "win32"
    ? "openbot_webhook_routine.dll"
    : process.platform === "darwin"
      ? "libopenbot_webhook_routine.dylib"
      : "libopenbot_webhook_routine.so";
const mcpOauthProxyLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_oauth_proxy.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_oauth_proxy.dylib"
      : "libopenbot_mcp_oauth_proxy.so";
const mcpProbeLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_probe.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_probe.dylib"
      : "libopenbot_mcp_probe.so";
const messagingHistoryStoreLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_history_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_history_store.dylib"
      : "libopenbot_messaging_history_store.so";
const copyBranchMessagesLibraryName =
  process.platform === "win32"
    ? "openbot_copy_branch_messages.dll"
    : process.platform === "darwin"
      ? "libopenbot_copy_branch_messages.dylib"
      : "libopenbot_copy_branch_messages.so";
const agentHistoryTransferLibraryName =
  process.platform === "win32"
    ? "openbot_agent_history_transfer.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_history_transfer.dylib"
      : "libopenbot_agent_history_transfer.so";
const teamChatStoreLibraryName =
  process.platform === "win32"
    ? "openbot_team_chat_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_team_chat_store.dylib"
      : "libopenbot_team_chat_store.so";
const customAcpAgentsLibraryName =
  process.platform === "win32"
    ? "openbot_custom_acp_agents.dll"
    : process.platform === "darwin"
      ? "libopenbot_custom_acp_agents.dylib"
      : "libopenbot_custom_acp_agents.so";
const acpFlavorOpencodeLibraryName =
  process.platform === "win32"
    ? "openbot_acp_flavor_opencode.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_flavor_opencode.dylib"
      : "libopenbot_acp_flavor_opencode.so";
const museProtocolLibraryName =
  process.platform === "win32"
    ? "openbot_muse_protocol.dll"
    : process.platform === "darwin"
      ? "libopenbot_muse_protocol.dylib"
      : "libopenbot_muse_protocol.so";
const threadItemsLibraryName =
  process.platform === "win32"
    ? "openbot_thread_items.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_items.dylib"
      : "libopenbot_thread_items.so";
const workflowRunStoreLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_run_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_run_store.dylib"
      : "libopenbot_workflow_run_store.so";
const modelToolsLibraryName =
  process.platform === "win32"
    ? "openbot_model_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_model_tools.dylib"
      : "libopenbot_model_tools.so";
const mcpToolsLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_tools.dylib"
      : "libopenbot_mcp_tools.so";
const channelHistoryLibraryName =
  process.platform === "win32"
    ? "openbot_channel_history.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_history.dylib"
      : "libopenbot_channel_history.so";
const clientBrowserToolsLibraryName =
  process.platform === "win32"
    ? "openbot_client_browser_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_client_browser_tools.dylib"
      : "libopenbot_client_browser_tools.so";
const browserFillFieldsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_fill_fields.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_fill_fields.dylib"
      : "libopenbot_browser_fill_fields.so";
const queueControlsLibraryName =
  process.platform === "win32"
    ? "openbot_queue_controls.dll"
    : process.platform === "darwin"
      ? "libopenbot_queue_controls.dylib"
      : "libopenbot_queue_controls.so";
const codexLoginLibraryName =
  process.platform === "win32"
    ? "openbot_codex_login.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_login.dylib"
      : "libopenbot_codex_login.so";
const acpConfigurationLibraryName =
  process.platform === "win32"
    ? "openbot_acp_configuration.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_configuration.dylib"
      : "libopenbot_acp_configuration.so";
const dashboardToolsLibraryName =
  process.platform === "win32"
    ? "openbot_dashboard_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_dashboard_tools.dylib"
      : "libopenbot_dashboard_tools.so";
const threadMessageFoldLibraryName =
  process.platform === "win32"
    ? "openbot_thread_message_fold.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_message_fold.dylib"
      : "libopenbot_thread_message_fold.so";
const conversationReadStateLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_read_state.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_read_state.dylib"
      : "libopenbot_conversation_read_state.so";
const routineResultStoreLibraryName =
  process.platform === "win32"
    ? "openbot_routine_result_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_result_store.dylib"
      : "libopenbot_routine_result_store.so";
const routineFlowStoreLibraryName =
  process.platform === "win32"
    ? "openbot_routine_flow_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_flow_store.dylib"
      : "libopenbot_routine_flow_store.so";
const agentWaitStoreLibraryName =
  process.platform === "win32"
    ? "openbot_agent_wait_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_wait_store.dylib"
      : "libopenbot_agent_wait_store.so";
const workflowGitHubStoreLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_github_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_github_store.dylib"
      : "libopenbot_workflow_github_store.so";
const webhookRouteStoreLibraryName =
  process.platform === "win32"
    ? "openbot_webhook_route_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_webhook_route_store.dylib"
      : "libopenbot_webhook_route_store.so";
const crmSourceStoreLibraryName =
  process.platform === "win32"
    ? "openbot_crm_source_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_crm_source_store.dylib"
      : "libopenbot_crm_source_store.so";
const routineStoreLibraryName =
  process.platform === "win32"
    ? "openbot_routine_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_store.dylib"
      : "libopenbot_routine_store.so";
const messagingStoreLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_store.dylib"
      : "libopenbot_messaging_store.so";
const agentMemoryStoreLibraryName =
  process.platform === "win32"
    ? "openbot_agent_memory_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_memory_store.dylib"
      : "libopenbot_agent_memory_store.so";
const memoryStoreLibraryName =
  process.platform === "win32"
    ? "openbot_memory_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_store.dylib"
      : "libopenbot_memory_store.so";
const providerAccountStoreLibraryName =
  process.platform === "win32"
    ? "openbot_provider_account_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_account_store.dylib"
      : "libopenbot_provider_account_store.so";
const agentThreadStoreLibraryName =
  process.platform === "win32"
    ? "openbot_agent_thread_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_thread_store.dylib"
      : "libopenbot_agent_thread_store.so";
const workflowStoreLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_store.dylib"
      : "libopenbot_workflow_store.so";
const channelStoreLibraryName =
  process.platform === "win32"
    ? "openbot_channel_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_store.dylib"
      : "libopenbot_channel_store.so";
const claudeHistoryLibraryName =
  process.platform === "win32"
    ? "openbot_claude_history.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_history.dylib"
      : "libopenbot_claude_history.so";
const threadEventCompactionLibraryName =
  process.platform === "win32"
    ? "openbot_thread_event_compaction.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_event_compaction.dylib"
      : "libopenbot_thread_event_compaction.so";
const mcpServerStoreLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_server_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_server_store.dylib"
      : "libopenbot_mcp_server_store.so";
const agentStoreLibraryName =
  process.platform === "win32"
    ? "openbot_agent_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_store.dylib"
      : "libopenbot_agent_store.so";
const protocolLibraryName =
  process.platform === "win32"
    ? "openbot_protocol.dll"
    : process.platform === "darwin"
      ? "libopenbot_protocol.dylib"
      : "libopenbot_protocol.so";
const acpFlavorLibraryName =
  process.platform === "win32"
    ? "openbot_acp_flavor.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_flavor.dylib"
      : "libopenbot_acp_flavor.so";
const conversationQueriesLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_queries.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_queries.dylib"
      : "libopenbot_conversation_queries.so";
const acpFlavorAntigravityLibraryName =
  process.platform === "win32"
    ? "openbot_acp_flavor_antigravity.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_flavor_antigravity.dylib"
      : "libopenbot_acp_flavor_antigravity.so";
const providerHistoryStoreLibraryName =
  process.platform === "win32"
    ? "openbot_provider_history_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_history_store.dylib"
      : "libopenbot_provider_history_store.so";
const agentTasksLibraryName =
  process.platform === "win32"
    ? "openbot_agent_tasks.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_tasks.dylib"
      : "libopenbot_agent_tasks.so";
const threadReplayLibraryName =
  process.platform === "win32"
    ? "openbot_thread_replay.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_replay.dylib"
      : "libopenbot_thread_replay.so";
const telegramUpdatesLibraryName =
  process.platform === "win32"
    ? "openbot_telegram_updates.dll"
    : process.platform === "darwin"
      ? "libopenbot_telegram_updates.dylib"
      : "libopenbot_telegram_updates.so";
const messagingHelpersLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_helpers.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_helpers.dylib"
      : "libopenbot_messaging_helpers.so";
const whatsappDriverLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_driver.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_driver.dylib"
      : "libopenbot_whatsapp_driver.so";
const providerSessionsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_session_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_session_store.dylib"
      : "libopenbot_provider_session_store.so";
const browserChallengeLibraryName =
  process.platform === "win32"
    ? "openbot_browser_challenge.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_challenge.dylib"
      : "libopenbot_browser_challenge.so";
const antigravityUsageLibraryName =
  process.platform === "win32"
    ? "openbot_antigravity_usage.dll"
    : process.platform === "darwin"
      ? "libopenbot_antigravity_usage.dylib"
      : "libopenbot_antigravity_usage.so";
const providerUsageParsersLibraryName =
  process.platform === "win32"
    ? "openbot_provider_usage_parsers.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_usage_parsers.dylib"
      : "libopenbot_provider_usage_parsers.so";
const customEndpointsLibraryName =
  process.platform === "win32"
    ? "openbot_custom_endpoints.dll"
    : process.platform === "darwin"
      ? "libopenbot_custom_endpoints.dylib"
      : "libopenbot_custom_endpoints.so";
const mcpStdioRelayLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_stdio_relay.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_stdio_relay.dylib"
      : "libopenbot_mcp_stdio_relay.so";
const browserNavigationLibraryName =
  process.platform === "win32"
    ? "openbot_browser_navigation.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_navigation.dylib"
      : "libopenbot_browser_navigation.so";
const browserElementNotesLibraryName =
  process.platform === "win32"
    ? "openbot_browser_element_notes.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_element_notes.dylib"
      : "libopenbot_browser_element_notes.so";
const workspaceSandboxLibraryName =
  process.platform === "win32"
    ? "openbot_workspace_sandbox.dll"
    : process.platform === "darwin"
      ? "libopenbot_workspace_sandbox.dylib"
      : "libopenbot_workspace_sandbox.so";
const workspaceInstructionsLibraryName =
  process.platform === "win32"
    ? "openbot_workspace_instructions.dll"
    : process.platform === "darwin"
      ? "libopenbot_workspace_instructions.dylib"
      : "libopenbot_workspace_instructions.so";
const browserPressGuardLibraryName =
  process.platform === "win32"
    ? "openbot_browser_press_guard.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_press_guard.dylib"
      : "libopenbot_browser_press_guard.so";
const slackWebApiLibraryName =
  process.platform === "win32"
    ? "openbot_slack_web_api.dll"
    : process.platform === "darwin"
      ? "libopenbot_slack_web_api.dylib"
      : "libopenbot_slack_web_api.so";
const providerTempLibraryName =
  process.platform === "win32"
    ? "openbot_provider_temp.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_temp.dylib"
      : "libopenbot_provider_temp.so";
const threadLifecycleLibraryName =
  process.platform === "win32"
    ? "openbot_thread_lifecycle.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_lifecycle.dylib"
      : "libopenbot_thread_lifecycle.so";
const localMcpBridgeLibraryName =
  process.platform === "win32"
    ? "openbot_local_mcp_bridge.dll"
    : process.platform === "darwin"
      ? "libopenbot_local_mcp_bridge.dylib"
      : "libopenbot_local_mcp_bridge.so";
const browserUnsentTextLibraryName =
  process.platform === "win32"
    ? "openbot_browser_unsent_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_unsent_text.dylib"
      : "libopenbot_browser_unsent_text.so";
const creditMediaLibraryName =
  process.platform === "win32"
    ? "openbot_credit_media.dll"
    : process.platform === "darwin"
      ? "libopenbot_credit_media.dylib"
      : "libopenbot_credit_media.so";
const higgsfieldMediaLibraryName =
  process.platform === "win32"
    ? "openbot_higgsfield_media.dll"
    : process.platform === "darwin"
      ? "libopenbot_higgsfield_media.dylib"
      : "libopenbot_higgsfield_media.so";
const sunraMediaLibraryName =
  process.platform === "win32"
    ? "openbot_sunra_media.dll"
    : process.platform === "darwin"
      ? "libopenbot_sunra_media.dylib"
      : "libopenbot_sunra_media.so";
const workflowWalkTextLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_walk_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_walk_text.dylib"
      : "libopenbot_workflow_walk_text.so";
const mediaCatalogLibraryName =
  process.platform === "win32"
    ? "openbot_media_catalog.dll"
    : process.platform === "darwin"
      ? "libopenbot_media_catalog.dylib"
      : "libopenbot_media_catalog.so";
const providerRuntimeLibraryName =
  process.platform === "win32"
    ? "openbot_provider_runtime.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_runtime.dylib"
      : "libopenbot_provider_runtime.so";
const mailboxStoreLibraryName =
  process.platform === "win32"
    ? "openbot_mailbox_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_mailbox_store.dylib"
      : "libopenbot_mailbox_store.so";
const attachmentFilesLibraryName =
  process.platform === "win32"
    ? "openbot_attachment_files.dll"
    : process.platform === "darwin"
      ? "libopenbot_attachment_files.dylib"
      : "libopenbot_attachment_files.so";
const databaseCoreLibraryName =
  process.platform === "win32"
    ? "openbot_database_core.dll"
    : process.platform === "darwin"
      ? "libopenbot_database_core.dylib"
      : "libopenbot_database_core.so";
const browserHostLibraryName =
  process.platform === "win32"
    ? "openbot_browser_host.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_host.dylib"
      : "libopenbot_browser_host.so";
const conversationWriterKeysLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_writer_keys.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_writer_keys.dylib"
      : "libopenbot_conversation_writer_keys.so";
const contextCompactionLibraryName =
  process.platform === "win32"
    ? "openbot_context_compaction.dll"
    : process.platform === "darwin"
      ? "libopenbot_context_compaction.dylib"
      : "libopenbot_context_compaction.so";
const browserCaptureLibraryName =
  process.platform === "win32"
    ? "openbot_browser_capture.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_capture.dylib"
      : "libopenbot_browser_capture.so";
const usageReportHelpersLibraryName =
  process.platform === "win32"
    ? "openbot_usage_report_helpers.dll"
    : process.platform === "darwin"
      ? "libopenbot_usage_report_helpers.dylib"
      : "libopenbot_usage_report_helpers.so";
const cliCodeLoginLibraryName =
  process.platform === "win32"
    ? "openbot_cli_code_login.dll"
    : process.platform === "darwin"
      ? "libopenbot_cli_code_login.dylib"
      : "libopenbot_cli_code_login.so";
const agentFoldersToolLibraryName =
  process.platform === "win32"
    ? "openbot_agent_folders_tool.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_folders_tool.dylib"
      : "libopenbot_agent_folders_tool.so";
const agentInterruptToolLibraryName =
  process.platform === "win32"
    ? "openbot_agent_interrupt_tool.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_interrupt_tool.dylib"
      : "libopenbot_agent_interrupt_tool.so";
const channelAgentToolsLibraryName =
  process.platform === "win32"
    ? "openbot_channel_agent_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_agent_tools.dylib"
      : "libopenbot_channel_agent_tools.so";
const browserScreenshotFileLibraryName =
  process.platform === "win32"
    ? "openbot_browser_screenshot_file.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_screenshot_file.dylib"
      : "libopenbot_browser_screenshot_file.so";
const conversationSearchWorkerLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_search_worker.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_search_worker.dylib"
      : "libopenbot_conversation_search_worker.so";
const attentionRegistryLibraryName =
  process.platform === "win32"
    ? "openbot_attention_registry.dll"
    : process.platform === "darwin"
      ? "libopenbot_attention_registry.dylib"
      : "libopenbot_attention_registry.so";
const drainSchedulerLibraryName =
  process.platform === "win32"
    ? "openbot_drain_scheduler.dll"
    : process.platform === "darwin"
      ? "libopenbot_drain_scheduler.dylib"
      : "libopenbot_drain_scheduler.so";
const mailboxSyncLibraryName =
  process.platform === "win32"
    ? "openbot_mailbox_sync.dll"
    : process.platform === "darwin"
      ? "libopenbot_mailbox_sync.dylib"
      : "libopenbot_mailbox_sync.so";
const conversationRuntimeLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_runtime.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_runtime.dylib"
      : "libopenbot_conversation_runtime.so";
const avatarFileLibraryName =
  process.platform === "win32"
    ? "openbot_avatar_file.dll"
    : process.platform === "darwin"
      ? "libopenbot_avatar_file.dylib"
      : "libopenbot_avatar_file.so";
const bootRecoveryLibraryName =
  process.platform === "win32"
    ? "openbot_boot_recovery.dll"
    : process.platform === "darwin"
      ? "libopenbot_boot_recovery.dylib"
      : "libopenbot_boot_recovery.so";
const browserUploadsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_uploads.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_uploads.dylib"
      : "libopenbot_browser_uploads.so";
const browserCdpSnapshotLibraryName =
  process.platform === "win32"
    ? "openbot_browser_cdp_snapshot.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_cdp_snapshot.dylib"
      : "libopenbot_browser_cdp_snapshot.so";
const pathContainmentLibraryName =
  process.platform === "win32"
    ? "openbot_path_containment.dll"
    : process.platform === "darwin"
      ? "libopenbot_path_containment.dylib"
      : "libopenbot_path_containment.so";
const piMcpNamesLibraryName =
  process.platform === "win32"
    ? "openbot_pi_mcp_names.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_mcp_names.dylib"
      : "libopenbot_pi_mcp_names.so";
const nearPaymentMessageLibraryName =
  process.platform === "win32"
    ? "openbot_near_payment_message.dll"
    : process.platform === "darwin"
      ? "libopenbot_near_payment_message.dylib"
      : "libopenbot_near_payment_message.so";
const telegramLinkLibraryName =
  process.platform === "win32"
    ? "openbot_telegram_link.dll"
    : process.platform === "darwin"
      ? "libopenbot_telegram_link.dylib"
      : "libopenbot_telegram_link.so";
const realtimeLimitLibraryName =
  process.platform === "win32"
    ? "openbot_realtime_limit.dll"
    : process.platform === "darwin"
      ? "libopenbot_realtime_limit.dylib"
      : "libopenbot_realtime_limit.so";
const textFunctionsLibraryName =
  process.platform === "win32"
    ? "openbot_text_functions.dll"
    : process.platform === "darwin"
      ? "libopenbot_text_functions.dylib"
      : "libopenbot_text_functions.so";
const cursorProjectSlugLibraryName =
  process.platform === "win32"
    ? "openbot_cursor_project_slug.dll"
    : process.platform === "darwin"
      ? "libopenbot_cursor_project_slug.dylib"
      : "libopenbot_cursor_project_slug.so";
const githubActionsLibraryName =
  process.platform === "win32"
    ? "openbot_github_actions.dll"
    : process.platform === "darwin"
      ? "libopenbot_github_actions.dylib"
      : "libopenbot_github_actions.so";
const approvalAutomationLibraryName =
  process.platform === "win32"
    ? "openbot_approval_automation.dll"
    : process.platform === "darwin"
      ? "libopenbot_approval_automation.dylib"
      : "libopenbot_approval_automation.so";
const tlsCertificateErrorsLibraryName =
  process.platform === "win32"
    ? "openbot_tls_certificate_errors.dll"
    : process.platform === "darwin"
      ? "libopenbot_tls_certificate_errors.dylib"
      : "libopenbot_tls_certificate_errors.so";
const stableThreadIdLibraryName =
  process.platform === "win32"
    ? "openbot_stable_thread_id.dll"
    : process.platform === "darwin"
      ? "libopenbot_stable_thread_id.dylib"
      : "libopenbot_stable_thread_id.so";
const piWindowsShellLibraryName =
  process.platform === "win32"
    ? "openbot_pi_windows_shell.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_windows_shell.dylib"
      : "libopenbot_pi_windows_shell.so";
const browserStepLibraryName =
  process.platform === "win32"
    ? "openbot_browser_step.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_step.dylib"
      : "libopenbot_browser_step.so";
const claudeStoredSignInLibraryName =
  process.platform === "win32"
    ? "openbot_claude_stored_sign_in.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_stored_sign_in.dylib"
      : "libopenbot_claude_stored_sign_in.so";
const claudeWorkspaceSandboxLibraryName =
  process.platform === "win32"
    ? "openbot_claude_workspace_sandbox.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_workspace_sandbox.dylib"
      : "libopenbot_claude_workspace_sandbox.so";
const browserHostTabLibraryName =
  process.platform === "win32"
    ? "openbot_browser_host_tab.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_host_tab.dylib"
      : "libopenbot_browser_host_tab.so";
const walCheckpointerLibraryName =
  process.platform === "win32"
    ? "openbot_wal_checkpointer.dll"
    : process.platform === "darwin"
      ? "libopenbot_wal_checkpointer.dylib"
      : "libopenbot_wal_checkpointer.so";
const modelCatalogLibraryName =
  process.platform === "win32"
    ? "openbot_model_catalog.dll"
    : process.platform === "darwin"
      ? "libopenbot_model_catalog.dylib"
      : "libopenbot_model_catalog.so";
const screenCaptureLibraryName =
  process.platform === "win32"
    ? "openbot_screen_capture.dll"
    : process.platform === "darwin"
      ? "libopenbot_screen_capture.dylib"
      : "libopenbot_screen_capture.so";
const databaseCheckWorkerLibraryName =
  process.platform === "win32"
    ? "openbot_database_check_worker.dll"
    : process.platform === "darwin"
      ? "libopenbot_database_check_worker.dylib"
      : "libopenbot_database_check_worker.so";
const browserUserClickLibraryName =
  process.platform === "win32"
    ? "openbot_browser_user_click.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_user_click.dylib"
      : "libopenbot_browser_user_click.so";
const piKeyProvidersLibraryName =
  process.platform === "win32"
    ? "openbot_pi_key_providers.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_key_providers.dylib"
      : "libopenbot_pi_key_providers.so";
const kimiSignInCheckLibraryName =
  process.platform === "win32"
    ? "openbot_kimi_sign_in_check.dll"
    : process.platform === "darwin"
      ? "libopenbot_kimi_sign_in_check.dylib"
      : "libopenbot_kimi_sign_in_check.so";
const providerTerminalLoginLibraryName =
  process.platform === "win32"
    ? "openbot_provider_terminal_login.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_terminal_login.dylib"
      : "libopenbot_provider_terminal_login.so";
const profileCreationRecoveryLibraryName =
  process.platform === "win32"
    ? "openbot_profile_creation_recovery.dll"
    : process.platform === "darwin"
      ? "libopenbot_profile_creation_recovery.dylib"
      : "libopenbot_profile_creation_recovery.so";
const piMcpStartFailuresLibraryName =
  process.platform === "win32"
    ? "openbot_pi_mcp_start_failures.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_mcp_start_failures.dylib"
      : "libopenbot_pi_mcp_start_failures.so";
const browserDiagnosticsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_diagnostics.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_diagnostics.dylib"
      : "libopenbot_browser_diagnostics.so";
const windowsProcessTreeLibraryName =
  process.platform === "win32"
    ? "openbot_windows_process_tree.dll"
    : process.platform === "darwin"
      ? "libopenbot_windows_process_tree.dylib"
      : "libopenbot_windows_process_tree.so";
const providerProcessGroupLibraryName =
  process.platform === "win32"
    ? "openbot_provider_process_group.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_process_group.dylib"
      : "libopenbot_provider_process_group.so";
const stepLabelsPathLibraryName =
  process.platform === "win32"
    ? "openbot_step_labels_path.dll"
    : process.platform === "darwin"
      ? "libopenbot_step_labels_path.dylib"
      : "libopenbot_step_labels_path.so";
const browserPolicyUrlLibraryName =
  process.platform === "win32"
    ? "openbot_browser_policy_url.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_policy_url.dylib"
      : "libopenbot_browser_policy_url.so";
const browserStateUrlLibraryName =
  process.platform === "win32"
    ? "openbot_browser_state_url.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_state_url.dylib"
      : "libopenbot_browser_state_url.so";
const cursorMcpDisabledLibraryName =
  process.platform === "win32"
    ? "openbot_cursor_mcp_disabled.dll"
    : process.platform === "darwin"
      ? "libopenbot_cursor_mcp_disabled.dylib"
      : "libopenbot_cursor_mcp_disabled.so";
const websiteUrlLibraryName =
  process.platform === "win32"
    ? "openbot_website_url.dll"
    : process.platform === "darwin"
      ? "libopenbot_website_url.dylib"
      : "libopenbot_website_url.so";
const threadFileHistoryPathsLibraryName =
  process.platform === "win32"
    ? "openbot_thread_file_history_paths.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_file_history_paths.dylib"
      : "libopenbot_thread_file_history_paths.so";
const museLoginLibraryName =
  process.platform === "win32"
    ? "openbot_muse_login.dll"
    : process.platform === "darwin"
      ? "libopenbot_muse_login.dylib"
      : "libopenbot_muse_login.so";
const toolCatalogDiscoveryLibraryName =
  process.platform === "win32"
    ? "openbot_tool_catalog_discovery.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_catalog_discovery.dylib"
      : "libopenbot_tool_catalog_discovery.so";
const providerAccountsDefaultLibraryName =
  process.platform === "win32"
    ? "openbot_provider_accounts_default.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_accounts_default.dylib"
      : "libopenbot_provider_accounts_default.so";
const leadingThoughtSplitLibraryName =
  process.platform === "win32"
    ? "openbot_leading_thought_split.dll"
    : process.platform === "darwin"
      ? "libopenbot_leading_thought_split.dylib"
      : "libopenbot_leading_thought_split.so";
const browserTabDialogLibraryName =
  process.platform === "win32"
    ? "openbot_browser_tab_dialog.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_tab_dialog.dylib"
      : "libopenbot_browser_tab_dialog.so";
const claudeTurnStartedLibraryName =
  process.platform === "win32"
    ? "openbot_claude_turn_started.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_turn_started.dylib"
      : "libopenbot_claude_turn_started.so";
const modelTextCutLibraryName =
  process.platform === "win32"
    ? "openbot_model_text_cut.dll"
    : process.platform === "darwin"
      ? "libopenbot_model_text_cut.dylib"
      : "libopenbot_model_text_cut.so";
const canvasAspectsLibraryName =
  process.platform === "win32"
    ? "openbot_canvas_aspects.dll"
    : process.platform === "darwin"
      ? "libopenbot_canvas_aspects.dylib"
      : "libopenbot_canvas_aspects.so";
const quietTeammateTurnLibraryName =
  process.platform === "win32"
    ? "openbot_quiet_teammate_turn.dll"
    : process.platform === "darwin"
      ? "libopenbot_quiet_teammate_turn.dylib"
      : "libopenbot_quiet_teammate_turn.so";
const earlierPlanLibraryName =
  process.platform === "win32"
    ? "openbot_earlier_plan.dll"
    : process.platform === "darwin"
      ? "libopenbot_earlier_plan.dylib"
      : "libopenbot_earlier_plan.so";
const browserCurrentImageLibraryName =
  process.platform === "win32"
    ? "openbot_browser_current_image.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_current_image.dylib"
      : "libopenbot_browser_current_image.so";
const visibleToolsChoiceLibraryName =
  process.platform === "win32"
    ? "openbot_visible_tools_choice.dll"
    : process.platform === "darwin"
      ? "libopenbot_visible_tools_choice.dylib"
      : "libopenbot_visible_tools_choice.so";
const browserRemainingTimeLibraryName =
  process.platform === "win32"
    ? "openbot_browser_remaining_time.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_remaining_time.dylib"
      : "libopenbot_browser_remaining_time.so";
const providerTimeoutCheckLibraryName =
  process.platform === "win32"
    ? "openbot_provider_timeout_check.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_timeout_check.dylib"
      : "libopenbot_provider_timeout_check.so";
const routineToolResultLibraryName =
  process.platform === "win32"
    ? "openbot_routine_tool_result.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_tool_result.dylib"
      : "libopenbot_routine_tool_result.so";
const mcpMaskHoldbackLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_mask_holdback.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_mask_holdback.dylib"
      : "libopenbot_mcp_mask_holdback.so";
const historyUnknownReferenceLibraryName =
  process.platform === "win32"
    ? "openbot_history_unknown_reference.dll"
    : process.platform === "darwin"
      ? "libopenbot_history_unknown_reference.dylib"
      : "libopenbot_history_unknown_reference.so";
const cliVersionCompareLibraryName =
  process.platform === "win32"
    ? "openbot_cli_version_compare.dll"
    : process.platform === "darwin"
      ? "libopenbot_cli_version_compare.dylib"
      : "libopenbot_cli_version_compare.so";
const notConnectedLibraryName =
  process.platform === "win32"
    ? "openbot_not_connected.dll"
    : process.platform === "darwin"
      ? "libopenbot_not_connected.dylib"
      : "libopenbot_not_connected.so";
const toolFailureModeLibraryName =
  process.platform === "win32"
    ? "openbot_tool_failure_mode.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_failure_mode.dylib"
      : "libopenbot_tool_failure_mode.so";
const transcriptParentLibraryName =
  process.platform === "win32"
    ? "openbot_transcript_parent.dll"
    : process.platform === "darwin"
      ? "libopenbot_transcript_parent.dylib"
      : "libopenbot_transcript_parent.so";
const stepAnswerMergeLibraryName =
  process.platform === "win32"
    ? "openbot_step_answer_merge.dll"
    : process.platform === "darwin"
      ? "libopenbot_step_answer_merge.dylib"
      : "libopenbot_step_answer_merge.so";
const opencodeDefaultsEnvLibraryName =
  process.platform === "win32"
    ? "openbot_opencode_defaults_env.dll"
    : process.platform === "darwin"
      ? "libopenbot_opencode_defaults_env.dylib"
      : "libopenbot_opencode_defaults_env.so";
const handoffPageStepLibraryName =
  process.platform === "win32"
    ? "openbot_handoff_page_step.dll"
    : process.platform === "darwin"
      ? "libopenbot_handoff_page_step.dylib"
      : "libopenbot_handoff_page_step.so";
const socksStepLibraryName =
  process.platform === "win32"
    ? "openbot_socks_step.dll"
    : process.platform === "darwin"
      ? "libopenbot_socks_step.dylib"
      : "libopenbot_socks_step.so";
const hookAskReasonLibraryName =
  process.platform === "win32"
    ? "openbot_hook_ask_reason.dll"
    : process.platform === "darwin"
      ? "libopenbot_hook_ask_reason.dylib"
      : "libopenbot_hook_ask_reason.so";
const higgsfieldValuesLibraryName =
  process.platform === "win32"
    ? "openbot_higgsfield_values.dll"
    : process.platform === "darwin"
      ? "libopenbot_higgsfield_values.dylib"
      : "libopenbot_higgsfield_values.so";
const browserViewportLibraryName =
  process.platform === "win32"
    ? "openbot_browser_viewport.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_viewport.dylib"
      : "libopenbot_browser_viewport.so";
const programClassifyLibraryName =
  process.platform === "win32"
    ? "openbot_program_classify.dll"
    : process.platform === "darwin"
      ? "libopenbot_program_classify.dylib"
      : "libopenbot_program_classify.so";
const resultPartsLibraryName =
  process.platform === "win32"
    ? "openbot_result_parts.dll"
    : process.platform === "darwin"
      ? "libopenbot_result_parts.dylib"
      : "libopenbot_result_parts.so";
const providerLabelsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_labels.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_labels.dylib"
      : "libopenbot_provider_labels.so";
const shellCommandParseLibraryName =
  process.platform === "win32"
    ? "openbot_shell_command_parse.dll"
    : process.platform === "darwin"
      ? "libopenbot_shell_command_parse.dylib"
      : "libopenbot_shell_command_parse.so";
const messageRecipientsLibraryName =
  process.platform === "win32"
    ? "openbot_message_recipients.dll"
    : process.platform === "darwin"
      ? "libopenbot_message_recipients.dylib"
      : "libopenbot_message_recipients.so";
const toolActivityKindLibraryName =
  process.platform === "win32"
    ? "openbot_tool_activity_kind.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_activity_kind.dylib"
      : "libopenbot_tool_activity_kind.so";
const languageCodesExpandLibraryName =
  process.platform === "win32"
    ? "openbot_language_codes_expand.dll"
    : process.platform === "darwin"
      ? "libopenbot_language_codes_expand.dylib"
      : "libopenbot_language_codes_expand.so";
const catalogNamesLibraryName =
  process.platform === "win32"
    ? "openbot_catalog_names.dll"
    : process.platform === "darwin"
      ? "libopenbot_catalog_names.dylib"
      : "libopenbot_catalog_names.so";
const wordSplitLibraryName =
  process.platform === "win32"
    ? "openbot_word_split.dll"
    : process.platform === "darwin"
      ? "libopenbot_word_split.dylib"
      : "libopenbot_word_split.so";
const stepAnswerGapLibraryName =
  process.platform === "win32"
    ? "openbot_step_answer_gap.dll"
    : process.platform === "darwin"
      ? "libopenbot_step_answer_gap.dylib"
      : "libopenbot_step_answer_gap.so";
const questionPromptTextLibraryName =
  process.platform === "win32"
    ? "openbot_question_prompt_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_question_prompt_text.dylib"
      : "libopenbot_question_prompt_text.so";
const mcpElicitationLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_elicitation.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_elicitation.dylib"
      : "libopenbot_mcp_elicitation.so";
const generatedMediaNamesLibraryName =
  process.platform === "win32"
    ? "openbot_generated_media_names.dll"
    : process.platform === "darwin"
      ? "libopenbot_generated_media_names.dylib"
      : "libopenbot_generated_media_names.so";
const promptQuestionsProblemLibraryName =
  process.platform === "win32"
    ? "openbot_prompt_questions_problem.dll"
    : process.platform === "darwin"
      ? "libopenbot_prompt_questions_problem.dylib"
      : "libopenbot_prompt_questions_problem.so";
const promptResolutionLibraryName =
  process.platform === "win32"
    ? "openbot_prompt_resolution.dll"
    : process.platform === "darwin"
      ? "libopenbot_prompt_resolution.dylib"
      : "libopenbot_prompt_resolution.so";
const dynamicPromptResultLibraryName =
  process.platform === "win32"
    ? "openbot_dynamic_prompt_result.dll"
    : process.platform === "darwin"
      ? "libopenbot_dynamic_prompt_result.dylib"
      : "libopenbot_dynamic_prompt_result.so";
const elicitationFieldOutcomeLibraryName =
  process.platform === "win32"
    ? "openbot_elicitation_field_outcome.dll"
    : process.platform === "darwin"
      ? "libopenbot_elicitation_field_outcome.dylib"
      : "libopenbot_elicitation_field_outcome.so";
const detachedPromptResultLibraryName =
  process.platform === "win32"
    ? "openbot_detached_prompt_result.dll"
    : process.platform === "darwin"
      ? "libopenbot_detached_prompt_result.dylib"
      : "libopenbot_detached_prompt_result.so";
const lateAnswerTextLibraryName =
  process.platform === "win32"
    ? "openbot_late_answer_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_late_answer_text.dylib"
      : "libopenbot_late_answer_text.so";
const toolProgressKindLibraryName =
  process.platform === "win32"
    ? "openbot_tool_progress_kind.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_progress_kind.dylib"
      : "libopenbot_tool_progress_kind.so";
const givenAnswersOrderLibraryName =
  process.platform === "win32"
    ? "openbot_given_answers_order.dll"
    : process.platform === "darwin"
      ? "libopenbot_given_answers_order.dylib"
      : "libopenbot_given_answers_order.so";
const templateValuesMergeLibraryName =
  process.platform === "win32"
    ? "openbot_template_values_merge.dll"
    : process.platform === "darwin"
      ? "libopenbot_template_values_merge.dylib"
      : "libopenbot_template_values_merge.so";
const readableInputsLibraryName =
  process.platform === "win32"
    ? "openbot_readable_inputs.dll"
    : process.platform === "darwin"
      ? "libopenbot_readable_inputs.dylib"
      : "libopenbot_readable_inputs.so";
const reownTabLibraryName =
  process.platform === "win32"
    ? "openbot_reown_tab.dll"
    : process.platform === "darwin"
      ? "libopenbot_reown_tab.dylib"
      : "libopenbot_reown_tab.so";
const toolTraceDetailLibraryName =
  process.platform === "win32"
    ? "openbot_tool_trace_detail.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_trace_detail.dylib"
      : "libopenbot_tool_trace_detail.so";
const optionChoiceLibraryName =
  process.platform === "win32"
    ? "openbot_option_choice.dll"
    : process.platform === "darwin"
      ? "libopenbot_option_choice.dylib"
      : "libopenbot_option_choice.so";
const modeInputsLibraryName =
  process.platform === "win32"
    ? "openbot_mode_inputs.dll"
    : process.platform === "darwin"
      ? "libopenbot_mode_inputs.dylib"
      : "libopenbot_mode_inputs.so";
const answerSchemaLibraryName =
  process.platform === "win32"
    ? "openbot_answer_schema.dll"
    : process.platform === "darwin"
      ? "libopenbot_answer_schema.dylib"
      : "libopenbot_answer_schema.so";
const elicitationOptionsLibraryName =
  process.platform === "win32"
    ? "openbot_elicitation_options.dll"
    : process.platform === "darwin"
      ? "libopenbot_elicitation_options.dylib"
      : "libopenbot_elicitation_options.so";
const elicitationConsentQuestionLibraryName =
  process.platform === "win32"
    ? "openbot_elicitation_consent_question.dll"
    : process.platform === "darwin"
      ? "libopenbot_elicitation_consent_question.dylib"
      : "libopenbot_elicitation_consent_question.so";
const mcpSignInPageLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_sign_in_page.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_sign_in_page.dylib"
      : "libopenbot_mcp_sign_in_page.so";
const elicitationFieldQuestionsLibraryName =
  process.platform === "win32"
    ? "openbot_elicitation_field_questions.dll"
    : process.platform === "darwin"
      ? "libopenbot_elicitation_field_questions.dylib"
      : "libopenbot_elicitation_field_questions.so";
const clientCommandLibraryName =
  process.platform === "win32"
    ? "openbot_client_command.dll"
    : process.platform === "darwin"
      ? "libopenbot_client_command.dylib"
      : "libopenbot_client_command.so";
const providerRefusalKindLibraryName =
  process.platform === "win32"
    ? "openbot_provider_refusal_kind.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_refusal_kind.dylib"
      : "libopenbot_provider_refusal_kind.so";
const seatbeltProfileLibraryName =
  process.platform === "win32"
    ? "openbot_seatbelt_profile.dll"
    : process.platform === "darwin"
      ? "libopenbot_seatbelt_profile.dylib"
      : "libopenbot_seatbelt_profile.so";
const userFramedTeammateLibraryName =
  process.platform === "win32"
    ? "openbot_user_framed_teammate.dll"
    : process.platform === "darwin"
      ? "libopenbot_user_framed_teammate.dylib"
      : "libopenbot_user_framed_teammate.so";
const answerChangedPayloadLibraryName =
  process.platform === "win32"
    ? "openbot_answer_changed_payload.dll"
    : process.platform === "darwin"
      ? "libopenbot_answer_changed_payload.dylib"
      : "libopenbot_answer_changed_payload.so";
const repairFieldsLibraryName =
  process.platform === "win32"
    ? "openbot_repair_fields.dll"
    : process.platform === "darwin"
      ? "libopenbot_repair_fields.dylib"
      : "libopenbot_repair_fields.so";
const scanStatementLibraryName =
  process.platform === "win32"
    ? "openbot_scan_statement.dll"
    : process.platform === "darwin"
      ? "libopenbot_scan_statement.dylib"
      : "libopenbot_scan_statement.so";
const layoutNodesLibraryName =
  process.platform === "win32"
    ? "openbot_layout_nodes.dll"
    : process.platform === "darwin"
      ? "libopenbot_layout_nodes.dylib"
      : "libopenbot_layout_nodes.so";
const messagingPromptTextLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_prompt_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_prompt_text.dylib"
      : "libopenbot_messaging_prompt_text.so";
const historyStateRowsLibraryName =
  process.platform === "win32"
    ? "openbot_history_state_rows.dll"
    : process.platform === "darwin"
      ? "libopenbot_history_state_rows.dylib"
      : "libopenbot_history_state_rows.so";
const providerHistoryPageLibraryName =
  process.platform === "win32"
    ? "openbot_provider_history_page.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_history_page.dylib"
      : "libopenbot_provider_history_page.so";
const conversationPruneLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_prune.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_prune.dylib"
      : "libopenbot_conversation_prune.so";
const turnLifecycleStateLibraryName =
  process.platform === "win32"
    ? "openbot_turn_lifecycle_state.dll"
    : process.platform === "darwin"
      ? "libopenbot_turn_lifecycle_state.dylib"
      : "libopenbot_turn_lifecycle_state.so";
const channelCaptureMessageLibraryName =
  process.platform === "win32"
    ? "openbot_channel_capture_message.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_capture_message.dylib"
      : "libopenbot_channel_capture_message.so";
const historyReplayItemsLibraryName =
  process.platform === "win32"
    ? "openbot_history_replay_items.dll"
    : process.platform === "darwin"
      ? "libopenbot_history_replay_items.dylib"
      : "libopenbot_history_replay_items.so";
const workflowKnownFieldsLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_known_fields.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_known_fields.dylib"
      : "libopenbot_workflow_known_fields.so";
const threadLifecycleParamsLibraryName =
  process.platform === "win32"
    ? "openbot_thread_lifecycle_params.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_lifecycle_params.dylib"
      : "libopenbot_thread_lifecycle_params.so";
const agentTablesSqlLibraryName =
  process.platform === "win32"
    ? "openbot_agent_tables_sql.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_tables_sql.dylib"
      : "libopenbot_agent_tables_sql.so";
const githubFrameLibraryName =
  process.platform === "win32"
    ? "openbot_github_frame.dll"
    : process.platform === "darwin"
      ? "libopenbot_github_frame.dylib"
      : "libopenbot_github_frame.so";
const agentRoutinePublicLibraryName =
  process.platform === "win32"
    ? "openbot_agent_routine_public.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_routine_public.dylib"
      : "libopenbot_agent_routine_public.so";
const memoryReviewPlanLibraryName =
  process.platform === "win32"
    ? "openbot_memory_review_plan.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_review_plan.dylib"
      : "libopenbot_memory_review_plan.so";
const crmProposedChangeLibraryName =
  process.platform === "win32"
    ? "openbot_crm_proposed_change.dll"
    : process.platform === "darwin"
      ? "libopenbot_crm_proposed_change.dylib"
      : "libopenbot_crm_proposed_change.so";
const instructionsResultLibraryName =
  process.platform === "win32"
    ? "openbot_instructions_result.dll"
    : process.platform === "darwin"
      ? "libopenbot_instructions_result.dylib"
      : "libopenbot_instructions_result.so";
const mailboxStatementsLibraryName =
  process.platform === "win32"
    ? "openbot_mailbox_statements.dll"
    : process.platform === "darwin"
      ? "libopenbot_mailbox_statements.dylib"
      : "libopenbot_mailbox_statements.so";
const foldClaudeSubagentLibraryName =
  process.platform === "win32"
    ? "openbot_fold_claude_subagent.dll"
    : process.platform === "darwin"
      ? "libopenbot_fold_claude_subagent.dylib"
      : "libopenbot_fold_claude_subagent.so";
const nextActionsLibraryName =
  process.platform === "win32"
    ? "openbot_next_actions.dll"
    : process.platform === "darwin"
      ? "libopenbot_next_actions.dylib"
      : "libopenbot_next_actions.so";
const usageReportAggregateLibraryName =
  process.platform === "win32"
    ? "openbot_usage_report_aggregate.dll"
    : process.platform === "darwin"
      ? "libopenbot_usage_report_aggregate.dylib"
      : "libopenbot_usage_report_aggregate.so";
const reconcileClaudeHistoryLibraryName =
  process.platform === "win32"
    ? "openbot_reconcile_claude_history.dll"
    : process.platform === "darwin"
      ? "libopenbot_reconcile_claude_history.dylib"
      : "libopenbot_reconcile_claude_history.so";
const providerUsageActionsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_usage_actions.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_usage_actions.dylib"
      : "libopenbot_provider_usage_actions.so";
const clearFlatBackgroundLibraryName =
  process.platform === "win32"
    ? "openbot_clear_flat_background.dll"
    : process.platform === "darwin"
      ? "libopenbot_clear_flat_background.dylib"
      : "libopenbot_clear_flat_background.so";
const domQuietScriptLibraryName =
  process.platform === "win32"
    ? "openbot_dom_quiet_script.dll"
    : process.platform === "darwin"
      ? "libopenbot_dom_quiet_script.dylib"
      : "libopenbot_dom_quiet_script.so";
const slackInboundMessageLibraryName =
  process.platform === "win32"
    ? "openbot_slack_inbound_message.dll"
    : process.platform === "darwin"
      ? "libopenbot_slack_inbound_message.dylib"
      : "libopenbot_slack_inbound_message.so";
const refusedKindLibraryName =
  process.platform === "win32"
    ? "openbot_refused_kind.dll"
    : process.platform === "darwin"
      ? "libopenbot_refused_kind.dylib"
      : "libopenbot_refused_kind.so";
const refusalReasonLibraryName =
  process.platform === "win32"
    ? "openbot_refusal_reason.dll"
    : process.platform === "darwin"
      ? "libopenbot_refusal_reason.dylib"
      : "libopenbot_refusal_reason.so";
const browserInputActionLibraryName =
  process.platform === "win32"
    ? "openbot_browser_input_action.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_input_action.dylib"
      : "libopenbot_browser_input_action.so";
const channelDraftLibraryName =
  process.platform === "win32"
    ? "openbot_channel_draft.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_draft.dylib"
      : "libopenbot_channel_draft.so";
const requestedBackupModelsLibraryName =
  process.platform === "win32"
    ? "openbot_requested_backup_models.dll"
    : process.platform === "darwin"
      ? "libopenbot_requested_backup_models.dylib"
      : "libopenbot_requested_backup_models.so";
const boundedConversationSnapshotLibraryName =
  process.platform === "win32"
    ? "openbot_bounded_conversation_snapshot.dll"
    : process.platform === "darwin"
      ? "libopenbot_bounded_conversation_snapshot.dylib"
      : "libopenbot_bounded_conversation_snapshot.so";
const fitRuntimeSnapshotLibraryName =
  process.platform === "win32"
    ? "openbot_fit_runtime_snapshot.dll"
    : process.platform === "darwin"
      ? "libopenbot_fit_runtime_snapshot.dylib"
      : "libopenbot_fit_runtime_snapshot.so";
const attentionQueueBuildLibraryName =
  process.platform === "win32"
    ? "openbot_attention_queue_build.dll"
    : process.platform === "darwin"
      ? "libopenbot_attention_queue_build.dylib"
      : "libopenbot_attention_queue_build.so";
const loopbackHostLibraryName =
  process.platform === "win32"
    ? "openbot_loopback_host.dll"
    : process.platform === "darwin"
      ? "libopenbot_loopback_host.dylib"
      : "libopenbot_loopback_host.so";
const browserButtonMaskLibraryName =
  process.platform === "win32"
    ? "openbot_browser_button_mask.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_button_mask.dylib"
      : "libopenbot_browser_button_mask.so";
const damagedDatabaseCodeLibraryName =
  process.platform === "win32"
    ? "openbot_damaged_database_code.dll"
    : process.platform === "darwin"
      ? "libopenbot_damaged_database_code.dylib"
      : "libopenbot_damaged_database_code.so";
const providerCheckTimeoutLibraryName =
  process.platform === "win32"
    ? "openbot_provider_check_timeout.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_check_timeout.dylib"
      : "libopenbot_provider_check_timeout.so";
const quietRoutineRunLibraryName =
  process.platform === "win32"
    ? "openbot_quiet_routine_run.dll"
    : process.platform === "darwin"
      ? "libopenbot_quiet_routine_run.dylib"
      : "libopenbot_quiet_routine_run.so";
const webhookReceiptCutoffLibraryName =
  process.platform === "win32"
    ? "openbot_webhook_receipt_cutoff.dll"
    : process.platform === "darwin"
      ? "libopenbot_webhook_receipt_cutoff.dylib"
      : "libopenbot_webhook_receipt_cutoff.so";
const resultTextLibraryName =
  process.platform === "win32"
    ? "openbot_result_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_result_text.dylib"
      : "libopenbot_result_text.so";
const channelResultIdLibraryName =
  process.platform === "win32"
    ? "openbot_channel_result_id.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_result_id.dylib"
      : "libopenbot_channel_result_id.so";
const acpAgentCheckLibraryName =
  process.platform === "win32"
    ? "openbot_acp_agent_check.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_agent_check.dylib"
      : "libopenbot_acp_agent_check.so";
const appServerClientLibraryName =
  process.platform === "win32"
    ? "openbot_app_server_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_app_server_client.dylib"
      : "libopenbot_app_server_client.so";
const grokClientLibraryName =
  process.platform === "win32"
    ? "openbot_grok_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_grok_client.dylib"
      : "libopenbot_grok_client.so";
const museDaemonClientLibraryName =
  process.platform === "win32"
    ? "openbot_muse_daemon_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_muse_daemon_client.dylib"
      : "libopenbot_muse_daemon_client.so";
const providerHistoryImportLibraryName =
  process.platform === "win32"
    ? "openbot_provider_history_import.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_history_import.dylib"
      : "libopenbot_provider_history_import.so";
const workflowFoldersStoreLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_folders_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_folders_store.dylib"
      : "libopenbot_workflow_folders_store.so";
const agentServiceLibraryName =
  process.platform === "win32"
    ? "openbot_agent_service.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_service.dylib"
      : "libopenbot_agent_service.so";
const piCustomEndpointsLibraryName =
  process.platform === "win32"
    ? "openbot_pi_custom_endpoints.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_custom_endpoints.dylib"
      : "libopenbot_pi_custom_endpoints.so";
const toolRouterLibraryName =
  process.platform === "win32"
    ? "openbot_tool_router.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_router.dylib"
      : "libopenbot_tool_router.so";
const channelImagesLibraryName =
  process.platform === "win32"
    ? "openbot_channel_images.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_images.dylib"
      : "libopenbot_channel_images.so";
const cliLauncherLibraryName =
  process.platform === "win32"
    ? "openbot_cli_launcher.dll"
    : process.platform === "darwin"
      ? "libopenbot_cli_launcher.dylib"
      : "libopenbot_cli_launcher.so";
const channelServiceLibraryName =
  process.platform === "win32"
    ? "openbot_channel_service.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_service.dylib"
      : "libopenbot_channel_service.so";
const acpDaemonClientLibraryName =
  process.platform === "win32"
    ? "openbot_acp_daemon_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_daemon_client.dylib"
      : "libopenbot_acp_daemon_client.so";
const piClientLibraryName =
  process.platform === "win32"
    ? "openbot_pi_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_client.dylib"
      : "libopenbot_pi_client.so";
const warmGenerationsLibraryName =
  process.platform === "win32"
    ? "openbot_warm_generations.dll"
    : process.platform === "darwin"
      ? "libopenbot_warm_generations.dylib"
      : "libopenbot_warm_generations.so";
const claudeDaemonClientLibraryName =
  process.platform === "win32"
    ? "openbot_claude_daemon_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_daemon_client.dylib"
      : "libopenbot_claude_daemon_client.so";
const agentRosterLibraryName =
  process.platform === "win32"
    ? "openbot_agent_roster.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_roster.dylib"
      : "libopenbot_agent_roster.so";
const conversationReadStoreLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_read_store.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_read_store.dylib"
      : "libopenbot_conversation_read_store.so";
const messagingServiceLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_service.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_service.dylib"
      : "libopenbot_messaging_service.so";
const imageGenRuntimeLibraryName =
  process.platform === "win32"
    ? "openbot_image_gen_runtime.dll"
    : process.platform === "darwin"
      ? "libopenbot_image_gen_runtime.dylib"
      : "libopenbot_image_gen_runtime.so";
const messagingThreadsLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_threads.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_threads.dylib"
      : "libopenbot_messaging_threads.so";
const cliLoginFlowLibraryName =
  process.platform === "win32"
    ? "openbot_cli_login_flow.dll"
    : process.platform === "darwin"
      ? "libopenbot_cli_login_flow.dylib"
      : "libopenbot_cli_login_flow.so";
const pendingServerRequestsLibraryName =
  process.platform === "win32"
    ? "openbot_pending_server_requests.dll"
    : process.platform === "darwin"
      ? "libopenbot_pending_server_requests.dylib"
      : "libopenbot_pending_server_requests.so";
const deltaBufferLibraryName =
  process.platform === "win32"
    ? "openbot_delta_buffer.dll"
    : process.platform === "darwin"
      ? "libopenbot_delta_buffer.dylib"
      : "libopenbot_delta_buffer.so";
const museClientLibraryName =
  process.platform === "win32"
    ? "openbot_muse_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_muse_client.dylib"
      : "libopenbot_muse_client.so";
const agentDatabaseSupervisorLibraryName =
  process.platform === "win32"
    ? "openbot_agent_database_supervisor.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_database_supervisor.dylib"
      : "libopenbot_agent_database_supervisor.so";
const usageLimitGateLibraryName =
  process.platform === "win32"
    ? "openbot_usage_limit_gate.dll"
    : process.platform === "darwin"
      ? "libopenbot_usage_limit_gate.dylib"
      : "libopenbot_usage_limit_gate.so";
const mcpGatewayLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_gateway.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_gateway.dylib"
      : "libopenbot_mcp_gateway.so";
const instructionsDaemonLibraryName =
  process.platform === "win32"
    ? "openbot_instructions_daemon.dll"
    : process.platform === "darwin"
      ? "libopenbot_instructions_daemon.dylib"
      : "libopenbot_instructions_daemon.so";
const providerAccountsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_accounts.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_accounts.dylib"
      : "libopenbot_provider_accounts.so";
const userFilesBytesLibraryName =
  process.platform === "win32"
    ? "openbot_user_files_bytes.dll"
    : process.platform === "darwin"
      ? "libopenbot_user_files_bytes.dylib"
      : "libopenbot_user_files_bytes.so";
const piRpcLibraryName =
  process.platform === "win32"
    ? "openbot_pi_rpc.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_rpc.dylib"
      : "libopenbot_pi_rpc.so";
const perfProbeLibraryName =
  process.platform === "win32"
    ? "openbot_perf_probe.dll"
    : process.platform === "darwin"
      ? "libopenbot_perf_probe.dylib"
      : "libopenbot_perf_probe.so";
const browserConsentLibraryName =
  process.platform === "win32"
    ? "openbot_browser_consent.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_consent.dylib"
      : "libopenbot_browser_consent.so";
const acpConnectionLibraryName =
  process.platform === "win32"
    ? "openbot_acp_connection.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_connection.dylib"
      : "libopenbot_acp_connection.so";
const agentApiKeysLibraryName =
  process.platform === "win32"
    ? "openbot_agent_api_keys.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_api_keys.dylib"
      : "libopenbot_agent_api_keys.so";
const browserScriptLibraryName =
  process.platform === "win32"
    ? "openbot_browser_script.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_script.dylib"
      : "libopenbot_browser_script.so";
const clientBrowserCallLibraryName =
  process.platform === "win32"
    ? "openbot_client_browser_call.dll"
    : process.platform === "darwin"
      ? "libopenbot_client_browser_call.dylib"
      : "libopenbot_client_browser_call.so";
const acpSignInLibraryName =
  process.platform === "win32"
    ? "openbot_acp_sign_in.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_sign_in.dylib"
      : "libopenbot_acp_sign_in.so";
const canConfineProcessesLibraryName =
  process.platform === "win32"
    ? "openbot_can_confine_processes.dll"
    : process.platform === "darwin"
      ? "libopenbot_can_confine_processes.dylib"
      : "libopenbot_can_confine_processes.so";
const browserToolTimeoutLibraryName =
  process.platform === "win32"
    ? "openbot_browser_tool_timeout.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_tool_timeout.dylib"
      : "libopenbot_browser_tool_timeout.so";
const keptQuietAnswerLibraryName =
  process.platform === "win32"
    ? "openbot_kept_quiet_answer.dll"
    : process.platform === "darwin"
      ? "libopenbot_kept_quiet_answer.dylib"
      : "libopenbot_kept_quiet_answer.so";
const grokHomeLibraryName =
  process.platform === "win32"
    ? "openbot_grok_home.dll"
    : process.platform === "darwin"
      ? "libopenbot_grok_home.dylib"
      : "libopenbot_grok_home.so";
const opencodeModelFallbackLibraryName =
  process.platform === "win32"
    ? "openbot_opencode_model_fallback.dll"
    : process.platform === "darwin"
      ? "libopenbot_opencode_model_fallback.dylib"
      : "libopenbot_opencode_model_fallback.so";
const imageSizeMemoryLibraryName =
  process.platform === "win32"
    ? "openbot_image_size_memory.dll"
    : process.platform === "darwin"
      ? "libopenbot_image_size_memory.dylib"
      : "libopenbot_image_size_memory.so";
const coalescedStepLibraryName =
  process.platform === "win32"
    ? "openbot_coalesced_step.dll"
    : process.platform === "darwin"
      ? "libopenbot_coalesced_step.dylib"
      : "libopenbot_coalesced_step.so";
const walCheckpointDueLibraryName =
  process.platform === "win32"
    ? "openbot_wal_checkpoint_due.dll"
    : process.platform === "darwin"
      ? "libopenbot_wal_checkpoint_due.dylib"
      : "libopenbot_wal_checkpoint_due.so";
const workflowLayoutLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_layout.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_layout.dylib"
      : "libopenbot_workflow_layout.so";
const claudeHelpersLibraryName =
  process.platform === "win32"
    ? "openbot_claude_helpers.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_helpers.dylib"
      : "libopenbot_claude_helpers.so";
const acpHelpersLibraryName =
  process.platform === "win32"
    ? "openbot_acp_helpers.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_helpers.dylib"
      : "libopenbot_acp_helpers.so";
const claudeWeeklyLibraryName =
  process.platform === "win32"
    ? "openbot_claude_weekly.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_weekly.dylib"
      : "libopenbot_claude_weekly.so";
const workflowScheduleRecordLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_schedule_record.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_schedule_record.dylib"
      : "libopenbot_workflow_schedule_record.so";
const tokenizeSqlLibraryName =
  process.platform === "win32"
    ? "openbot_tokenize_sql.dll"
    : process.platform === "darwin"
      ? "libopenbot_tokenize_sql.dylib"
      : "libopenbot_tokenize_sql.so";
const museStateErrorLibraryName =
  process.platform === "win32"
    ? "openbot_muse_state_error.dll"
    : process.platform === "darwin"
      ? "libopenbot_muse_state_error.dylib"
      : "libopenbot_muse_state_error.so";
const domQuietLibraryName =
  process.platform === "win32"
    ? "openbot_dom_quiet.dll"
    : process.platform === "darwin"
      ? "libopenbot_dom_quiet.dylib"
      : "libopenbot_dom_quiet.so";
const conversationSnapshotsLibraryName =
  process.platform === "win32"
    ? "openbot_conversation_snapshots.dll"
    : process.platform === "darwin"
      ? "libopenbot_conversation_snapshots.dylib"
      : "libopenbot_conversation_snapshots.so";
const channelGraphLibraryName =
  process.platform === "win32"
    ? "openbot_channel_graph.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_graph.dylib"
      : "libopenbot_channel_graph.so";
const browserActionsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_actions.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_actions.dylib"
      : "libopenbot_browser_actions.so";
const browserProxyParseLibraryName =
  process.platform === "win32"
    ? "openbot_browser_proxy_parse.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_proxy_parse.dylib"
      : "libopenbot_browser_proxy_parse.so";
const workflowActionsLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_actions.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_actions.dylib"
      : "libopenbot_workflow_actions.so";
const crmStripeLibraryName =
  process.platform === "win32"
    ? "openbot_crm_stripe.dll"
    : process.platform === "darwin"
      ? "libopenbot_crm_stripe.dylib"
      : "libopenbot_crm_stripe.so";
const migrationHarnessLibraryName =
  process.platform === "win32"
    ? "openbot_migration_harness.dll"
    : process.platform === "darwin"
      ? "libopenbot_migration_harness.dylib"
      : "libopenbot_migration_harness.so";
const antigravityKeyLibraryName =
  process.platform === "win32"
    ? "openbot_antigravity_key.dll"
    : process.platform === "darwin"
      ? "libopenbot_antigravity_key.dylib"
      : "libopenbot_antigravity_key.so";
const opencodeWindowsShellLibraryName =
  process.platform === "win32"
    ? "openbot_opencode_windows_shell.dll"
    : process.platform === "darwin"
      ? "libopenbot_opencode_windows_shell.dylib"
      : "libopenbot_opencode_windows_shell.so";
const piEndpointsLibraryName =
  process.platform === "win32"
    ? "openbot_pi_endpoints.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_endpoints.dylib"
      : "libopenbot_pi_endpoints.so";
const crmDecodeLibraryName =
  process.platform === "win32"
    ? "openbot_crm_decode.dll"
    : process.platform === "darwin"
      ? "libopenbot_crm_decode.dylib"
      : "libopenbot_crm_decode.so";
const codexDaemonLibraryName =
  process.platform === "win32"
    ? "openbot_codex_daemon.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_daemon.dylib"
      : "libopenbot_codex_daemon.so";
const browserCdpInputLibraryName =
  process.platform === "win32"
    ? "openbot_browser_cdp_input.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_cdp_input.dylib"
      : "libopenbot_browser_cdp_input.so";
const mcpOauthProviderLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_oauth_provider.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_oauth_provider.dylib"
      : "libopenbot_mcp_oauth_provider.so";
const providerDriversLibraryName =
  process.platform === "win32"
    ? "openbot_provider_drivers.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_drivers.dylib"
      : "libopenbot_provider_drivers.so";
const databaseSchemaLibraryName =
  process.platform === "win32"
    ? "openbot_database_schema.dll"
    : process.platform === "darwin"
      ? "libopenbot_database_schema.dylib"
      : "libopenbot_database_schema.so";
const piRefusalLibraryName =
  process.platform === "win32"
    ? "openbot_pi_refusal.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_refusal.dylib"
      : "libopenbot_pi_refusal.so";
const promptCacheEnvLibraryName =
  process.platform === "win32"
    ? "openbot_prompt_cache_env.dll"
    : process.platform === "darwin"
      ? "libopenbot_prompt_cache_env.dylib"
      : "libopenbot_prompt_cache_env.so";
const workflowScheduleOutputLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_schedule_output.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_schedule_output.dylib"
      : "libopenbot_workflow_schedule_output.so";
const whatsappArchiveLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_archive.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_archive.dylib"
      : "libopenbot_whatsapp_archive.so";
const filteredRecentLibraryName =
  process.platform === "win32"
    ? "openbot_filtered_recent.dll"
    : process.platform === "darwin"
      ? "libopenbot_filtered_recent.dylib"
      : "libopenbot_filtered_recent.so";
const attachmentLineLibraryName =
  process.platform === "win32"
    ? "openbot_attachment_line.dll"
    : process.platform === "darwin"
      ? "libopenbot_attachment_line.dylib"
      : "libopenbot_attachment_line.so";
const homeDirectoriesLibraryName =
  process.platform === "win32"
    ? "openbot_home_directories.dll"
    : process.platform === "darwin"
      ? "libopenbot_home_directories.dylib"
      : "libopenbot_home_directories.so";
const cliVersionGatesLibraryName =
  process.platform === "win32"
    ? "openbot_cli_version_gates.dll"
    : process.platform === "darwin"
      ? "libopenbot_cli_version_gates.dylib"
      : "libopenbot_cli_version_gates.so";
const storageFailureLibraryName =
  process.platform === "win32"
    ? "openbot_storage_failure.dll"
    : process.platform === "darwin"
      ? "libopenbot_storage_failure.dylib"
      : "libopenbot_storage_failure.so";
const githubObjectKeyLibraryName =
  process.platform === "win32"
    ? "openbot_github_object_key.dll"
    : process.platform === "darwin"
      ? "libopenbot_github_object_key.dylib"
      : "libopenbot_github_object_key.so";
const clearedOpencodeKeyLibraryName =
  process.platform === "win32"
    ? "openbot_cleared_opencode_key.dll"
    : process.platform === "darwin"
      ? "libopenbot_cleared_opencode_key.dylib"
      : "libopenbot_cleared_opencode_key.so";
const webProtocolLibraryName =
  process.platform === "win32"
    ? "openbot_web_protocol.dll"
    : process.platform === "darwin"
      ? "libopenbot_web_protocol.dylib"
      : "libopenbot_web_protocol.so";
const claudePlanKeepLibraryName =
  process.platform === "win32"
    ? "openbot_claude_plan_keep.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_plan_keep.dylib"
      : "libopenbot_claude_plan_keep.so";
const retiredSessionHistoryLibraryName =
  process.platform === "win32"
    ? "openbot_retired_session_history.dll"
    : process.platform === "darwin"
      ? "libopenbot_retired_session_history.dylib"
      : "libopenbot_retired_session_history.so";
const beforeDeadlineLibraryName =
  process.platform === "win32"
    ? "openbot_before_deadline.dll"
    : process.platform === "darwin"
      ? "libopenbot_before_deadline.dylib"
      : "libopenbot_before_deadline.so";
const inheritedProfileLibraryName =
  process.platform === "win32"
    ? "openbot_inherited_profile.dll"
    : process.platform === "darwin"
      ? "libopenbot_inherited_profile.dylib"
      : "libopenbot_inherited_profile.so";
const noticeEventsLibraryName =
  process.platform === "win32"
    ? "openbot_notice_events.dll"
    : process.platform === "darwin"
      ? "libopenbot_notice_events.dylib"
      : "libopenbot_notice_events.so";
const piServerKeysLibraryName =
  process.platform === "win32"
    ? "openbot_pi_server_keys.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_server_keys.dylib"
      : "libopenbot_pi_server_keys.so";
const workflowAccessBuildersLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_access_builders.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_access_builders.dylib"
      : "libopenbot_workflow_access_builders.so";
const standingProfileLibraryName =
  process.platform === "win32"
    ? "openbot_standing_profile.dll"
    : process.platform === "darwin"
      ? "libopenbot_standing_profile.dylib"
      : "libopenbot_standing_profile.so";
const stoppedConnectionTextLibraryName =
  process.platform === "win32"
    ? "openbot_stopped_connection_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_stopped_connection_text.dylib"
      : "libopenbot_stopped_connection_text.so";
const networkFailureLibraryName =
  process.platform === "win32"
    ? "openbot_network_failure.dll"
    : process.platform === "darwin"
      ? "libopenbot_network_failure.dylib"
      : "libopenbot_network_failure.so";
const codexModelsUrlLibraryName =
  process.platform === "win32"
    ? "openbot_codex_models_url.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_models_url.dylib"
      : "libopenbot_codex_models_url.so";
const claudeExcludedMessageLibraryName =
  process.platform === "win32"
    ? "openbot_claude_excluded_message.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_excluded_message.dylib"
      : "libopenbot_claude_excluded_message.so";
const duplicationVisibleLibraryName =
  process.platform === "win32"
    ? "openbot_duplication_visible.dll"
    : process.platform === "darwin"
      ? "libopenbot_duplication_visible.dylib"
      : "libopenbot_duplication_visible.so";
const liveVoiceClassifyLibraryName =
  process.platform === "win32"
    ? "openbot_live_voice_classify.dll"
    : process.platform === "darwin"
      ? "libopenbot_live_voice_classify.dylib"
      : "libopenbot_live_voice_classify.so";
const runnableChoiceLibraryName =
  process.platform === "win32"
    ? "openbot_runnable_choice.dll"
    : process.platform === "darwin"
      ? "libopenbot_runnable_choice.dylib"
      : "libopenbot_runnable_choice.so";
const generatedMediaLibraryName =
  process.platform === "win32"
    ? "openbot_generated_media.dll"
    : process.platform === "darwin"
      ? "libopenbot_generated_media.dylib"
      : "libopenbot_generated_media.so";
const workflowProviderLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_provider.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_provider.dylib"
      : "libopenbot_workflow_provider.so";
const quietPredicatesLibraryName =
  process.platform === "win32"
    ? "openbot_quiet_predicates.dll"
    : process.platform === "darwin"
      ? "libopenbot_quiet_predicates.dylib"
      : "libopenbot_quiet_predicates.so";
const whatsappMentionsLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_mentions.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_mentions.dylib"
      : "libopenbot_whatsapp_mentions.so";
const messagingPromptBuilderLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_prompt_builder.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_prompt_builder.dylib"
      : "libopenbot_messaging_prompt_builder.so";
const chatFailureReasonLibraryName =
  process.platform === "win32"
    ? "openbot_chat_failure_reason.dll"
    : process.platform === "darwin"
      ? "libopenbot_chat_failure_reason.dylib"
      : "libopenbot_chat_failure_reason.so";
const clientTabsLibraryName =
  process.platform === "win32"
    ? "openbot_client_tabs.dll"
    : process.platform === "darwin"
      ? "libopenbot_client_tabs.dylib"
      : "libopenbot_client_tabs.so";
const claudeTerminalToolsLibraryName =
  process.platform === "win32"
    ? "openbot_claude_terminal_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_terminal_tools.dylib"
      : "libopenbot_claude_terminal_tools.so";
const jsonlLibraryName =
  process.platform === "win32"
    ? "openbot_jsonl.dll"
    : process.platform === "darwin"
      ? "libopenbot_jsonl.dylib"
      : "libopenbot_jsonl.so";
const finishCheckLibraryName =
  process.platform === "win32"
    ? "openbot_finish_check.dll"
    : process.platform === "darwin"
      ? "libopenbot_finish_check.dylib"
      : "libopenbot_finish_check.so";
const stepLabelsLibraryName =
  process.platform === "win32"
    ? "openbot_step_labels.dll"
    : process.platform === "darwin"
      ? "libopenbot_step_labels.dylib"
      : "libopenbot_step_labels.so";
const promptsLibraryName =
  process.platform === "win32"
    ? "openbot_prompts.dll"
    : process.platform === "darwin"
      ? "libopenbot_prompts.dylib"
      : "libopenbot_prompts.so";
const usagePricingLibraryName =
  process.platform === "win32"
    ? "openbot_usage_pricing.dll"
    : process.platform === "darwin"
      ? "libopenbot_usage_pricing.dylib"
      : "libopenbot_usage_pricing.so";
const replyMaskLibraryName =
  process.platform === "win32"
    ? "openbot_reply_mask.dll"
    : process.platform === "darwin"
      ? "libopenbot_reply_mask.dylib"
      : "libopenbot_reply_mask.so";
const modelTextLibraryName =
  process.platform === "win32"
    ? "openbot_model_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_model_text.dylib"
      : "libopenbot_model_text.so";
const networkAddressLibraryName =
  process.platform === "win32"
    ? "openbot_network_address.dll"
    : process.platform === "darwin"
      ? "libopenbot_network_address.dylib"
      : "libopenbot_network_address.so";
const stderrDiagnosticsLibraryName =
  process.platform === "win32"
    ? "openbot_stderr_diagnostics.dll"
    : process.platform === "darwin"
      ? "libopenbot_stderr_diagnostics.dylib"
      : "libopenbot_stderr_diagnostics.so";
const leadingThoughtLibraryName =
  process.platform === "win32"
    ? "openbot_leading_thought.dll"
    : process.platform === "darwin"
      ? "libopenbot_leading_thought.dylib"
      : "libopenbot_leading_thought.so";
const claudeContextLibraryName =
  process.platform === "win32"
    ? "openbot_claude_context.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_context.dylib"
      : "libopenbot_claude_context.so";
const providerDiagnosticsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_diagnostics.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_diagnostics.dylib"
      : "libopenbot_provider_diagnostics.so";
const imageGenerationLibraryName =
  process.platform === "win32"
    ? "openbot_image_generation.dll"
    : process.platform === "darwin"
      ? "libopenbot_image_generation.dylib"
      : "libopenbot_image_generation.so";
const providerStatusLibraryName =
  process.platform === "win32"
    ? "openbot_provider_status.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_status.dylib"
      : "libopenbot_provider_status.so";
const sessionSettingsLibraryName =
  process.platform === "win32"
    ? "openbot_session_settings.dll"
    : process.platform === "darwin"
      ? "libopenbot_session_settings.dylib"
      : "libopenbot_session_settings.so";
const homeSkillsLibraryName =
  process.platform === "win32"
    ? "openbot_home_skills.dll"
    : process.platform === "darwin"
      ? "libopenbot_home_skills.dylib"
      : "libopenbot_home_skills.so";
const mcpShapesLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_shapes.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_shapes.dylib"
      : "libopenbot_mcp_shapes.so";
const threadFilesLibraryName =
  process.platform === "win32"
    ? "openbot_thread_files.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_files.dylib"
      : "libopenbot_thread_files.so";
const schemaTypedLibraryName =
  process.platform === "win32"
    ? "openbot_schema_typed.dll"
    : process.platform === "darwin"
      ? "libopenbot_schema_typed.dylib"
      : "libopenbot_schema_typed.so";
const advertisedSchemaLibraryName =
  process.platform === "win32"
    ? "openbot_advertised_schema.dll"
    : process.platform === "darwin"
      ? "libopenbot_advertised_schema.dylib"
      : "libopenbot_advertised_schema.so";
const passwordVaultLibraryName =
  process.platform === "win32"
    ? "openbot_password_vault.dll"
    : process.platform === "darwin"
      ? "libopenbot_password_vault.dylib"
      : "libopenbot_password_vault.so";
const answerFilesLibraryName =
  process.platform === "win32"
    ? "openbot_answer_files.dll"
    : process.platform === "darwin"
      ? "libopenbot_answer_files.dylib"
      : "libopenbot_answer_files.so";
const codexPromptSettingsLibraryName =
  process.platform === "win32"
    ? "openbot_codex_prompt_settings.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_prompt_settings.dylib"
      : "libopenbot_codex_prompt_settings.so";
const cliShapesLibraryName =
  process.platform === "win32"
    ? "openbot_cli_shapes.dll"
    : process.platform === "darwin"
      ? "libopenbot_cli_shapes.dylib"
      : "libopenbot_cli_shapes.so";
const unknownAgentLibraryName =
  process.platform === "win32"
    ? "openbot_unknown_agent.dll"
    : process.platform === "darwin"
      ? "libopenbot_unknown_agent.dylib"
      : "libopenbot_unknown_agent.so";
const planApprovalLibraryName =
  process.platform === "win32"
    ? "openbot_plan_approval.dll"
    : process.platform === "darwin"
      ? "libopenbot_plan_approval.dylib"
      : "libopenbot_plan_approval.so";
const memoryChangesLibraryName =
  process.platform === "win32"
    ? "openbot_memory_changes.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_changes.dylib"
      : "libopenbot_memory_changes.so";
const structuredOutputLibraryName =
  process.platform === "win32"
    ? "openbot_structured_output.dll"
    : process.platform === "darwin"
      ? "libopenbot_structured_output.dylib"
      : "libopenbot_structured_output.so";
const backgroundModelLibraryName =
  process.platform === "win32"
    ? "openbot_background_model.dll"
    : process.platform === "darwin"
      ? "libopenbot_background_model.dylib"
      : "libopenbot_background_model.so";
const planUpdatesLibraryName =
  process.platform === "win32"
    ? "openbot_plan_updates.dll"
    : process.platform === "darwin"
      ? "libopenbot_plan_updates.dylib"
      : "libopenbot_plan_updates.so";
const browserCdpValuesLibraryName =
  process.platform === "win32"
    ? "openbot_browser_cdp_values.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_cdp_values.dylib"
      : "libopenbot_browser_cdp_values.so";
const sideQuestionLibraryName =
  process.platform === "win32"
    ? "openbot_side_question.dll"
    : process.platform === "darwin"
      ? "libopenbot_side_question.dylib"
      : "libopenbot_side_question.so";
const encodedModelIdLibraryName =
  process.platform === "win32"
    ? "openbot_encoded_model_id.dll"
    : process.platform === "darwin"
      ? "libopenbot_encoded_model_id.dylib"
      : "libopenbot_encoded_model_id.so";
const toolCallIdempotencyLibraryName =
  process.platform === "win32"
    ? "openbot_tool_call_idempotency.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_call_idempotency.dylib"
      : "libopenbot_tool_call_idempotency.so";
const browserIdentityLibraryName =
  process.platform === "win32"
    ? "openbot_browser_identity.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_identity.dylib"
      : "libopenbot_browser_identity.so";
const browserSessionCookiesLibraryName =
  process.platform === "win32"
    ? "openbot_browser_session_cookies.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_session_cookies.dylib"
      : "libopenbot_browser_session_cookies.so";
const workflowErrorsLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_errors.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_errors.dylib"
      : "libopenbot_workflow_errors.so";
const messageRunIdsLibraryName =
  process.platform === "win32"
    ? "openbot_message_run_ids.dll"
    : process.platform === "darwin"
      ? "libopenbot_message_run_ids.dylib"
      : "libopenbot_message_run_ids.so";
const handoffStepsLibraryName =
  process.platform === "win32"
    ? "openbot_handoff_steps.dll"
    : process.platform === "darwin"
      ? "libopenbot_handoff_steps.dylib"
      : "libopenbot_handoff_steps.so";
const skillLearningLibraryName =
  process.platform === "win32"
    ? "openbot_skill_learning.dll"
    : process.platform === "darwin"
      ? "libopenbot_skill_learning.dylib"
      : "libopenbot_skill_learning.so";
const browserShortcutsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_shortcuts.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_shortcuts.dylib"
      : "libopenbot_browser_shortcuts.so";
const acpAgentCommandLibraryName =
  process.platform === "win32"
    ? "openbot_acp_agent_command.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_agent_command.dylib"
      : "libopenbot_acp_agent_command.so";
const settingLinksLibraryName =
  process.platform === "win32"
    ? "openbot_setting_links.dll"
    : process.platform === "darwin"
      ? "libopenbot_setting_links.dylib"
      : "libopenbot_setting_links.so";
const browserPolicyLibraryName =
  process.platform === "win32"
    ? "openbot_browser_policy.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_policy.dylib"
      : "libopenbot_browser_policy.so";
const turnTracesLibraryName =
  process.platform === "win32"
    ? "openbot_turn_traces.dll"
    : process.platform === "darwin"
      ? "libopenbot_turn_traces.dylib"
      : "libopenbot_turn_traces.so";
const codexModelSourceLibraryName =
  process.platform === "win32"
    ? "openbot_codex_model_source.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_model_source.dylib"
      : "libopenbot_codex_model_source.so";
const memorySitesLibraryName =
  process.platform === "win32"
    ? "openbot_memory_sites.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_sites.dylib"
      : "libopenbot_memory_sites.so";
const kimiRegionLibraryName =
  process.platform === "win32"
    ? "openbot_kimi_region.dll"
    : process.platform === "darwin"
      ? "libopenbot_kimi_region.dylib"
      : "libopenbot_kimi_region.so";
const messageDeletionLibraryName =
  process.platform === "win32"
    ? "openbot_message_deletion.dll"
    : process.platform === "darwin"
      ? "libopenbot_message_deletion.dylib"
      : "libopenbot_message_deletion.so";
const acpSharedLibraryName =
  process.platform === "win32"
    ? "openbot_acp_shared.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_shared.dylib"
      : "libopenbot_acp_shared.so";
const codexApiModelsLibraryName =
  process.platform === "win32"
    ? "openbot_codex_api_models.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_api_models.dylib"
      : "libopenbot_codex_api_models.so";
const modelChoiceLibraryName =
  process.platform === "win32"
    ? "openbot_model_choice.dll"
    : process.platform === "darwin"
      ? "libopenbot_model_choice.dylib"
      : "libopenbot_model_choice.so";
const browserStateShapesLibraryName =
  process.platform === "win32"
    ? "openbot_browser_state_shapes.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_state_shapes.dylib"
      : "libopenbot_browser_state_shapes.so";
const skillSuggestionLibraryName =
  process.platform === "win32"
    ? "openbot_skill_suggestion.dll"
    : process.platform === "darwin"
      ? "libopenbot_skill_suggestion.dylib"
      : "libopenbot_skill_suggestion.so";
const routineToolsLibraryName =
  process.platform === "win32"
    ? "openbot_routine_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_tools.dylib"
      : "libopenbot_routine_tools.so";
const turnContextLibraryName =
  process.platform === "win32"
    ? "openbot_turn_context.dll"
    : process.platform === "darwin"
      ? "libopenbot_turn_context.dylib"
      : "libopenbot_turn_context.so";
const grokMediaLibraryName =
  process.platform === "win32"
    ? "openbot_grok_media.dll"
    : process.platform === "darwin"
      ? "libopenbot_grok_media.dylib"
      : "libopenbot_grok_media.so";
const visualPageTextLibraryName =
  process.platform === "win32"
    ? "openbot_visual_page_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_visual_page_text.dylib"
      : "libopenbot_visual_page_text.so";
const hermesSettingsLibraryName =
  process.platform === "win32"
    ? "openbot_hermes_settings.dll"
    : process.platform === "darwin"
      ? "libopenbot_hermes_settings.dylib"
      : "libopenbot_hermes_settings.so";
const accountPoolLibraryName =
  process.platform === "win32"
    ? "openbot_account_pool.dll"
    : process.platform === "darwin"
      ? "libopenbot_account_pool.dylib"
      : "libopenbot_account_pool.so";
const accountUsageLibraryName =
  process.platform === "win32"
    ? "openbot_account_usage.dll"
    : process.platform === "darwin"
      ? "libopenbot_account_usage.dylib"
      : "libopenbot_account_usage.so";
const instructionsChangesLibraryName =
  process.platform === "win32"
    ? "openbot_instructions_changes.dll"
    : process.platform === "darwin"
      ? "libopenbot_instructions_changes.dylib"
      : "libopenbot_instructions_changes.so";
const mcpSchemaLoopsLibraryName =
  process.platform === "win32"
    ? "openbot_mcp_schema_loops.dll"
    : process.platform === "darwin"
      ? "libopenbot_mcp_schema_loops.dylib"
      : "libopenbot_mcp_schema_loops.so";
const agentClientLibraryName =
  process.platform === "win32"
    ? "openbot_agent_client.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_client.dylib"
      : "libopenbot_agent_client.so";
const clineModelsLibraryName =
  process.platform === "win32"
    ? "openbot_cline_models.dll"
    : process.platform === "darwin"
      ? "libopenbot_cline_models.dylib"
      : "libopenbot_cline_models.so";
const dashboardRefresherLibraryName =
  process.platform === "win32"
    ? "openbot_dashboard_refresher.dll"
    : process.platform === "darwin"
      ? "libopenbot_dashboard_refresher.dylib"
      : "libopenbot_dashboard_refresher.so";
const browserLocationLibraryName =
  process.platform === "win32"
    ? "openbot_browser_location.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_location.dylib"
      : "libopenbot_browser_location.so";
const piMessagesLibraryName =
  process.platform === "win32"
    ? "openbot_pi_messages.dll"
    : process.platform === "darwin"
      ? "libopenbot_pi_messages.dylib"
      : "libopenbot_pi_messages.so";
const browserCursorLibraryName =
  process.platform === "win32"
    ? "openbot_browser_cursor.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_cursor.dylib"
      : "libopenbot_browser_cursor.so";
const providerKeyChecksLibraryName =
  process.platform === "win32"
    ? "openbot_provider_key_checks.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_key_checks.dylib"
      : "libopenbot_provider_key_checks.so";
const routineTimerLibraryName =
  process.platform === "win32"
    ? "openbot_routine_timer.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_timer.dylib"
      : "libopenbot_routine_timer.so";
const browserRecorderLibraryName =
  process.platform === "win32"
    ? "openbot_browser_recorder.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_recorder.dylib"
      : "libopenbot_browser_recorder.so";
const claudeUserConfigLibraryName =
  process.platform === "win32"
    ? "openbot_claude_user_config.dll"
    : process.platform === "darwin"
      ? "libopenbot_claude_user_config.dylib"
      : "libopenbot_claude_user_config.so";
const limitedBodyLibraryName =
  process.platform === "win32"
    ? "openbot_limited_body.dll"
    : process.platform === "darwin"
      ? "libopenbot_limited_body.dylib"
      : "libopenbot_limited_body.so";
const fileErrorsLibraryName =
  process.platform === "win32"
    ? "openbot_file_errors.dll"
    : process.platform === "darwin"
      ? "libopenbot_file_errors.dylib"
      : "libopenbot_file_errors.so";
const framePacingLibraryName =
  process.platform === "win32"
    ? "openbot_frame_pacing.dll"
    : process.platform === "darwin"
      ? "libopenbot_frame_pacing.dylib"
      : "libopenbot_frame_pacing.so";
const browserRecorderPermissionLibraryName =
  process.platform === "win32"
    ? "openbot_browser_recorder_permission.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_recorder_permission.dylib"
      : "libopenbot_browser_recorder_permission.so";
const processOutputLibraryName =
  process.platform === "win32"
    ? "openbot_process_output.dll"
    : process.platform === "darwin"
      ? "libopenbot_process_output.dylib"
      : "libopenbot_process_output.so";
const acpSessionSteeringLibraryName =
  process.platform === "win32"
    ? "openbot_acp_session_steering.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_session_steering.dylib"
      : "libopenbot_acp_session_steering.so";
const versionedJsonLibraryName =
  process.platform === "win32"
    ? "openbot_versioned_json.dll"
    : process.platform === "darwin"
      ? "libopenbot_versioned_json.dylib"
      : "libopenbot_versioned_json.so";
const messagingChunksLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_chunks.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_chunks.dylib"
      : "libopenbot_messaging_chunks.so";
const cacheExpiryCompactionLibraryName =
  process.platform === "win32"
    ? "openbot_cache_expiry_compaction.dll"
    : process.platform === "darwin"
      ? "libopenbot_cache_expiry_compaction.dylib"
      : "libopenbot_cache_expiry_compaction.so";
const legacyMessageLibraryName =
  process.platform === "win32"
    ? "openbot_legacy_message.dll"
    : process.platform === "darwin"
      ? "libopenbot_legacy_message.dylib"
      : "libopenbot_legacy_message.so";
const usageReadGateLibraryName =
  process.platform === "win32"
    ? "openbot_usage_read_gate.dll"
    : process.platform === "darwin"
      ? "libopenbot_usage_read_gate.dylib"
      : "libopenbot_usage_read_gate.so";
const sunraCatalogLibraryName =
  process.platform === "win32"
    ? "openbot_sunra_catalog.dll"
    : process.platform === "darwin"
      ? "libopenbot_sunra_catalog.dylib"
      : "libopenbot_sunra_catalog.so";
const channelRepliesLibraryName =
  process.platform === "win32"
    ? "openbot_channel_replies.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_replies.dylib"
      : "libopenbot_channel_replies.so";
const browserToolInputLibraryName =
  process.platform === "win32"
    ? "openbot_browser_tool_input.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_tool_input.dylib"
      : "libopenbot_browser_tool_input.so";
const codexIdleSessionsLibraryName =
  process.platform === "win32"
    ? "openbot_codex_idle_sessions.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_idle_sessions.dylib"
      : "libopenbot_codex_idle_sessions.so";
const providerSignInWaitsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_sign_in_waits.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_sign_in_waits.dylib"
      : "libopenbot_provider_sign_in_waits.so";
const runtimeSnapshotLibraryName =
  process.platform === "win32"
    ? "openbot_runtime_snapshot.dll"
    : process.platform === "darwin"
      ? "libopenbot_runtime_snapshot.dylib"
      : "libopenbot_runtime_snapshot.so";
const agentSqlRulesLibraryName =
  process.platform === "win32"
    ? "openbot_agent_sql_rules.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_sql_rules.dylib"
      : "libopenbot_agent_sql_rules.so";
const workflowFileOwnersLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_file_owners.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_file_owners.dylib"
      : "libopenbot_workflow_file_owners.so";
const turnSlotsLibraryName =
  process.platform === "win32"
    ? "openbot_turn_slots.dll"
    : process.platform === "darwin"
      ? "libopenbot_turn_slots.dylib"
      : "libopenbot_turn_slots.so";
const databaseRowsLibraryName =
  process.platform === "win32"
    ? "openbot_database_rows.dll"
    : process.platform === "darwin"
      ? "libopenbot_database_rows.dylib"
      : "libopenbot_database_rows.so";
const handoffHistoryLibraryName =
  process.platform === "win32"
    ? "openbot_handoff_history.dll"
    : process.platform === "darwin"
      ? "libopenbot_handoff_history.dylib"
      : "libopenbot_handoff_history.so";
const routineStartRetryLibraryName =
  process.platform === "win32"
    ? "openbot_routine_start_retry.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_start_retry.dylib"
      : "libopenbot_routine_start_retry.so";
const channelManagementLibraryName =
  process.platform === "win32"
    ? "openbot_channel_management.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_management.dylib"
      : "libopenbot_channel_management.so";
const channelRequestReturnsLibraryName =
  process.platform === "win32"
    ? "openbot_channel_request_returns.dll"
    : process.platform === "darwin"
      ? "libopenbot_channel_request_returns.dylib"
      : "libopenbot_channel_request_returns.so";
const toolGuidanceLibraryName =
  process.platform === "win32"
    ? "openbot_tool_guidance.dll"
    : process.platform === "darwin"
      ? "libopenbot_tool_guidance.dylib"
      : "libopenbot_tool_guidance.so";
const browserPageRequestsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_page_requests.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_page_requests.dylib"
      : "libopenbot_browser_page_requests.so";
const browserControlLibraryName =
  process.platform === "win32"
    ? "openbot_browser_control.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_control.dylib"
      : "libopenbot_browser_control.so";
const threadMessageOrderLibraryName =
  process.platform === "win32"
    ? "openbot_thread_message_order.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_message_order.dylib"
      : "libopenbot_thread_message_order.so";
const browserControlSessionsLibraryName =
  process.platform === "win32"
    ? "openbot_browser_control_sessions.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_control_sessions.dylib"
      : "libopenbot_browser_control_sessions.so";
const webhookTriggerLibraryName =
  process.platform === "win32"
    ? "openbot_webhook_trigger.dll"
    : process.platform === "darwin"
      ? "libopenbot_webhook_trigger.dylib"
      : "libopenbot_webhook_trigger.so";
const memoryHoldLibraryName =
  process.platform === "win32"
    ? "openbot_memory_hold.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_hold.dylib"
      : "libopenbot_memory_hold.so";
const attentionClipLibraryName =
  process.platform === "win32"
    ? "openbot_attention_clip.dll"
    : process.platform === "darwin"
      ? "libopenbot_attention_clip.dylib"
      : "libopenbot_attention_clip.so";
const browserSettleLibraryName =
  process.platform === "win32"
    ? "openbot_browser_settle.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_settle.dylib"
      : "libopenbot_browser_settle.so";
const discordMatchingLibraryName =
  process.platform === "win32"
    ? "openbot_discord_matching.dll"
    : process.platform === "darwin"
      ? "libopenbot_discord_matching.dylib"
      : "libopenbot_discord_matching.so";
const idleThreadPoolLibraryName =
  process.platform === "win32"
    ? "openbot_idle_thread_pool.dll"
    : process.platform === "darwin"
      ? "libopenbot_idle_thread_pool.dylib"
      : "libopenbot_idle_thread_pool.so";
const slackMatchingLibraryName =
  process.platform === "win32"
    ? "openbot_slack_matching.dll"
    : process.platform === "darwin"
      ? "libopenbot_slack_matching.dylib"
      : "libopenbot_slack_matching.so";
const storedFileTextLibraryName =
  process.platform === "win32"
    ? "openbot_stored_file_text.dll"
    : process.platform === "darwin"
      ? "libopenbot_stored_file_text.dylib"
      : "libopenbot_stored_file_text.so";
const telegramMatchingLibraryName =
  process.platform === "win32"
    ? "openbot_telegram_matching.dll"
    : process.platform === "darwin"
      ? "libopenbot_telegram_matching.dylib"
      : "libopenbot_telegram_matching.so";
const dashboardCountsLibraryName =
  process.platform === "win32"
    ? "openbot_dashboard_counts.dll"
    : process.platform === "darwin"
      ? "libopenbot_dashboard_counts.dylib"
      : "libopenbot_dashboard_counts.so";
const higgsfieldCatalogLibraryName =
  process.platform === "win32"
    ? "openbot_higgsfield_catalog.dll"
    : process.platform === "darwin"
      ? "libopenbot_higgsfield_catalog.dylib"
      : "libopenbot_higgsfield_catalog.so";
const libraryFoldersLibraryName =
  process.platform === "win32"
    ? "openbot_library_folders.dll"
    : process.platform === "darwin"
      ? "libopenbot_library_folders.dylib"
      : "libopenbot_library_folders.so";
const githubOutputLibraryName =
  process.platform === "win32"
    ? "openbot_github_output.dll"
    : process.platform === "darwin"
      ? "libopenbot_github_output.dylib"
      : "libopenbot_github_output.so";
const browserCardFillLibraryName =
  process.platform === "win32"
    ? "openbot_browser_card_fill.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_card_fill.dylib"
      : "libopenbot_browser_card_fill.so";
const hostedSiteEventsLibraryName =
  process.platform === "win32"
    ? "openbot_hosted_site_events.dll"
    : process.platform === "darwin"
      ? "libopenbot_hosted_site_events.dylib"
      : "libopenbot_hosted_site_events.so";
const sidebarAgentOrderLibraryName =
  process.platform === "win32"
    ? "openbot_sidebar_agent_order.dll"
    : process.platform === "darwin"
      ? "libopenbot_sidebar_agent_order.dylib"
      : "libopenbot_sidebar_agent_order.so";
const agentWaitsLibraryName =
  process.platform === "win32"
    ? "openbot_agent_waits.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_waits.dylib"
      : "libopenbot_agent_waits.so";
const sidebarFolderTreeLibraryName =
  process.platform === "win32"
    ? "openbot_sidebar_folder_tree.dll"
    : process.platform === "darwin"
      ? "libopenbot_sidebar_folder_tree.dylib"
      : "libopenbot_sidebar_folder_tree.so";
const browserProfilesLibraryName =
  process.platform === "win32"
    ? "openbot_browser_profiles.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_profiles.dylib"
      : "libopenbot_browser_profiles.so";
const crmDatesLibraryName =
  process.platform === "win32"
    ? "openbot_crm_dates.dll"
    : process.platform === "darwin"
      ? "libopenbot_crm_dates.dylib"
      : "libopenbot_crm_dates.so";
const crmAgentViewLibraryName =
  process.platform === "win32"
    ? "openbot_crm_agent_view.dll"
    : process.platform === "darwin"
      ? "libopenbot_crm_agent_view.dylib"
      : "libopenbot_crm_agent_view.so";
const antigravityTokenLibraryName =
  process.platform === "win32"
    ? "openbot_antigravity_token.dll"
    : process.platform === "darwin"
      ? "libopenbot_antigravity_token.dylib"
      : "libopenbot_antigravity_token.so";
const threadSummariesLibraryName =
  process.platform === "win32"
    ? "openbot_thread_summaries.dll"
    : process.platform === "darwin"
      ? "libopenbot_thread_summaries.dylib"
      : "libopenbot_thread_summaries.so";
const workflowAccessLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_access.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_access.dylib"
      : "libopenbot_workflow_access.so";
const discordEventsLibraryName =
  process.platform === "win32"
    ? "openbot_discord_events.dll"
    : process.platform === "darwin"
      ? "libopenbot_discord_events.dylib"
      : "libopenbot_discord_events.so";
const memoryReviewCursorsLibraryName =
  process.platform === "win32"
    ? "openbot_memory_review_cursors.dll"
    : process.platform === "darwin"
      ? "libopenbot_memory_review_cursors.dylib"
      : "libopenbot_memory_review_cursors.so";
const deletedThreadMessagesLibraryName =
  process.platform === "win32"
    ? "openbot_deleted_thread_messages.dll"
    : process.platform === "darwin"
      ? "libopenbot_deleted_thread_messages.dylib"
      : "libopenbot_deleted_thread_messages.so";
const slackEventsLibraryName =
  process.platform === "win32"
    ? "openbot_slack_events.dll"
    : process.platform === "darwin"
      ? "libopenbot_slack_events.dylib"
      : "libopenbot_slack_events.so";
const pinnedThreadMessagesLibraryName =
  process.platform === "win32"
    ? "openbot_pinned_thread_messages.dll"
    : process.platform === "darwin"
      ? "libopenbot_pinned_thread_messages.dylib"
      : "libopenbot_pinned_thread_messages.so";
const telegramRenderLibraryName =
  process.platform === "win32"
    ? "openbot_telegram_render.dll"
    : process.platform === "darwin"
      ? "libopenbot_telegram_render.dylib"
      : "libopenbot_telegram_render.so";
const hostedSiteEventLogLibraryName =
  process.platform === "win32"
    ? "openbot_hosted_site_event_log.dll"
    : process.platform === "darwin"
      ? "libopenbot_hosted_site_event_log.dylib"
      : "libopenbot_hosted_site_event_log.so";
const telegramChatsLibraryName =
  process.platform === "win32"
    ? "openbot_telegram_chats.dll"
    : process.platform === "darwin"
      ? "libopenbot_telegram_chats.dylib"
      : "libopenbot_telegram_chats.so";
const messagePinsLibraryName =
  process.platform === "win32"
    ? "openbot_message_pins.dll"
    : process.platform === "darwin"
      ? "libopenbot_message_pins.dylib"
      : "libopenbot_message_pins.so";
const slackRenderLibraryName =
  process.platform === "win32"
    ? "openbot_slack_render.dll"
    : process.platform === "darwin"
      ? "libopenbot_slack_render.dylib"
      : "libopenbot_slack_render.so";
const storageUsageQueriesLibraryName =
  process.platform === "win32"
    ? "openbot_storage_usage_queries.dll"
    : process.platform === "darwin"
      ? "libopenbot_storage_usage_queries.dylib"
      : "libopenbot_storage_usage_queries.so";
const workflowAnswersLibraryName =
  process.platform === "win32"
    ? "openbot_workflow_answers.dll"
    : process.platform === "darwin"
      ? "libopenbot_workflow_answers.dylib"
      : "libopenbot_workflow_answers.so";
const whatsappRenderLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_render.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_render.dylib"
      : "libopenbot_whatsapp_render.so";
const routineCheckScriptLibraryName =
  process.platform === "win32"
    ? "openbot_routine_check_script.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_check_script.dylib"
      : "libopenbot_routine_check_script.so";
const whatsappSendersLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_senders.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_senders.dylib"
      : "libopenbot_whatsapp_senders.so";
const retentionPrunerLibraryName =
  process.platform === "win32"
    ? "openbot_retention_pruner.dll"
    : process.platform === "darwin"
      ? "libopenbot_retention_pruner.dylib"
      : "libopenbot_retention_pruner.so";
const whatsappLoopGuardLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_loop_guard.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_loop_guard.dylib"
      : "libopenbot_whatsapp_loop_guard.so";
const routineRecordsLibraryName =
  process.platform === "win32"
    ? "openbot_routine_records.dll"
    : process.platform === "darwin"
      ? "libopenbot_routine_records.dylib"
      : "libopenbot_routine_records.so";
const messagingToolsLibraryName =
  process.platform === "win32"
    ? "openbot_messaging_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_messaging_tools.dylib"
      : "libopenbot_messaging_tools.so";
const browserSnapshotDeliveryLibraryName =
  process.platform === "win32"
    ? "openbot_browser_snapshot_delivery.dll"
    : process.platform === "darwin"
      ? "libopenbot_browser_snapshot_delivery.dylib"
      : "libopenbot_browser_snapshot_delivery.so";
const usageCollectionLibraryName =
  process.platform === "win32"
    ? "openbot_usage_collection.dll"
    : process.platform === "darwin"
      ? "libopenbot_usage_collection.dylib"
      : "libopenbot_usage_collection.so";
const profileToolsLibraryName =
  process.platform === "win32"
    ? "openbot_profile_tools.dll"
    : process.platform === "darwin"
      ? "libopenbot_profile_tools.dylib"
      : "libopenbot_profile_tools.so";
const acpAgentScanLibraryName =
  process.platform === "win32"
    ? "openbot_acp_agent_scan.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_agent_scan.dylib"
      : "libopenbot_acp_agent_scan.so";
const codexArchiveRetriesLibraryName =
  process.platform === "win32"
    ? "openbot_codex_archive_retries.dll"
    : process.platform === "darwin"
      ? "libopenbot_codex_archive_retries.dylib"
      : "libopenbot_codex_archive_retries.so";
const whatsappChatsLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_chats.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_chats.dylib"
      : "libopenbot_whatsapp_chats.so";
const feedbackWithdrawalLibraryName =
  process.platform === "win32"
    ? "openbot_feedback_withdrawal.dll"
    : process.platform === "darwin"
      ? "libopenbot_feedback_withdrawal.dylib"
      : "libopenbot_feedback_withdrawal.so";
const whatsappEventsLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_events.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_events.dylib"
      : "libopenbot_whatsapp_events.so";
const userBrowsingLogLibraryName =
  process.platform === "win32"
    ? "openbot_user_browsing_log.dll"
    : process.platform === "darwin"
      ? "libopenbot_user_browsing_log.dylib"
      : "libopenbot_user_browsing_log.so";
const whatsappSessionLibraryName =
  process.platform === "win32"
    ? "openbot_whatsapp_session.dll"
    : process.platform === "darwin"
      ? "libopenbot_whatsapp_session.dylib"
      : "libopenbot_whatsapp_session.so";
const deleteAgentLibraryName =
  process.platform === "win32"
    ? "openbot_delete_agent.dll"
    : process.platform === "darwin"
      ? "libopenbot_delete_agent.dylib"
      : "libopenbot_delete_agent.so";
const acpSubagentUpdatesLibraryName =
  process.platform === "win32"
    ? "openbot_acp_subagent_updates.dll"
    : process.platform === "darwin"
      ? "libopenbot_acp_subagent_updates.dylib"
      : "libopenbot_acp_subagent_updates.so";
const subagentUpdatesLibraryName =
  process.platform === "win32"
    ? "openbot_subagent_updates.dll"
    : process.platform === "darwin"
      ? "libopenbot_subagent_updates.dylib"
      : "libopenbot_subagent_updates.so";
const kimiCodeCarryOverLibraryName =
  process.platform === "win32"
    ? "openbot_kimi_code_carry_over.dll"
    : process.platform === "darwin"
      ? "libopenbot_kimi_code_carry_over.dylib"
      : "libopenbot_kimi_code_carry_over.so";
const agentUsageLibraryName =
  process.platform === "win32"
    ? "openbot_agent_usage.dll"
    : process.platform === "darwin"
      ? "libopenbot_agent_usage.dylib"
      : "libopenbot_agent_usage.so";
const providerModelsLibraryName =
  process.platform === "win32"
    ? "openbot_provider_models.dll"
    : process.platform === "darwin"
      ? "libopenbot_provider_models.dylib"
      : "libopenbot_provider_models.so";
const binaries = [
  "openbot-db-check",
  "openbot-agent-data",
  "openbot-conversation-search",
  "openbot-usage-report",
  "openbot-storage-usage",
  "openbot-history-read",
  "openbot-provider-history-read",
  "openbot-file-search",
  "openbot-provider-sessions",
  "openbot-conversation-writer",
  "openbot-codex",
  "openbot-pi",
  "openbot-acp",
  "openbot-muse",
  "openbot-claude",
  "openbot-instructions",
  "openbot-workflows",
  "openbot-slack",
  "openbot-discord",
  "openbot-telegram",
  "openbot-browser-snapshot",
  "openbot-image-size",
  "openbot-skill-frontmatter",
  "openbot-skill-scan",
  "openbot-atomic-file",
  "openbot-messaging-prompt",
  "openbot-whatsapp",
  "openbot-messaging-history",
].map(artifactName);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
execFileSync("cargo", ["build", "--release", "--manifest-path", manifestPath], { stdio: "inherit" });

const expectedMetadataText = execFileSync(
  "cargo",
  ["metadata", "--format-version", "1", "--manifest-path", manifestPath],
  { encoding: "utf8" },
);
const expectedMetadata = JSON.parse(expectedMetadataText);
if (!isMetadata(expectedMetadata)) throw new Error("Cargo returned an invalid metadata document.");
const expectedBinaries = new Set<string>();
const expectedLibraries = new Set<string>();
for (const pkg of expectedMetadata.packages) {
  if (!pkg.name.startsWith("openbot-")) continue;
  for (const pkgTarget of pkg.targets) {
    if (pkgTarget.kind.includes("bin")) expectedBinaries.add(pkgTarget.name.replaceAll("_", "-"));
    if (pkgTarget.kind.includes("cdylib")) expectedLibraries.add(pkgTarget.name);
  }
}
const stagedBinaries = new Set(binaries.map((name) => name.replace(/\.exe$/u, "")));
const stagedLibraries = new Set(
  [
    libraryName,
    routineScheduleLibraryName,
    routineQuietLibraryName,
    conversationMergeLibraryName,
    skillLoadsLibraryName,
    instructionUpdatesLibraryName,
    toolDiscoveryLibraryName,
    historyFormatLibraryName,
    personalityLibraryName,
    deliveryPromptsLibraryName,
    automationLibraryName,
    turnLifecycleLibraryName,
    mcpMaskLibraryName,
    routineFlowGraphLibraryName,
    flatBackgroundLibraryName,
    githubMatchingLibraryName,
    planContinuationLibraryName,
    backendBridgeLibraryName,
    kimiUsageLibraryName,
    opencodeConfigLibraryName,
    memoryReviewLibraryName,
    workspacePathsLibraryName,
    mcpMediaLibraryName,
    opencodeDefaultsLibraryName,
    browserElementPickerLibraryName,
    webhookRoutineLibraryName,
    mcpOauthProxyLibraryName,
    mcpProbeLibraryName,
    messagingHistoryStoreLibraryName,
    copyBranchMessagesLibraryName,
    agentHistoryTransferLibraryName,
    teamChatStoreLibraryName,
    customAcpAgentsLibraryName,
    acpFlavorOpencodeLibraryName,
    museProtocolLibraryName,
    threadItemsLibraryName,
    workflowRunStoreLibraryName,
    modelToolsLibraryName,
    mcpToolsLibraryName,
    channelHistoryLibraryName,
    clientBrowserToolsLibraryName,
    browserFillFieldsLibraryName,
    queueControlsLibraryName,
    codexLoginLibraryName,
    acpConfigurationLibraryName,
    dashboardToolsLibraryName,
    pathContainmentLibraryName,
    piMcpNamesLibraryName,
    nearPaymentMessageLibraryName,
    telegramLinkLibraryName,
    realtimeLimitLibraryName,
    textFunctionsLibraryName,
    cursorProjectSlugLibraryName,
    githubActionsLibraryName,
    approvalAutomationLibraryName,
    tlsCertificateErrorsLibraryName,
    stableThreadIdLibraryName,
    piWindowsShellLibraryName,
    browserStepLibraryName,
    claudeStoredSignInLibraryName,
    claudeWorkspaceSandboxLibraryName,
    browserHostTabLibraryName,
    walCheckpointerLibraryName,
    modelCatalogLibraryName,
    screenCaptureLibraryName,
    databaseCheckWorkerLibraryName,
    browserUserClickLibraryName,
    piKeyProvidersLibraryName,
    kimiSignInCheckLibraryName,
    providerTerminalLoginLibraryName,
    profileCreationRecoveryLibraryName,
    piMcpStartFailuresLibraryName,
    browserDiagnosticsLibraryName,
    windowsProcessTreeLibraryName,
    providerProcessGroupLibraryName,
    stepLabelsPathLibraryName,
    browserPolicyUrlLibraryName,
    browserStateUrlLibraryName,
    cursorMcpDisabledLibraryName,
    websiteUrlLibraryName,
    threadFileHistoryPathsLibraryName,
    museLoginLibraryName,
    toolCatalogDiscoveryLibraryName,
    providerAccountsDefaultLibraryName,
    leadingThoughtSplitLibraryName,
    browserTabDialogLibraryName,
    claudeTurnStartedLibraryName,
    modelTextCutLibraryName,
    canvasAspectsLibraryName,
    quietTeammateTurnLibraryName,
    earlierPlanLibraryName,
    browserCurrentImageLibraryName,
    visibleToolsChoiceLibraryName,
    browserRemainingTimeLibraryName,
    providerTimeoutCheckLibraryName,
    routineToolResultLibraryName,
    mcpMaskHoldbackLibraryName,
    historyUnknownReferenceLibraryName,
    cliVersionCompareLibraryName,
    notConnectedLibraryName,
    toolFailureModeLibraryName,
    transcriptParentLibraryName,
    stepAnswerMergeLibraryName,
    opencodeDefaultsEnvLibraryName,
    handoffPageStepLibraryName,
    socksStepLibraryName,
    hookAskReasonLibraryName,
    higgsfieldValuesLibraryName,
    browserViewportLibraryName,
    programClassifyLibraryName,
    resultPartsLibraryName,
    providerLabelsLibraryName,
    shellCommandParseLibraryName,
    messageRecipientsLibraryName,
    toolActivityKindLibraryName,
    languageCodesExpandLibraryName,
    catalogNamesLibraryName,
    wordSplitLibraryName,
    stepAnswerGapLibraryName,
    questionPromptTextLibraryName,
    mcpElicitationLibraryName,
    generatedMediaNamesLibraryName,
    promptQuestionsProblemLibraryName,
    promptResolutionLibraryName,
    dynamicPromptResultLibraryName,
    elicitationFieldOutcomeLibraryName,
    detachedPromptResultLibraryName,
    lateAnswerTextLibraryName,
    toolProgressKindLibraryName,
    givenAnswersOrderLibraryName,
    templateValuesMergeLibraryName,
    readableInputsLibraryName,
    reownTabLibraryName,
    toolTraceDetailLibraryName,
    optionChoiceLibraryName,
    modeInputsLibraryName,
    answerSchemaLibraryName,
    elicitationOptionsLibraryName,
    elicitationConsentQuestionLibraryName,
    mcpSignInPageLibraryName,
    elicitationFieldQuestionsLibraryName,
    clientCommandLibraryName,
    providerRefusalKindLibraryName,
    seatbeltProfileLibraryName,
    userFramedTeammateLibraryName,
    answerChangedPayloadLibraryName,
    repairFieldsLibraryName,
    scanStatementLibraryName,
    layoutNodesLibraryName,
    messagingPromptTextLibraryName,
    historyStateRowsLibraryName,
    providerHistoryPageLibraryName,
    conversationPruneLibraryName,
    turnLifecycleStateLibraryName,
    channelCaptureMessageLibraryName,
    historyReplayItemsLibraryName,
    workflowKnownFieldsLibraryName,
    threadLifecycleParamsLibraryName,
    agentTablesSqlLibraryName,
    githubFrameLibraryName,
    agentRoutinePublicLibraryName,
    memoryReviewPlanLibraryName,
    crmProposedChangeLibraryName,
    instructionsResultLibraryName,
    mailboxStatementsLibraryName,
    foldClaudeSubagentLibraryName,
    nextActionsLibraryName,
    usageReportAggregateLibraryName,
    reconcileClaudeHistoryLibraryName,
    providerUsageActionsLibraryName,
    clearFlatBackgroundLibraryName,
    domQuietScriptLibraryName,
    slackInboundMessageLibraryName,
    refusedKindLibraryName,
    refusalReasonLibraryName,
    browserInputActionLibraryName,
    channelDraftLibraryName,
    requestedBackupModelsLibraryName,
    boundedConversationSnapshotLibraryName,
    fitRuntimeSnapshotLibraryName,
    attentionQueueBuildLibraryName,
    loopbackHostLibraryName,
    browserButtonMaskLibraryName,
    damagedDatabaseCodeLibraryName,
    providerCheckTimeoutLibraryName,
    quietRoutineRunLibraryName,
    webhookReceiptCutoffLibraryName,
    resultTextLibraryName,
    channelResultIdLibraryName,
    acpAgentCheckLibraryName,
    appServerClientLibraryName,
    grokClientLibraryName,
    museDaemonClientLibraryName,
    providerHistoryImportLibraryName,
    workflowFoldersStoreLibraryName,
    agentServiceLibraryName,
    piCustomEndpointsLibraryName,
    toolRouterLibraryName,
    channelImagesLibraryName,
    cliLauncherLibraryName,
    channelServiceLibraryName,
    acpDaemonClientLibraryName,
    piClientLibraryName,
    warmGenerationsLibraryName,
    claudeDaemonClientLibraryName,
    agentRosterLibraryName,
    conversationReadStoreLibraryName,
    messagingServiceLibraryName,
    imageGenRuntimeLibraryName,
    messagingThreadsLibraryName,
    cliLoginFlowLibraryName,
    pendingServerRequestsLibraryName,
    deltaBufferLibraryName,
    museClientLibraryName,
    agentDatabaseSupervisorLibraryName,
    usageLimitGateLibraryName,
    mcpGatewayLibraryName,
    instructionsDaemonLibraryName,
    providerAccountsLibraryName,
    userFilesBytesLibraryName,
    piRpcLibraryName,
    perfProbeLibraryName,
    browserConsentLibraryName,
    acpConnectionLibraryName,
    agentApiKeysLibraryName,
    browserScriptLibraryName,
    clientBrowserCallLibraryName,
    acpSignInLibraryName,
    canConfineProcessesLibraryName,
    browserToolTimeoutLibraryName,
    keptQuietAnswerLibraryName,
    grokHomeLibraryName,
    opencodeModelFallbackLibraryName,
    imageSizeMemoryLibraryName,
    coalescedStepLibraryName,
    walCheckpointDueLibraryName,
    workflowLayoutLibraryName,
    claudeHelpersLibraryName,
    acpHelpersLibraryName,
    claudeWeeklyLibraryName,
    workflowScheduleRecordLibraryName,
    tokenizeSqlLibraryName,
    museStateErrorLibraryName,
    domQuietLibraryName,
    conversationSnapshotsLibraryName,
    channelGraphLibraryName,
    browserActionsLibraryName,
    browserProxyParseLibraryName,
    workflowActionsLibraryName,
    crmStripeLibraryName,
    migrationHarnessLibraryName,
    antigravityKeyLibraryName,
    opencodeWindowsShellLibraryName,
    piEndpointsLibraryName,
    crmDecodeLibraryName,
    codexDaemonLibraryName,
    browserCdpInputLibraryName,
    mcpOauthProviderLibraryName,
    providerDriversLibraryName,
    databaseSchemaLibraryName,
    piRefusalLibraryName,
    promptCacheEnvLibraryName,
    workflowScheduleOutputLibraryName,
    whatsappArchiveLibraryName,
    filteredRecentLibraryName,
    attachmentLineLibraryName,
    homeDirectoriesLibraryName,
    cliVersionGatesLibraryName,
    storageFailureLibraryName,
    githubObjectKeyLibraryName,
    clearedOpencodeKeyLibraryName,
    webProtocolLibraryName,
    claudePlanKeepLibraryName,
    retiredSessionHistoryLibraryName,
    beforeDeadlineLibraryName,
    inheritedProfileLibraryName,
    noticeEventsLibraryName,
    piServerKeysLibraryName,
    workflowAccessBuildersLibraryName,
    standingProfileLibraryName,
    stoppedConnectionTextLibraryName,
    networkFailureLibraryName,
    codexModelsUrlLibraryName,
    claudeExcludedMessageLibraryName,
    duplicationVisibleLibraryName,
    liveVoiceClassifyLibraryName,
    runnableChoiceLibraryName,
    generatedMediaLibraryName,
    workflowProviderLibraryName,
    quietPredicatesLibraryName,
    whatsappMentionsLibraryName,
    messagingPromptBuilderLibraryName,
    chatFailureReasonLibraryName,
    clientTabsLibraryName,
    githubMatchingLibraryName,
    claudeTerminalToolsLibraryName,
    jsonlLibraryName,
    modelTextLibraryName,
    replyMaskLibraryName,
    finishCheckLibraryName,
    stepLabelsLibraryName,
    promptsLibraryName,
    usagePricingLibraryName,
    networkAddressLibraryName,
    stderrDiagnosticsLibraryName,
    leadingThoughtLibraryName,
    claudeContextLibraryName,
    providerDiagnosticsLibraryName,
    imageGenerationLibraryName,
    providerStatusLibraryName,
    sessionSettingsLibraryName,
    homeSkillsLibraryName,
    mcpShapesLibraryName,
    threadFilesLibraryName,
    schemaTypedLibraryName,
    advertisedSchemaLibraryName,
    passwordVaultLibraryName,
    answerFilesLibraryName,
    codexPromptSettingsLibraryName,
    cliShapesLibraryName,
    unknownAgentLibraryName,
    planApprovalLibraryName,
    memoryChangesLibraryName,
    structuredOutputLibraryName,
    backgroundModelLibraryName,
    planUpdatesLibraryName,
    browserCdpValuesLibraryName,
    sideQuestionLibraryName,
    encodedModelIdLibraryName,
    toolCallIdempotencyLibraryName,
    browserIdentityLibraryName,
    browserSessionCookiesLibraryName,
    workflowErrorsLibraryName,
    messageRunIdsLibraryName,
    handoffStepsLibraryName,
    skillLearningLibraryName,
    browserShortcutsLibraryName,
    acpAgentCommandLibraryName,
    settingLinksLibraryName,
    browserPolicyLibraryName,
    turnTracesLibraryName,
    memorySitesLibraryName,
    kimiRegionLibraryName,
    codexModelSourceLibraryName,
    messageDeletionLibraryName,
    acpSharedLibraryName,
    codexApiModelsLibraryName,
    modelChoiceLibraryName,
    browserStateShapesLibraryName,
    skillSuggestionLibraryName,
    routineToolsLibraryName,
    turnContextLibraryName,
    grokMediaLibraryName,
    visualPageTextLibraryName,
    hermesSettingsLibraryName,
    accountPoolLibraryName,
    accountUsageLibraryName,
    instructionsChangesLibraryName,
    mcpSchemaLoopsLibraryName,
    agentClientLibraryName,
    clineModelsLibraryName,
    dashboardRefresherLibraryName,
    browserLocationLibraryName,
    piMessagesLibraryName,
    browserCursorLibraryName,
    providerKeyChecksLibraryName,
    routineTimerLibraryName,
    browserRecorderLibraryName,
    claudeUserConfigLibraryName,
    limitedBodyLibraryName,
    fileErrorsLibraryName,
    framePacingLibraryName,
    browserRecorderPermissionLibraryName,
    processOutputLibraryName,
    acpSessionSteeringLibraryName,
    versionedJsonLibraryName,
    messagingChunksLibraryName,
    cacheExpiryCompactionLibraryName,
    legacyMessageLibraryName,
    usageReadGateLibraryName,
    sunraCatalogLibraryName,
    channelRepliesLibraryName,
    browserToolInputLibraryName,
    codexIdleSessionsLibraryName,
    providerSignInWaitsLibraryName,
    runtimeSnapshotLibraryName,
    agentSqlRulesLibraryName,
    workflowFileOwnersLibraryName,
    turnSlotsLibraryName,
    databaseRowsLibraryName,
    handoffHistoryLibraryName,
    routineStartRetryLibraryName,
    channelManagementLibraryName,
    channelRequestReturnsLibraryName,
    toolGuidanceLibraryName,
    browserPageRequestsLibraryName,
    browserControlLibraryName,
    threadMessageOrderLibraryName,
    browserControlSessionsLibraryName,
    webhookTriggerLibraryName,
    memoryHoldLibraryName,
    attentionClipLibraryName,
    browserSettleLibraryName,
    discordMatchingLibraryName,
    idleThreadPoolLibraryName,
    slackMatchingLibraryName,
    storedFileTextLibraryName,
    telegramMatchingLibraryName,
    dashboardCountsLibraryName,
    higgsfieldCatalogLibraryName,
    libraryFoldersLibraryName,
    githubOutputLibraryName,
    browserCardFillLibraryName,
    hostedSiteEventsLibraryName,
    sidebarAgentOrderLibraryName,
    agentWaitsLibraryName,
    sidebarFolderTreeLibraryName,
    browserProfilesLibraryName,
    crmDatesLibraryName,
    crmAgentViewLibraryName,
    antigravityTokenLibraryName,
    threadSummariesLibraryName,
    workflowAccessLibraryName,
    discordEventsLibraryName,
    memoryReviewCursorsLibraryName,
    deletedThreadMessagesLibraryName,
    slackEventsLibraryName,
    pinnedThreadMessagesLibraryName,
    telegramRenderLibraryName,
    hostedSiteEventLogLibraryName,
    telegramChatsLibraryName,
    messagePinsLibraryName,
    slackRenderLibraryName,
    storageUsageQueriesLibraryName,
    workflowAnswersLibraryName,
    whatsappRenderLibraryName,
    routineCheckScriptLibraryName,
    whatsappSendersLibraryName,
    retentionPrunerLibraryName,
    whatsappLoopGuardLibraryName,
    routineRecordsLibraryName,
    messagingToolsLibraryName,
    browserSnapshotDeliveryLibraryName,
    usageCollectionLibraryName,
    profileToolsLibraryName,
    acpAgentScanLibraryName,
    codexArchiveRetriesLibraryName,
    whatsappChatsLibraryName,
    feedbackWithdrawalLibraryName,
    whatsappEventsLibraryName,
    userBrowsingLogLibraryName,
    whatsappSessionLibraryName,
    deleteAgentLibraryName,
    acpSubagentUpdatesLibraryName,
    subagentUpdatesLibraryName,
    kimiCodeCarryOverLibraryName,
    agentUsageLibraryName,
    providerModelsLibraryName,
    threadMessageFoldLibraryName,
    conversationReadStateLibraryName,
    routineResultStoreLibraryName,
    routineFlowStoreLibraryName,
    agentWaitStoreLibraryName,
    workflowGitHubStoreLibraryName,
    webhookRouteStoreLibraryName,
    crmSourceStoreLibraryName,
    routineStoreLibraryName,
    messagingStoreLibraryName,
    agentMemoryStoreLibraryName,
    memoryStoreLibraryName,
    providerAccountStoreLibraryName,
    agentThreadStoreLibraryName,
    workflowStoreLibraryName,
    channelStoreLibraryName,
    claudeHistoryLibraryName,
    threadEventCompactionLibraryName,
    mcpServerStoreLibraryName,
    agentStoreLibraryName,
    protocolLibraryName,
    acpFlavorLibraryName,
    conversationQueriesLibraryName,
    acpFlavorAntigravityLibraryName,
    providerHistoryStoreLibraryName,
    agentTasksLibraryName,
    threadReplayLibraryName,
    telegramUpdatesLibraryName,
    messagingHelpersLibraryName,
    whatsappDriverLibraryName,
    providerSessionsLibraryName,
    browserChallengeLibraryName,
    antigravityUsageLibraryName,
    providerUsageParsersLibraryName,
    customEndpointsLibraryName,
    mcpStdioRelayLibraryName,
    browserNavigationLibraryName,
    browserElementNotesLibraryName,
    workspaceSandboxLibraryName,
    workspaceInstructionsLibraryName,
    browserPressGuardLibraryName,
    slackWebApiLibraryName,
    providerTempLibraryName,
    threadLifecycleLibraryName,
    localMcpBridgeLibraryName,
    browserUnsentTextLibraryName,
    creditMediaLibraryName,
    higgsfieldMediaLibraryName,
    sunraMediaLibraryName,
    workflowWalkTextLibraryName,
    mediaCatalogLibraryName,
    providerRuntimeLibraryName,
    mailboxStoreLibraryName,
    attachmentFilesLibraryName,
    databaseCoreLibraryName,
    browserHostLibraryName,
    conversationWriterKeysLibraryName,
    contextCompactionLibraryName,
    browserCaptureLibraryName,
    usageReportHelpersLibraryName,
    bootRecoveryLibraryName,
    browserUploadsLibraryName,
    browserCdpSnapshotLibraryName,
    cliCodeLoginLibraryName,
    agentFoldersToolLibraryName,
    agentInterruptToolLibraryName,
    channelAgentToolsLibraryName,
    browserScreenshotFileLibraryName,
    conversationSearchWorkerLibraryName,
    attentionRegistryLibraryName,
    drainSchedulerLibraryName,
    mailboxSyncLibraryName,
    conversationRuntimeLibraryName,
    avatarFileLibraryName,
  ].map((name) => name.replace(/^lib/u, "").replace(/\.(dylib|so|dll)$/u, "")),
);
for (const name of expectedBinaries) {
  if (!stagedBinaries.has(name)) throw new Error(`Native binary ${name} is missing from the staging list.`);
}
for (const name of stagedBinaries) {
  if (!expectedBinaries.has(name)) throw new Error(`Staging list names ${name}, which the workspace does not build.`);
}
for (const name of expectedLibraries) {
  if (!stagedLibraries.has(name)) throw new Error(`Native library ${name} is missing from the staging list.`);
}
for (const name of stagedLibraries) {
  if (!expectedLibraries.has(name)) throw new Error(`Staging list names ${name}, which the workspace does not build.`);
}

await copyFile(join(release, libraryName), join(output, libraryName));
await chmod(join(output, libraryName), 0o644);
await copyFile(join(release, routineScheduleLibraryName), join(output, routineScheduleLibraryName));
await chmod(join(output, routineScheduleLibraryName), 0o644);
await copyFile(join(release, routineQuietLibraryName), join(output, routineQuietLibraryName));
await chmod(join(output, routineQuietLibraryName), 0o644);
await copyFile(join(release, conversationMergeLibraryName), join(output, conversationMergeLibraryName));
await chmod(join(output, conversationMergeLibraryName), 0o644);
await copyFile(join(release, skillLoadsLibraryName), join(output, skillLoadsLibraryName));
await chmod(join(output, skillLoadsLibraryName), 0o644);
await copyFile(join(release, instructionUpdatesLibraryName), join(output, instructionUpdatesLibraryName));
await chmod(join(output, instructionUpdatesLibraryName), 0o644);
await copyFile(join(release, toolDiscoveryLibraryName), join(output, toolDiscoveryLibraryName));
await chmod(join(output, toolDiscoveryLibraryName), 0o644);
await copyFile(join(release, historyFormatLibraryName), join(output, historyFormatLibraryName));
await chmod(join(output, historyFormatLibraryName), 0o644);
await copyFile(join(release, personalityLibraryName), join(output, personalityLibraryName));
await chmod(join(output, personalityLibraryName), 0o644);
await copyFile(join(release, deliveryPromptsLibraryName), join(output, deliveryPromptsLibraryName));
await chmod(join(output, deliveryPromptsLibraryName), 0o644);
await copyFile(join(release, automationLibraryName), join(output, automationLibraryName));
await chmod(join(output, automationLibraryName), 0o644);
await copyFile(join(release, turnLifecycleLibraryName), join(output, turnLifecycleLibraryName));
await chmod(join(output, turnLifecycleLibraryName), 0o644);
await copyFile(join(release, mcpMaskLibraryName), join(output, mcpMaskLibraryName));
await chmod(join(output, mcpMaskLibraryName), 0o644);
await copyFile(join(release, routineFlowGraphLibraryName), join(output, routineFlowGraphLibraryName));
await chmod(join(output, routineFlowGraphLibraryName), 0o644);
await copyFile(join(release, flatBackgroundLibraryName), join(output, flatBackgroundLibraryName));
await chmod(join(output, flatBackgroundLibraryName), 0o644);
await copyFile(join(release, githubMatchingLibraryName), join(output, githubMatchingLibraryName));
await chmod(join(output, githubMatchingLibraryName), 0o644);
await copyFile(join(release, planContinuationLibraryName), join(output, planContinuationLibraryName));
await chmod(join(output, planContinuationLibraryName), 0o644);
await copyFile(join(release, backendBridgeLibraryName), join(output, backendBridgeLibraryName));
await chmod(join(output, backendBridgeLibraryName), 0o644);
await copyFile(join(release, kimiUsageLibraryName), join(output, kimiUsageLibraryName));
await chmod(join(output, kimiUsageLibraryName), 0o644);
await copyFile(join(release, opencodeConfigLibraryName), join(output, opencodeConfigLibraryName));
await chmod(join(output, opencodeConfigLibraryName), 0o644);
await copyFile(join(release, memoryReviewLibraryName), join(output, memoryReviewLibraryName));
await chmod(join(output, memoryReviewLibraryName), 0o644);
await copyFile(join(release, workspacePathsLibraryName), join(output, workspacePathsLibraryName));
await chmod(join(output, workspacePathsLibraryName), 0o644);
await copyFile(join(release, mcpMediaLibraryName), join(output, mcpMediaLibraryName));
await chmod(join(output, mcpMediaLibraryName), 0o644);
await copyFile(join(release, opencodeDefaultsLibraryName), join(output, opencodeDefaultsLibraryName));
await chmod(join(output, opencodeDefaultsLibraryName), 0o644);
await copyFile(join(release, browserElementPickerLibraryName), join(output, browserElementPickerLibraryName));
await chmod(join(output, browserElementPickerLibraryName), 0o644);
await copyFile(join(release, webhookRoutineLibraryName), join(output, webhookRoutineLibraryName));
await chmod(join(output, webhookRoutineLibraryName), 0o644);
await copyFile(join(release, mcpOauthProxyLibraryName), join(output, mcpOauthProxyLibraryName));
await chmod(join(output, mcpOauthProxyLibraryName), 0o644);
await copyFile(join(release, mcpProbeLibraryName), join(output, mcpProbeLibraryName));
await chmod(join(output, mcpProbeLibraryName), 0o644);
await copyFile(join(release, messagingHistoryStoreLibraryName), join(output, messagingHistoryStoreLibraryName));
await chmod(join(output, messagingHistoryStoreLibraryName), 0o644);
await copyFile(join(release, copyBranchMessagesLibraryName), join(output, copyBranchMessagesLibraryName));
await chmod(join(output, copyBranchMessagesLibraryName), 0o644);
await copyFile(join(release, agentHistoryTransferLibraryName), join(output, agentHistoryTransferLibraryName));
await chmod(join(output, agentHistoryTransferLibraryName), 0o644);
await copyFile(join(release, teamChatStoreLibraryName), join(output, teamChatStoreLibraryName));
await chmod(join(output, teamChatStoreLibraryName), 0o644);
await copyFile(join(release, customAcpAgentsLibraryName), join(output, customAcpAgentsLibraryName));
await chmod(join(output, customAcpAgentsLibraryName), 0o644);
await copyFile(join(release, acpFlavorOpencodeLibraryName), join(output, acpFlavorOpencodeLibraryName));
await chmod(join(output, acpFlavorOpencodeLibraryName), 0o644);
await copyFile(join(release, museProtocolLibraryName), join(output, museProtocolLibraryName));
await chmod(join(output, museProtocolLibraryName), 0o644);
await copyFile(join(release, threadItemsLibraryName), join(output, threadItemsLibraryName));
await chmod(join(output, threadItemsLibraryName), 0o644);
await copyFile(join(release, workflowRunStoreLibraryName), join(output, workflowRunStoreLibraryName));
await chmod(join(output, workflowRunStoreLibraryName), 0o644);
await copyFile(join(release, modelToolsLibraryName), join(output, modelToolsLibraryName));
await chmod(join(output, modelToolsLibraryName), 0o644);
await copyFile(join(release, mcpToolsLibraryName), join(output, mcpToolsLibraryName));
await chmod(join(output, mcpToolsLibraryName), 0o644);
await copyFile(join(release, channelHistoryLibraryName), join(output, channelHistoryLibraryName));
await chmod(join(output, channelHistoryLibraryName), 0o644);
await copyFile(join(release, clientBrowserToolsLibraryName), join(output, clientBrowserToolsLibraryName));
await chmod(join(output, clientBrowserToolsLibraryName), 0o644);
await copyFile(join(release, browserFillFieldsLibraryName), join(output, browserFillFieldsLibraryName));
await chmod(join(output, browserFillFieldsLibraryName), 0o644);
await copyFile(join(release, queueControlsLibraryName), join(output, queueControlsLibraryName));
await chmod(join(output, queueControlsLibraryName), 0o644);
await copyFile(join(release, codexLoginLibraryName), join(output, codexLoginLibraryName));
await chmod(join(output, codexLoginLibraryName), 0o644);
await copyFile(join(release, acpConfigurationLibraryName), join(output, acpConfigurationLibraryName));
await chmod(join(output, acpConfigurationLibraryName), 0o644);
await copyFile(join(release, dashboardToolsLibraryName), join(output, dashboardToolsLibraryName));
await chmod(join(output, dashboardToolsLibraryName), 0o644);
await copyFile(join(release, pathContainmentLibraryName), join(output, pathContainmentLibraryName));
await chmod(join(output, pathContainmentLibraryName), 0o644);
await copyFile(join(release, piMcpNamesLibraryName), join(output, piMcpNamesLibraryName));
await chmod(join(output, piMcpNamesLibraryName), 0o644);
await copyFile(join(release, nearPaymentMessageLibraryName), join(output, nearPaymentMessageLibraryName));
await chmod(join(output, nearPaymentMessageLibraryName), 0o644);
await copyFile(join(release, telegramLinkLibraryName), join(output, telegramLinkLibraryName));
await chmod(join(output, telegramLinkLibraryName), 0o644);
await copyFile(join(release, realtimeLimitLibraryName), join(output, realtimeLimitLibraryName));
await chmod(join(output, realtimeLimitLibraryName), 0o644);
await copyFile(join(release, textFunctionsLibraryName), join(output, textFunctionsLibraryName));
await chmod(join(output, textFunctionsLibraryName), 0o644);
await copyFile(join(release, cursorProjectSlugLibraryName), join(output, cursorProjectSlugLibraryName));
await chmod(join(output, cursorProjectSlugLibraryName), 0o644);
await copyFile(join(release, githubActionsLibraryName), join(output, githubActionsLibraryName));
await chmod(join(output, githubActionsLibraryName), 0o644);
await copyFile(join(release, approvalAutomationLibraryName), join(output, approvalAutomationLibraryName));
await chmod(join(output, approvalAutomationLibraryName), 0o644);
await copyFile(join(release, tlsCertificateErrorsLibraryName), join(output, tlsCertificateErrorsLibraryName));
await chmod(join(output, tlsCertificateErrorsLibraryName), 0o644);
await copyFile(join(release, stableThreadIdLibraryName), join(output, stableThreadIdLibraryName));
await chmod(join(output, stableThreadIdLibraryName), 0o644);
await copyFile(join(release, piWindowsShellLibraryName), join(output, piWindowsShellLibraryName));
await chmod(join(output, piWindowsShellLibraryName), 0o644);
await copyFile(join(release, browserStepLibraryName), join(output, browserStepLibraryName));
await chmod(join(output, browserStepLibraryName), 0o644);
await copyFile(join(release, claudeStoredSignInLibraryName), join(output, claudeStoredSignInLibraryName));
await chmod(join(output, claudeStoredSignInLibraryName), 0o644);
await copyFile(join(release, claudeWorkspaceSandboxLibraryName), join(output, claudeWorkspaceSandboxLibraryName));
await chmod(join(output, claudeWorkspaceSandboxLibraryName), 0o644);
await copyFile(join(release, browserHostTabLibraryName), join(output, browserHostTabLibraryName));
await chmod(join(output, browserHostTabLibraryName), 0o644);
await copyFile(join(release, walCheckpointerLibraryName), join(output, walCheckpointerLibraryName));
await chmod(join(output, walCheckpointerLibraryName), 0o644);
await copyFile(join(release, modelCatalogLibraryName), join(output, modelCatalogLibraryName));
await chmod(join(output, modelCatalogLibraryName), 0o644);
await copyFile(join(release, screenCaptureLibraryName), join(output, screenCaptureLibraryName));
await chmod(join(output, screenCaptureLibraryName), 0o644);
await copyFile(join(release, databaseCheckWorkerLibraryName), join(output, databaseCheckWorkerLibraryName));
await chmod(join(output, databaseCheckWorkerLibraryName), 0o644);
await copyFile(join(release, browserUserClickLibraryName), join(output, browserUserClickLibraryName));
await chmod(join(output, browserUserClickLibraryName), 0o644);
await copyFile(join(release, piKeyProvidersLibraryName), join(output, piKeyProvidersLibraryName));
await chmod(join(output, piKeyProvidersLibraryName), 0o644);
await copyFile(join(release, kimiSignInCheckLibraryName), join(output, kimiSignInCheckLibraryName));
await chmod(join(output, kimiSignInCheckLibraryName), 0o644);
await copyFile(join(release, providerTerminalLoginLibraryName), join(output, providerTerminalLoginLibraryName));
await chmod(join(output, providerTerminalLoginLibraryName), 0o644);
await copyFile(join(release, profileCreationRecoveryLibraryName), join(output, profileCreationRecoveryLibraryName));
await chmod(join(output, profileCreationRecoveryLibraryName), 0o644);
await copyFile(join(release, piMcpStartFailuresLibraryName), join(output, piMcpStartFailuresLibraryName));
await chmod(join(output, piMcpStartFailuresLibraryName), 0o644);
await copyFile(join(release, browserDiagnosticsLibraryName), join(output, browserDiagnosticsLibraryName));
await chmod(join(output, browserDiagnosticsLibraryName), 0o644);
await copyFile(join(release, windowsProcessTreeLibraryName), join(output, windowsProcessTreeLibraryName));
await chmod(join(output, windowsProcessTreeLibraryName), 0o644);
await copyFile(join(release, providerProcessGroupLibraryName), join(output, providerProcessGroupLibraryName));
await chmod(join(output, providerProcessGroupLibraryName), 0o644);
await copyFile(join(release, stepLabelsPathLibraryName), join(output, stepLabelsPathLibraryName));
await chmod(join(output, stepLabelsPathLibraryName), 0o644);
await copyFile(join(release, browserPolicyUrlLibraryName), join(output, browserPolicyUrlLibraryName));
await chmod(join(output, browserPolicyUrlLibraryName), 0o644);
await copyFile(join(release, browserStateUrlLibraryName), join(output, browserStateUrlLibraryName));
await chmod(join(output, browserStateUrlLibraryName), 0o644);
await copyFile(join(release, cursorMcpDisabledLibraryName), join(output, cursorMcpDisabledLibraryName));
await chmod(join(output, cursorMcpDisabledLibraryName), 0o644);
await copyFile(join(release, websiteUrlLibraryName), join(output, websiteUrlLibraryName));
await chmod(join(output, websiteUrlLibraryName), 0o644);
await copyFile(join(release, threadFileHistoryPathsLibraryName), join(output, threadFileHistoryPathsLibraryName));
await chmod(join(output, threadFileHistoryPathsLibraryName), 0o644);
await copyFile(join(release, museLoginLibraryName), join(output, museLoginLibraryName));
await chmod(join(output, museLoginLibraryName), 0o644);
await copyFile(join(release, toolCatalogDiscoveryLibraryName), join(output, toolCatalogDiscoveryLibraryName));
await chmod(join(output, toolCatalogDiscoveryLibraryName), 0o644);
await copyFile(join(release, providerAccountsDefaultLibraryName), join(output, providerAccountsDefaultLibraryName));
await chmod(join(output, providerAccountsDefaultLibraryName), 0o644);
await copyFile(join(release, leadingThoughtSplitLibraryName), join(output, leadingThoughtSplitLibraryName));
await chmod(join(output, leadingThoughtSplitLibraryName), 0o644);
await copyFile(join(release, browserTabDialogLibraryName), join(output, browserTabDialogLibraryName));
await chmod(join(output, browserTabDialogLibraryName), 0o644);
await copyFile(join(release, claudeTurnStartedLibraryName), join(output, claudeTurnStartedLibraryName));
await chmod(join(output, claudeTurnStartedLibraryName), 0o644);
await copyFile(join(release, modelTextCutLibraryName), join(output, modelTextCutLibraryName));
await chmod(join(output, modelTextCutLibraryName), 0o644);
await copyFile(join(release, canvasAspectsLibraryName), join(output, canvasAspectsLibraryName));
await chmod(join(output, canvasAspectsLibraryName), 0o644);
await copyFile(join(release, quietTeammateTurnLibraryName), join(output, quietTeammateTurnLibraryName));
await chmod(join(output, quietTeammateTurnLibraryName), 0o644);
await copyFile(join(release, earlierPlanLibraryName), join(output, earlierPlanLibraryName));
await chmod(join(output, earlierPlanLibraryName), 0o644);
await copyFile(join(release, browserCurrentImageLibraryName), join(output, browserCurrentImageLibraryName));
await chmod(join(output, browserCurrentImageLibraryName), 0o644);
await copyFile(join(release, visibleToolsChoiceLibraryName), join(output, visibleToolsChoiceLibraryName));
await chmod(join(output, visibleToolsChoiceLibraryName), 0o644);
await copyFile(join(release, browserRemainingTimeLibraryName), join(output, browserRemainingTimeLibraryName));
await chmod(join(output, browserRemainingTimeLibraryName), 0o644);
await copyFile(join(release, providerTimeoutCheckLibraryName), join(output, providerTimeoutCheckLibraryName));
await chmod(join(output, providerTimeoutCheckLibraryName), 0o644);
await copyFile(join(release, routineToolResultLibraryName), join(output, routineToolResultLibraryName));
await chmod(join(output, routineToolResultLibraryName), 0o644);
await copyFile(join(release, mcpMaskHoldbackLibraryName), join(output, mcpMaskHoldbackLibraryName));
await chmod(join(output, mcpMaskHoldbackLibraryName), 0o644);
await copyFile(join(release, historyUnknownReferenceLibraryName), join(output, historyUnknownReferenceLibraryName));
await chmod(join(output, historyUnknownReferenceLibraryName), 0o644);
await copyFile(join(release, cliVersionCompareLibraryName), join(output, cliVersionCompareLibraryName));
await chmod(join(output, cliVersionCompareLibraryName), 0o644);
await copyFile(join(release, notConnectedLibraryName), join(output, notConnectedLibraryName));
await chmod(join(output, notConnectedLibraryName), 0o644);
await copyFile(join(release, toolFailureModeLibraryName), join(output, toolFailureModeLibraryName));
await chmod(join(output, toolFailureModeLibraryName), 0o644);
await copyFile(join(release, transcriptParentLibraryName), join(output, transcriptParentLibraryName));
await chmod(join(output, transcriptParentLibraryName), 0o644);
await copyFile(join(release, stepAnswerMergeLibraryName), join(output, stepAnswerMergeLibraryName));
await chmod(join(output, stepAnswerMergeLibraryName), 0o644);
await copyFile(join(release, opencodeDefaultsEnvLibraryName), join(output, opencodeDefaultsEnvLibraryName));
await chmod(join(output, opencodeDefaultsEnvLibraryName), 0o644);
await copyFile(join(release, handoffPageStepLibraryName), join(output, handoffPageStepLibraryName));
await chmod(join(output, handoffPageStepLibraryName), 0o644);
await copyFile(join(release, socksStepLibraryName), join(output, socksStepLibraryName));
await chmod(join(output, socksStepLibraryName), 0o644);
await copyFile(join(release, hookAskReasonLibraryName), join(output, hookAskReasonLibraryName));
await chmod(join(output, hookAskReasonLibraryName), 0o644);
await copyFile(join(release, higgsfieldValuesLibraryName), join(output, higgsfieldValuesLibraryName));
await chmod(join(output, higgsfieldValuesLibraryName), 0o644);
await copyFile(join(release, browserViewportLibraryName), join(output, browserViewportLibraryName));
await chmod(join(output, browserViewportLibraryName), 0o644);
await copyFile(join(release, programClassifyLibraryName), join(output, programClassifyLibraryName));
await chmod(join(output, programClassifyLibraryName), 0o644);
await copyFile(join(release, resultPartsLibraryName), join(output, resultPartsLibraryName));
await chmod(join(output, resultPartsLibraryName), 0o644);
await copyFile(join(release, providerLabelsLibraryName), join(output, providerLabelsLibraryName));
await chmod(join(output, providerLabelsLibraryName), 0o644);
await copyFile(join(release, shellCommandParseLibraryName), join(output, shellCommandParseLibraryName));
await chmod(join(output, shellCommandParseLibraryName), 0o644);
await copyFile(join(release, messageRecipientsLibraryName), join(output, messageRecipientsLibraryName));
await chmod(join(output, messageRecipientsLibraryName), 0o644);
await copyFile(join(release, toolActivityKindLibraryName), join(output, toolActivityKindLibraryName));
await chmod(join(output, toolActivityKindLibraryName), 0o644);
await copyFile(join(release, languageCodesExpandLibraryName), join(output, languageCodesExpandLibraryName));
await chmod(join(output, languageCodesExpandLibraryName), 0o644);
await copyFile(join(release, catalogNamesLibraryName), join(output, catalogNamesLibraryName));
await chmod(join(output, catalogNamesLibraryName), 0o644);
await copyFile(join(release, wordSplitLibraryName), join(output, wordSplitLibraryName));
await chmod(join(output, wordSplitLibraryName), 0o644);
await copyFile(join(release, stepAnswerGapLibraryName), join(output, stepAnswerGapLibraryName));
await chmod(join(output, stepAnswerGapLibraryName), 0o644);
await copyFile(join(release, questionPromptTextLibraryName), join(output, questionPromptTextLibraryName));
await chmod(join(output, questionPromptTextLibraryName), 0o644);
await copyFile(join(release, mcpElicitationLibraryName), join(output, mcpElicitationLibraryName));
await chmod(join(output, mcpElicitationLibraryName), 0o644);
await copyFile(join(release, generatedMediaNamesLibraryName), join(output, generatedMediaNamesLibraryName));
await chmod(join(output, generatedMediaNamesLibraryName), 0o644);
await copyFile(join(release, promptQuestionsProblemLibraryName), join(output, promptQuestionsProblemLibraryName));
await chmod(join(output, promptQuestionsProblemLibraryName), 0o644);
await copyFile(join(release, promptResolutionLibraryName), join(output, promptResolutionLibraryName));
await chmod(join(output, promptResolutionLibraryName), 0o644);
await copyFile(join(release, dynamicPromptResultLibraryName), join(output, dynamicPromptResultLibraryName));
await chmod(join(output, dynamicPromptResultLibraryName), 0o644);
await copyFile(join(release, elicitationFieldOutcomeLibraryName), join(output, elicitationFieldOutcomeLibraryName));
await chmod(join(output, elicitationFieldOutcomeLibraryName), 0o644);
await copyFile(join(release, detachedPromptResultLibraryName), join(output, detachedPromptResultLibraryName));
await chmod(join(output, detachedPromptResultLibraryName), 0o644);
await copyFile(join(release, lateAnswerTextLibraryName), join(output, lateAnswerTextLibraryName));
await chmod(join(output, lateAnswerTextLibraryName), 0o644);
await copyFile(join(release, toolProgressKindLibraryName), join(output, toolProgressKindLibraryName));
await chmod(join(output, toolProgressKindLibraryName), 0o644);
await copyFile(join(release, givenAnswersOrderLibraryName), join(output, givenAnswersOrderLibraryName));
await chmod(join(output, givenAnswersOrderLibraryName), 0o644);
await copyFile(join(release, templateValuesMergeLibraryName), join(output, templateValuesMergeLibraryName));
await chmod(join(output, templateValuesMergeLibraryName), 0o644);
await copyFile(join(release, readableInputsLibraryName), join(output, readableInputsLibraryName));
await chmod(join(output, readableInputsLibraryName), 0o644);
await copyFile(join(release, reownTabLibraryName), join(output, reownTabLibraryName));
await chmod(join(output, reownTabLibraryName), 0o644);
await copyFile(join(release, toolTraceDetailLibraryName), join(output, toolTraceDetailLibraryName));
await chmod(join(output, toolTraceDetailLibraryName), 0o644);
await copyFile(join(release, optionChoiceLibraryName), join(output, optionChoiceLibraryName));
await chmod(join(output, optionChoiceLibraryName), 0o644);
await copyFile(join(release, modeInputsLibraryName), join(output, modeInputsLibraryName));
await chmod(join(output, modeInputsLibraryName), 0o644);
await copyFile(join(release, answerSchemaLibraryName), join(output, answerSchemaLibraryName));
await chmod(join(output, answerSchemaLibraryName), 0o644);
await copyFile(join(release, elicitationOptionsLibraryName), join(output, elicitationOptionsLibraryName));
await chmod(join(output, elicitationOptionsLibraryName), 0o644);
await copyFile(
  join(release, elicitationConsentQuestionLibraryName),
  join(output, elicitationConsentQuestionLibraryName),
);
await chmod(join(output, elicitationConsentQuestionLibraryName), 0o644);
await copyFile(join(release, mcpSignInPageLibraryName), join(output, mcpSignInPageLibraryName));
await chmod(join(output, mcpSignInPageLibraryName), 0o644);
await copyFile(join(release, elicitationFieldQuestionsLibraryName), join(output, elicitationFieldQuestionsLibraryName));
await chmod(join(output, elicitationFieldQuestionsLibraryName), 0o644);
await copyFile(join(release, clientCommandLibraryName), join(output, clientCommandLibraryName));
await chmod(join(output, clientCommandLibraryName), 0o644);
await copyFile(join(release, providerRefusalKindLibraryName), join(output, providerRefusalKindLibraryName));
await chmod(join(output, providerRefusalKindLibraryName), 0o644);
await copyFile(join(release, seatbeltProfileLibraryName), join(output, seatbeltProfileLibraryName));
await chmod(join(output, seatbeltProfileLibraryName), 0o644);
await copyFile(join(release, userFramedTeammateLibraryName), join(output, userFramedTeammateLibraryName));
await chmod(join(output, userFramedTeammateLibraryName), 0o644);
await copyFile(join(release, answerChangedPayloadLibraryName), join(output, answerChangedPayloadLibraryName));
await chmod(join(output, answerChangedPayloadLibraryName), 0o644);
await copyFile(join(release, repairFieldsLibraryName), join(output, repairFieldsLibraryName));
await chmod(join(output, repairFieldsLibraryName), 0o644);
await copyFile(join(release, scanStatementLibraryName), join(output, scanStatementLibraryName));
await chmod(join(output, scanStatementLibraryName), 0o644);
await copyFile(join(release, layoutNodesLibraryName), join(output, layoutNodesLibraryName));
await chmod(join(output, layoutNodesLibraryName), 0o644);
await copyFile(join(release, messagingPromptTextLibraryName), join(output, messagingPromptTextLibraryName));
await chmod(join(output, messagingPromptTextLibraryName), 0o644);
await copyFile(join(release, historyStateRowsLibraryName), join(output, historyStateRowsLibraryName));
await chmod(join(output, historyStateRowsLibraryName), 0o644);
await copyFile(join(release, providerHistoryPageLibraryName), join(output, providerHistoryPageLibraryName));
await chmod(join(output, providerHistoryPageLibraryName), 0o644);
await copyFile(join(release, conversationPruneLibraryName), join(output, conversationPruneLibraryName));
await chmod(join(output, conversationPruneLibraryName), 0o644);
await copyFile(join(release, turnLifecycleStateLibraryName), join(output, turnLifecycleStateLibraryName));
await chmod(join(output, turnLifecycleStateLibraryName), 0o644);
await copyFile(join(release, channelCaptureMessageLibraryName), join(output, channelCaptureMessageLibraryName));
await chmod(join(output, channelCaptureMessageLibraryName), 0o644);
await copyFile(join(release, historyReplayItemsLibraryName), join(output, historyReplayItemsLibraryName));
await chmod(join(output, historyReplayItemsLibraryName), 0o644);
await copyFile(join(release, workflowKnownFieldsLibraryName), join(output, workflowKnownFieldsLibraryName));
await chmod(join(output, workflowKnownFieldsLibraryName), 0o644);
await copyFile(join(release, threadLifecycleParamsLibraryName), join(output, threadLifecycleParamsLibraryName));
await chmod(join(output, threadLifecycleParamsLibraryName), 0o644);
await copyFile(join(release, agentTablesSqlLibraryName), join(output, agentTablesSqlLibraryName));
await chmod(join(output, agentTablesSqlLibraryName), 0o644);
await copyFile(join(release, githubFrameLibraryName), join(output, githubFrameLibraryName));
await chmod(join(output, githubFrameLibraryName), 0o644);
await copyFile(join(release, agentRoutinePublicLibraryName), join(output, agentRoutinePublicLibraryName));
await chmod(join(output, agentRoutinePublicLibraryName), 0o644);
await copyFile(join(release, memoryReviewPlanLibraryName), join(output, memoryReviewPlanLibraryName));
await chmod(join(output, memoryReviewPlanLibraryName), 0o644);
await copyFile(join(release, crmProposedChangeLibraryName), join(output, crmProposedChangeLibraryName));
await chmod(join(output, crmProposedChangeLibraryName), 0o644);
await copyFile(join(release, instructionsResultLibraryName), join(output, instructionsResultLibraryName));
await chmod(join(output, instructionsResultLibraryName), 0o644);
await copyFile(join(release, mailboxStatementsLibraryName), join(output, mailboxStatementsLibraryName));
await chmod(join(output, mailboxStatementsLibraryName), 0o644);
await copyFile(join(release, foldClaudeSubagentLibraryName), join(output, foldClaudeSubagentLibraryName));
await chmod(join(output, foldClaudeSubagentLibraryName), 0o644);
await copyFile(join(release, nextActionsLibraryName), join(output, nextActionsLibraryName));
await chmod(join(output, nextActionsLibraryName), 0o644);
await copyFile(join(release, usageReportAggregateLibraryName), join(output, usageReportAggregateLibraryName));
await chmod(join(output, usageReportAggregateLibraryName), 0o644);
await copyFile(join(release, reconcileClaudeHistoryLibraryName), join(output, reconcileClaudeHistoryLibraryName));
await chmod(join(output, reconcileClaudeHistoryLibraryName), 0o644);
await copyFile(join(release, providerUsageActionsLibraryName), join(output, providerUsageActionsLibraryName));
await chmod(join(output, providerUsageActionsLibraryName), 0o644);
await copyFile(join(release, clearFlatBackgroundLibraryName), join(output, clearFlatBackgroundLibraryName));
await chmod(join(output, clearFlatBackgroundLibraryName), 0o644);
await copyFile(join(release, domQuietScriptLibraryName), join(output, domQuietScriptLibraryName));
await chmod(join(output, domQuietScriptLibraryName), 0o644);
await copyFile(join(release, slackInboundMessageLibraryName), join(output, slackInboundMessageLibraryName));
await chmod(join(output, slackInboundMessageLibraryName), 0o644);
await copyFile(join(release, refusedKindLibraryName), join(output, refusedKindLibraryName));
await chmod(join(output, refusedKindLibraryName), 0o644);
await copyFile(join(release, refusalReasonLibraryName), join(output, refusalReasonLibraryName));
await chmod(join(output, refusalReasonLibraryName), 0o644);
await copyFile(join(release, browserInputActionLibraryName), join(output, browserInputActionLibraryName));
await chmod(join(output, browserInputActionLibraryName), 0o644);
await copyFile(join(release, channelDraftLibraryName), join(output, channelDraftLibraryName));
await chmod(join(output, channelDraftLibraryName), 0o644);
await copyFile(join(release, requestedBackupModelsLibraryName), join(output, requestedBackupModelsLibraryName));
await chmod(join(output, requestedBackupModelsLibraryName), 0o644);
await copyFile(
  join(release, boundedConversationSnapshotLibraryName),
  join(output, boundedConversationSnapshotLibraryName),
);
await chmod(join(output, boundedConversationSnapshotLibraryName), 0o644);
await copyFile(join(release, fitRuntimeSnapshotLibraryName), join(output, fitRuntimeSnapshotLibraryName));
await chmod(join(output, fitRuntimeSnapshotLibraryName), 0o644);
await copyFile(join(release, attentionQueueBuildLibraryName), join(output, attentionQueueBuildLibraryName));
await chmod(join(output, attentionQueueBuildLibraryName), 0o644);
await copyFile(join(release, loopbackHostLibraryName), join(output, loopbackHostLibraryName));
await chmod(join(output, loopbackHostLibraryName), 0o644);
await copyFile(join(release, browserButtonMaskLibraryName), join(output, browserButtonMaskLibraryName));
await chmod(join(output, browserButtonMaskLibraryName), 0o644);
await copyFile(join(release, damagedDatabaseCodeLibraryName), join(output, damagedDatabaseCodeLibraryName));
await chmod(join(output, damagedDatabaseCodeLibraryName), 0o644);
await copyFile(join(release, providerCheckTimeoutLibraryName), join(output, providerCheckTimeoutLibraryName));
await chmod(join(output, providerCheckTimeoutLibraryName), 0o644);
await copyFile(join(release, quietRoutineRunLibraryName), join(output, quietRoutineRunLibraryName));
await chmod(join(output, quietRoutineRunLibraryName), 0o644);
await copyFile(join(release, webhookReceiptCutoffLibraryName), join(output, webhookReceiptCutoffLibraryName));
await chmod(join(output, webhookReceiptCutoffLibraryName), 0o644);
await copyFile(join(release, resultTextLibraryName), join(output, resultTextLibraryName));
await chmod(join(output, resultTextLibraryName), 0o644);
await copyFile(join(release, channelResultIdLibraryName), join(output, channelResultIdLibraryName));
await chmod(join(output, channelResultIdLibraryName), 0o644);
await copyFile(join(release, acpAgentCheckLibraryName), join(output, acpAgentCheckLibraryName));
await chmod(join(output, acpAgentCheckLibraryName), 0o644);
await copyFile(join(release, appServerClientLibraryName), join(output, appServerClientLibraryName));
await chmod(join(output, appServerClientLibraryName), 0o644);
await copyFile(join(release, grokClientLibraryName), join(output, grokClientLibraryName));
await chmod(join(output, grokClientLibraryName), 0o644);
await copyFile(join(release, museDaemonClientLibraryName), join(output, museDaemonClientLibraryName));
await chmod(join(output, museDaemonClientLibraryName), 0o644);
await copyFile(join(release, providerHistoryImportLibraryName), join(output, providerHistoryImportLibraryName));
await chmod(join(output, providerHistoryImportLibraryName), 0o644);
await copyFile(join(release, workflowFoldersStoreLibraryName), join(output, workflowFoldersStoreLibraryName));
await chmod(join(output, workflowFoldersStoreLibraryName), 0o644);
await copyFile(join(release, agentServiceLibraryName), join(output, agentServiceLibraryName));
await chmod(join(output, agentServiceLibraryName), 0o644);
await copyFile(join(release, piCustomEndpointsLibraryName), join(output, piCustomEndpointsLibraryName));
await chmod(join(output, piCustomEndpointsLibraryName), 0o644);
await copyFile(join(release, toolRouterLibraryName), join(output, toolRouterLibraryName));
await chmod(join(output, toolRouterLibraryName), 0o644);
await copyFile(join(release, channelImagesLibraryName), join(output, channelImagesLibraryName));
await chmod(join(output, channelImagesLibraryName), 0o644);
await copyFile(join(release, cliLauncherLibraryName), join(output, cliLauncherLibraryName));
await chmod(join(output, cliLauncherLibraryName), 0o644);
await copyFile(join(release, channelServiceLibraryName), join(output, channelServiceLibraryName));
await chmod(join(output, channelServiceLibraryName), 0o644);
await copyFile(join(release, acpDaemonClientLibraryName), join(output, acpDaemonClientLibraryName));
await chmod(join(output, acpDaemonClientLibraryName), 0o644);
await copyFile(join(release, piClientLibraryName), join(output, piClientLibraryName));
await chmod(join(output, piClientLibraryName), 0o644);
await copyFile(join(release, warmGenerationsLibraryName), join(output, warmGenerationsLibraryName));
await chmod(join(output, warmGenerationsLibraryName), 0o644);
await copyFile(join(release, claudeDaemonClientLibraryName), join(output, claudeDaemonClientLibraryName));
await chmod(join(output, claudeDaemonClientLibraryName), 0o644);
await copyFile(join(release, agentRosterLibraryName), join(output, agentRosterLibraryName));
await chmod(join(output, agentRosterLibraryName), 0o644);
await copyFile(join(release, conversationReadStoreLibraryName), join(output, conversationReadStoreLibraryName));
await chmod(join(output, conversationReadStoreLibraryName), 0o644);
await copyFile(join(release, messagingServiceLibraryName), join(output, messagingServiceLibraryName));
await chmod(join(output, messagingServiceLibraryName), 0o644);
await copyFile(join(release, imageGenRuntimeLibraryName), join(output, imageGenRuntimeLibraryName));
await chmod(join(output, imageGenRuntimeLibraryName), 0o644);
await copyFile(join(release, messagingThreadsLibraryName), join(output, messagingThreadsLibraryName));
await chmod(join(output, messagingThreadsLibraryName), 0o644);
await copyFile(join(release, cliLoginFlowLibraryName), join(output, cliLoginFlowLibraryName));
await chmod(join(output, cliLoginFlowLibraryName), 0o644);
await copyFile(join(release, pendingServerRequestsLibraryName), join(output, pendingServerRequestsLibraryName));
await chmod(join(output, pendingServerRequestsLibraryName), 0o644);
await copyFile(join(release, deltaBufferLibraryName), join(output, deltaBufferLibraryName));
await chmod(join(output, deltaBufferLibraryName), 0o644);
await copyFile(join(release, museClientLibraryName), join(output, museClientLibraryName));
await chmod(join(output, museClientLibraryName), 0o644);
await copyFile(join(release, agentDatabaseSupervisorLibraryName), join(output, agentDatabaseSupervisorLibraryName));
await chmod(join(output, agentDatabaseSupervisorLibraryName), 0o644);
await copyFile(join(release, usageLimitGateLibraryName), join(output, usageLimitGateLibraryName));
await chmod(join(output, usageLimitGateLibraryName), 0o644);
await copyFile(join(release, mcpGatewayLibraryName), join(output, mcpGatewayLibraryName));
await chmod(join(output, mcpGatewayLibraryName), 0o644);
await copyFile(join(release, instructionsDaemonLibraryName), join(output, instructionsDaemonLibraryName));
await chmod(join(output, instructionsDaemonLibraryName), 0o644);
await copyFile(join(release, providerAccountsLibraryName), join(output, providerAccountsLibraryName));
await chmod(join(output, providerAccountsLibraryName), 0o644);
await copyFile(join(release, userFilesBytesLibraryName), join(output, userFilesBytesLibraryName));
await chmod(join(output, userFilesBytesLibraryName), 0o644);
await copyFile(join(release, piRpcLibraryName), join(output, piRpcLibraryName));
await chmod(join(output, piRpcLibraryName), 0o644);
await copyFile(join(release, perfProbeLibraryName), join(output, perfProbeLibraryName));
await chmod(join(output, perfProbeLibraryName), 0o644);
await copyFile(join(release, browserConsentLibraryName), join(output, browserConsentLibraryName));
await chmod(join(output, browserConsentLibraryName), 0o644);
await copyFile(join(release, acpConnectionLibraryName), join(output, acpConnectionLibraryName));
await chmod(join(output, acpConnectionLibraryName), 0o644);
await copyFile(join(release, agentApiKeysLibraryName), join(output, agentApiKeysLibraryName));
await chmod(join(output, agentApiKeysLibraryName), 0o644);
await copyFile(join(release, browserScriptLibraryName), join(output, browserScriptLibraryName));
await chmod(join(output, browserScriptLibraryName), 0o644);
await copyFile(join(release, clientBrowserCallLibraryName), join(output, clientBrowserCallLibraryName));
await chmod(join(output, clientBrowserCallLibraryName), 0o644);
await copyFile(join(release, acpSignInLibraryName), join(output, acpSignInLibraryName));
await chmod(join(output, acpSignInLibraryName), 0o644);
await copyFile(join(release, canConfineProcessesLibraryName), join(output, canConfineProcessesLibraryName));
await chmod(join(output, canConfineProcessesLibraryName), 0o644);
await copyFile(join(release, browserToolTimeoutLibraryName), join(output, browserToolTimeoutLibraryName));
await chmod(join(output, browserToolTimeoutLibraryName), 0o644);
await copyFile(join(release, keptQuietAnswerLibraryName), join(output, keptQuietAnswerLibraryName));
await chmod(join(output, keptQuietAnswerLibraryName), 0o644);
await copyFile(join(release, grokHomeLibraryName), join(output, grokHomeLibraryName));
await chmod(join(output, grokHomeLibraryName), 0o644);
await copyFile(join(release, opencodeModelFallbackLibraryName), join(output, opencodeModelFallbackLibraryName));
await chmod(join(output, opencodeModelFallbackLibraryName), 0o644);
await copyFile(join(release, imageSizeMemoryLibraryName), join(output, imageSizeMemoryLibraryName));
await chmod(join(output, imageSizeMemoryLibraryName), 0o644);
await copyFile(join(release, coalescedStepLibraryName), join(output, coalescedStepLibraryName));
await chmod(join(output, coalescedStepLibraryName), 0o644);
await copyFile(join(release, walCheckpointDueLibraryName), join(output, walCheckpointDueLibraryName));
await chmod(join(output, walCheckpointDueLibraryName), 0o644);
await copyFile(join(release, workflowLayoutLibraryName), join(output, workflowLayoutLibraryName));
await chmod(join(output, workflowLayoutLibraryName), 0o644);
await copyFile(join(release, claudeHelpersLibraryName), join(output, claudeHelpersLibraryName));
await chmod(join(output, claudeHelpersLibraryName), 0o644);
await copyFile(join(release, acpHelpersLibraryName), join(output, acpHelpersLibraryName));
await chmod(join(output, acpHelpersLibraryName), 0o644);
await copyFile(join(release, claudeWeeklyLibraryName), join(output, claudeWeeklyLibraryName));
await chmod(join(output, claudeWeeklyLibraryName), 0o644);
await copyFile(join(release, workflowScheduleRecordLibraryName), join(output, workflowScheduleRecordLibraryName));
await chmod(join(output, workflowScheduleRecordLibraryName), 0o644);
await copyFile(join(release, tokenizeSqlLibraryName), join(output, tokenizeSqlLibraryName));
await chmod(join(output, tokenizeSqlLibraryName), 0o644);
await copyFile(join(release, museStateErrorLibraryName), join(output, museStateErrorLibraryName));
await chmod(join(output, museStateErrorLibraryName), 0o644);
await copyFile(join(release, domQuietLibraryName), join(output, domQuietLibraryName));
await chmod(join(output, domQuietLibraryName), 0o644);
await copyFile(join(release, conversationSnapshotsLibraryName), join(output, conversationSnapshotsLibraryName));
await chmod(join(output, conversationSnapshotsLibraryName), 0o644);
await copyFile(join(release, channelGraphLibraryName), join(output, channelGraphLibraryName));
await chmod(join(output, channelGraphLibraryName), 0o644);
await copyFile(join(release, browserActionsLibraryName), join(output, browserActionsLibraryName));
await chmod(join(output, browserActionsLibraryName), 0o644);
await copyFile(join(release, browserProxyParseLibraryName), join(output, browserProxyParseLibraryName));
await chmod(join(output, browserProxyParseLibraryName), 0o644);
await copyFile(join(release, workflowActionsLibraryName), join(output, workflowActionsLibraryName));
await chmod(join(output, workflowActionsLibraryName), 0o644);
await copyFile(join(release, crmStripeLibraryName), join(output, crmStripeLibraryName));
await chmod(join(output, crmStripeLibraryName), 0o644);
await copyFile(join(release, migrationHarnessLibraryName), join(output, migrationHarnessLibraryName));
await chmod(join(output, migrationHarnessLibraryName), 0o644);
await copyFile(join(release, antigravityKeyLibraryName), join(output, antigravityKeyLibraryName));
await chmod(join(output, antigravityKeyLibraryName), 0o644);
await copyFile(join(release, opencodeWindowsShellLibraryName), join(output, opencodeWindowsShellLibraryName));
await chmod(join(output, opencodeWindowsShellLibraryName), 0o644);
await copyFile(join(release, piEndpointsLibraryName), join(output, piEndpointsLibraryName));
await chmod(join(output, piEndpointsLibraryName), 0o644);
await copyFile(join(release, crmDecodeLibraryName), join(output, crmDecodeLibraryName));
await chmod(join(output, crmDecodeLibraryName), 0o644);
await copyFile(join(release, codexDaemonLibraryName), join(output, codexDaemonLibraryName));
await chmod(join(output, codexDaemonLibraryName), 0o644);
await copyFile(join(release, browserCdpInputLibraryName), join(output, browserCdpInputLibraryName));
await chmod(join(output, browserCdpInputLibraryName), 0o644);
await copyFile(join(release, mcpOauthProviderLibraryName), join(output, mcpOauthProviderLibraryName));
await chmod(join(output, mcpOauthProviderLibraryName), 0o644);
await copyFile(join(release, providerDriversLibraryName), join(output, providerDriversLibraryName));
await chmod(join(output, providerDriversLibraryName), 0o644);
await copyFile(join(release, databaseSchemaLibraryName), join(output, databaseSchemaLibraryName));
await chmod(join(output, databaseSchemaLibraryName), 0o644);
await copyFile(join(release, piRefusalLibraryName), join(output, piRefusalLibraryName));
await chmod(join(output, piRefusalLibraryName), 0o644);
await copyFile(join(release, promptCacheEnvLibraryName), join(output, promptCacheEnvLibraryName));
await chmod(join(output, promptCacheEnvLibraryName), 0o644);
await copyFile(join(release, workflowScheduleOutputLibraryName), join(output, workflowScheduleOutputLibraryName));
await chmod(join(output, workflowScheduleOutputLibraryName), 0o644);
await copyFile(join(release, whatsappArchiveLibraryName), join(output, whatsappArchiveLibraryName));
await chmod(join(output, whatsappArchiveLibraryName), 0o644);
await copyFile(join(release, filteredRecentLibraryName), join(output, filteredRecentLibraryName));
await chmod(join(output, filteredRecentLibraryName), 0o644);
await copyFile(join(release, attachmentLineLibraryName), join(output, attachmentLineLibraryName));
await chmod(join(output, attachmentLineLibraryName), 0o644);
await copyFile(join(release, homeDirectoriesLibraryName), join(output, homeDirectoriesLibraryName));
await chmod(join(output, homeDirectoriesLibraryName), 0o644);
await copyFile(join(release, cliVersionGatesLibraryName), join(output, cliVersionGatesLibraryName));
await chmod(join(output, cliVersionGatesLibraryName), 0o644);
await copyFile(join(release, storageFailureLibraryName), join(output, storageFailureLibraryName));
await chmod(join(output, storageFailureLibraryName), 0o644);
await copyFile(join(release, githubObjectKeyLibraryName), join(output, githubObjectKeyLibraryName));
await chmod(join(output, githubObjectKeyLibraryName), 0o644);
await copyFile(join(release, clearedOpencodeKeyLibraryName), join(output, clearedOpencodeKeyLibraryName));
await chmod(join(output, clearedOpencodeKeyLibraryName), 0o644);
await copyFile(join(release, webProtocolLibraryName), join(output, webProtocolLibraryName));
await chmod(join(output, webProtocolLibraryName), 0o644);
await copyFile(join(release, claudePlanKeepLibraryName), join(output, claudePlanKeepLibraryName));
await chmod(join(output, claudePlanKeepLibraryName), 0o644);
await copyFile(join(release, retiredSessionHistoryLibraryName), join(output, retiredSessionHistoryLibraryName));
await chmod(join(output, retiredSessionHistoryLibraryName), 0o644);
await copyFile(join(release, beforeDeadlineLibraryName), join(output, beforeDeadlineLibraryName));
await chmod(join(output, beforeDeadlineLibraryName), 0o644);
await copyFile(join(release, inheritedProfileLibraryName), join(output, inheritedProfileLibraryName));
await chmod(join(output, inheritedProfileLibraryName), 0o644);
await copyFile(join(release, noticeEventsLibraryName), join(output, noticeEventsLibraryName));
await chmod(join(output, noticeEventsLibraryName), 0o644);
await copyFile(join(release, piServerKeysLibraryName), join(output, piServerKeysLibraryName));
await chmod(join(output, piServerKeysLibraryName), 0o644);
await copyFile(join(release, workflowAccessBuildersLibraryName), join(output, workflowAccessBuildersLibraryName));
await chmod(join(output, workflowAccessBuildersLibraryName), 0o644);
await copyFile(join(release, standingProfileLibraryName), join(output, standingProfileLibraryName));
await chmod(join(output, standingProfileLibraryName), 0o644);
await copyFile(join(release, stoppedConnectionTextLibraryName), join(output, stoppedConnectionTextLibraryName));
await chmod(join(output, stoppedConnectionTextLibraryName), 0o644);
await copyFile(join(release, networkFailureLibraryName), join(output, networkFailureLibraryName));
await chmod(join(output, networkFailureLibraryName), 0o644);
await copyFile(join(release, codexModelsUrlLibraryName), join(output, codexModelsUrlLibraryName));
await chmod(join(output, codexModelsUrlLibraryName), 0o644);
await copyFile(join(release, claudeExcludedMessageLibraryName), join(output, claudeExcludedMessageLibraryName));
await chmod(join(output, claudeExcludedMessageLibraryName), 0o644);
await copyFile(join(release, duplicationVisibleLibraryName), join(output, duplicationVisibleLibraryName));
await chmod(join(output, duplicationVisibleLibraryName), 0o644);
await copyFile(join(release, liveVoiceClassifyLibraryName), join(output, liveVoiceClassifyLibraryName));
await chmod(join(output, liveVoiceClassifyLibraryName), 0o644);
await copyFile(join(release, runnableChoiceLibraryName), join(output, runnableChoiceLibraryName));
await chmod(join(output, runnableChoiceLibraryName), 0o644);
await copyFile(join(release, generatedMediaLibraryName), join(output, generatedMediaLibraryName));
await chmod(join(output, generatedMediaLibraryName), 0o644);
await copyFile(join(release, workflowProviderLibraryName), join(output, workflowProviderLibraryName));
await chmod(join(output, workflowProviderLibraryName), 0o644);
await copyFile(join(release, quietPredicatesLibraryName), join(output, quietPredicatesLibraryName));
await chmod(join(output, quietPredicatesLibraryName), 0o644);
await copyFile(join(release, whatsappMentionsLibraryName), join(output, whatsappMentionsLibraryName));
await chmod(join(output, whatsappMentionsLibraryName), 0o644);
await copyFile(join(release, messagingPromptBuilderLibraryName), join(output, messagingPromptBuilderLibraryName));
await chmod(join(output, messagingPromptBuilderLibraryName), 0o644);
await copyFile(join(release, chatFailureReasonLibraryName), join(output, chatFailureReasonLibraryName));
await chmod(join(output, chatFailureReasonLibraryName), 0o644);
await copyFile(join(release, clientTabsLibraryName), join(output, clientTabsLibraryName));
await chmod(join(output, clientTabsLibraryName), 0o644);
await copyFile(join(release, githubMatchingLibraryName), join(output, githubMatchingLibraryName));
await chmod(join(output, githubMatchingLibraryName), 0o644);
await copyFile(join(release, claudeTerminalToolsLibraryName), join(output, claudeTerminalToolsLibraryName));
await chmod(join(output, claudeTerminalToolsLibraryName), 0o644);
await copyFile(join(release, modelTextLibraryName), join(output, modelTextLibraryName));
await chmod(join(output, modelTextLibraryName), 0o644);
await copyFile(join(release, jsonlLibraryName), join(output, jsonlLibraryName));
await chmod(join(output, jsonlLibraryName), 0o644);
await copyFile(join(release, finishCheckLibraryName), join(output, finishCheckLibraryName));
await chmod(join(output, finishCheckLibraryName), 0o644);
await copyFile(join(release, stepLabelsLibraryName), join(output, stepLabelsLibraryName));
await chmod(join(output, stepLabelsLibraryName), 0o644);
await copyFile(join(release, promptsLibraryName), join(output, promptsLibraryName));
await chmod(join(output, promptsLibraryName), 0o644);
await copyFile(join(release, usagePricingLibraryName), join(output, usagePricingLibraryName));
await chmod(join(output, usagePricingLibraryName), 0o644);
await copyFile(join(release, replyMaskLibraryName), join(output, replyMaskLibraryName));
await chmod(join(output, replyMaskLibraryName), 0o644);
await copyFile(join(release, networkAddressLibraryName), join(output, networkAddressLibraryName));
await chmod(join(output, networkAddressLibraryName), 0o644);
await copyFile(join(release, stderrDiagnosticsLibraryName), join(output, stderrDiagnosticsLibraryName));
await chmod(join(output, stderrDiagnosticsLibraryName), 0o644);
await copyFile(join(release, leadingThoughtLibraryName), join(output, leadingThoughtLibraryName));
await chmod(join(output, leadingThoughtLibraryName), 0o644);
await copyFile(join(release, claudeContextLibraryName), join(output, claudeContextLibraryName));
await chmod(join(output, claudeContextLibraryName), 0o644);
await copyFile(join(release, providerDiagnosticsLibraryName), join(output, providerDiagnosticsLibraryName));
await chmod(join(output, providerDiagnosticsLibraryName), 0o644);
await copyFile(join(release, imageGenerationLibraryName), join(output, imageGenerationLibraryName));
await chmod(join(output, imageGenerationLibraryName), 0o644);
await copyFile(join(release, providerStatusLibraryName), join(output, providerStatusLibraryName));
await chmod(join(output, providerStatusLibraryName), 0o644);
await copyFile(join(release, sessionSettingsLibraryName), join(output, sessionSettingsLibraryName));
await chmod(join(output, sessionSettingsLibraryName), 0o644);
await copyFile(join(release, homeSkillsLibraryName), join(output, homeSkillsLibraryName));
await chmod(join(output, homeSkillsLibraryName), 0o644);
await copyFile(join(release, mcpShapesLibraryName), join(output, mcpShapesLibraryName));
await chmod(join(output, mcpShapesLibraryName), 0o644);
await copyFile(join(release, threadFilesLibraryName), join(output, threadFilesLibraryName));
await chmod(join(output, threadFilesLibraryName), 0o644);
await copyFile(join(release, schemaTypedLibraryName), join(output, schemaTypedLibraryName));
await chmod(join(output, schemaTypedLibraryName), 0o644);
await copyFile(join(release, advertisedSchemaLibraryName), join(output, advertisedSchemaLibraryName));
await chmod(join(output, advertisedSchemaLibraryName), 0o644);
await copyFile(join(release, passwordVaultLibraryName), join(output, passwordVaultLibraryName));
await chmod(join(output, passwordVaultLibraryName), 0o644);
await copyFile(join(release, answerFilesLibraryName), join(output, answerFilesLibraryName));
await chmod(join(output, answerFilesLibraryName), 0o644);
await copyFile(join(release, codexPromptSettingsLibraryName), join(output, codexPromptSettingsLibraryName));
await chmod(join(output, codexPromptSettingsLibraryName), 0o644);
await copyFile(join(release, cliShapesLibraryName), join(output, cliShapesLibraryName));
await chmod(join(output, cliShapesLibraryName), 0o644);
await copyFile(join(release, unknownAgentLibraryName), join(output, unknownAgentLibraryName));
await chmod(join(output, unknownAgentLibraryName), 0o644);
await copyFile(join(release, planApprovalLibraryName), join(output, planApprovalLibraryName));
await chmod(join(output, planApprovalLibraryName), 0o644);
await copyFile(join(release, memoryChangesLibraryName), join(output, memoryChangesLibraryName));
await chmod(join(output, memoryChangesLibraryName), 0o644);
await copyFile(join(release, structuredOutputLibraryName), join(output, structuredOutputLibraryName));
await chmod(join(output, structuredOutputLibraryName), 0o644);
await copyFile(join(release, backgroundModelLibraryName), join(output, backgroundModelLibraryName));
await chmod(join(output, backgroundModelLibraryName), 0o644);
await copyFile(join(release, planUpdatesLibraryName), join(output, planUpdatesLibraryName));
await chmod(join(output, planUpdatesLibraryName), 0o644);
await copyFile(join(release, browserCdpValuesLibraryName), join(output, browserCdpValuesLibraryName));
await chmod(join(output, browserCdpValuesLibraryName), 0o644);
await copyFile(join(release, sideQuestionLibraryName), join(output, sideQuestionLibraryName));
await chmod(join(output, sideQuestionLibraryName), 0o644);
await copyFile(join(release, encodedModelIdLibraryName), join(output, encodedModelIdLibraryName));
await chmod(join(output, encodedModelIdLibraryName), 0o644);
await copyFile(join(release, toolCallIdempotencyLibraryName), join(output, toolCallIdempotencyLibraryName));
await chmod(join(output, toolCallIdempotencyLibraryName), 0o644);
await copyFile(join(release, browserIdentityLibraryName), join(output, browserIdentityLibraryName));
await chmod(join(output, browserIdentityLibraryName), 0o644);
await copyFile(join(release, browserSessionCookiesLibraryName), join(output, browserSessionCookiesLibraryName));
await chmod(join(output, browserSessionCookiesLibraryName), 0o644);
await copyFile(join(release, workflowErrorsLibraryName), join(output, workflowErrorsLibraryName));
await chmod(join(output, workflowErrorsLibraryName), 0o644);
await copyFile(join(release, messageRunIdsLibraryName), join(output, messageRunIdsLibraryName));
await chmod(join(output, messageRunIdsLibraryName), 0o644);
await copyFile(join(release, handoffStepsLibraryName), join(output, handoffStepsLibraryName));
await chmod(join(output, handoffStepsLibraryName), 0o644);
await copyFile(join(release, skillLearningLibraryName), join(output, skillLearningLibraryName));
await chmod(join(output, skillLearningLibraryName), 0o644);
await copyFile(join(release, browserShortcutsLibraryName), join(output, browserShortcutsLibraryName));
await chmod(join(output, browserShortcutsLibraryName), 0o644);
await copyFile(join(release, acpAgentCommandLibraryName), join(output, acpAgentCommandLibraryName));
await chmod(join(output, acpAgentCommandLibraryName), 0o644);
await copyFile(join(release, settingLinksLibraryName), join(output, settingLinksLibraryName));
await chmod(join(output, settingLinksLibraryName), 0o644);
await copyFile(join(release, browserPolicyLibraryName), join(output, browserPolicyLibraryName));
await chmod(join(output, browserPolicyLibraryName), 0o644);
await copyFile(join(release, turnTracesLibraryName), join(output, turnTracesLibraryName));
await chmod(join(output, turnTracesLibraryName), 0o644);
await copyFile(join(release, memorySitesLibraryName), join(output, memorySitesLibraryName));
await chmod(join(output, memorySitesLibraryName), 0o644);
await copyFile(join(release, kimiRegionLibraryName), join(output, kimiRegionLibraryName));
await chmod(join(output, kimiRegionLibraryName), 0o644);
await copyFile(join(release, messageDeletionLibraryName), join(output, messageDeletionLibraryName));
await chmod(join(output, messageDeletionLibraryName), 0o644);
await copyFile(join(release, acpSharedLibraryName), join(output, acpSharedLibraryName));
await chmod(join(output, acpSharedLibraryName), 0o644);
await copyFile(join(release, codexApiModelsLibraryName), join(output, codexApiModelsLibraryName));
await chmod(join(output, codexApiModelsLibraryName), 0o644);
await copyFile(join(release, modelChoiceLibraryName), join(output, modelChoiceLibraryName));
await chmod(join(output, modelChoiceLibraryName), 0o644);
await copyFile(join(release, browserStateShapesLibraryName), join(output, browserStateShapesLibraryName));
await chmod(join(output, browserStateShapesLibraryName), 0o644);
await copyFile(join(release, skillSuggestionLibraryName), join(output, skillSuggestionLibraryName));
await chmod(join(output, skillSuggestionLibraryName), 0o644);
await copyFile(join(release, routineToolsLibraryName), join(output, routineToolsLibraryName));
await chmod(join(output, routineToolsLibraryName), 0o644);
await copyFile(join(release, turnContextLibraryName), join(output, turnContextLibraryName));
await chmod(join(output, turnContextLibraryName), 0o644);
await copyFile(join(release, grokMediaLibraryName), join(output, grokMediaLibraryName));
await chmod(join(output, grokMediaLibraryName), 0o644);
await copyFile(join(release, visualPageTextLibraryName), join(output, visualPageTextLibraryName));
await chmod(join(output, visualPageTextLibraryName), 0o644);
await copyFile(join(release, hermesSettingsLibraryName), join(output, hermesSettingsLibraryName));
await chmod(join(output, hermesSettingsLibraryName), 0o644);
await copyFile(join(release, accountPoolLibraryName), join(output, accountPoolLibraryName));
await chmod(join(output, accountPoolLibraryName), 0o644);
await copyFile(join(release, accountUsageLibraryName), join(output, accountUsageLibraryName));
await chmod(join(output, accountUsageLibraryName), 0o644);
await copyFile(join(release, instructionsChangesLibraryName), join(output, instructionsChangesLibraryName));
await chmod(join(output, instructionsChangesLibraryName), 0o644);
await copyFile(join(release, mcpSchemaLoopsLibraryName), join(output, mcpSchemaLoopsLibraryName));
await chmod(join(output, mcpSchemaLoopsLibraryName), 0o644);
await copyFile(join(release, agentClientLibraryName), join(output, agentClientLibraryName));
await chmod(join(output, agentClientLibraryName), 0o644);
await copyFile(join(release, clineModelsLibraryName), join(output, clineModelsLibraryName));
await chmod(join(output, clineModelsLibraryName), 0o644);
await copyFile(join(release, dashboardRefresherLibraryName), join(output, dashboardRefresherLibraryName));
await chmod(join(output, dashboardRefresherLibraryName), 0o644);
await copyFile(join(release, browserLocationLibraryName), join(output, browserLocationLibraryName));
await chmod(join(output, browserLocationLibraryName), 0o644);
await copyFile(join(release, piMessagesLibraryName), join(output, piMessagesLibraryName));
await chmod(join(output, piMessagesLibraryName), 0o644);
await copyFile(join(release, browserCursorLibraryName), join(output, browserCursorLibraryName));
await chmod(join(output, browserCursorLibraryName), 0o644);
await copyFile(join(release, providerKeyChecksLibraryName), join(output, providerKeyChecksLibraryName));
await chmod(join(output, providerKeyChecksLibraryName), 0o644);
await copyFile(join(release, routineTimerLibraryName), join(output, routineTimerLibraryName));
await chmod(join(output, routineTimerLibraryName), 0o644);
await copyFile(join(release, browserRecorderLibraryName), join(output, browserRecorderLibraryName));
await chmod(join(output, browserRecorderLibraryName), 0o644);
await copyFile(join(release, claudeUserConfigLibraryName), join(output, claudeUserConfigLibraryName));
await chmod(join(output, claudeUserConfigLibraryName), 0o644);
await copyFile(join(release, limitedBodyLibraryName), join(output, limitedBodyLibraryName));
await chmod(join(output, limitedBodyLibraryName), 0o644);
await copyFile(join(release, fileErrorsLibraryName), join(output, fileErrorsLibraryName));
await chmod(join(output, fileErrorsLibraryName), 0o644);
await copyFile(join(release, framePacingLibraryName), join(output, framePacingLibraryName));
await chmod(join(output, framePacingLibraryName), 0o644);
await copyFile(join(release, browserRecorderPermissionLibraryName), join(output, browserRecorderPermissionLibraryName));
await chmod(join(output, browserRecorderPermissionLibraryName), 0o644);
await copyFile(join(release, processOutputLibraryName), join(output, processOutputLibraryName));
await chmod(join(output, processOutputLibraryName), 0o644);
await copyFile(join(release, acpSessionSteeringLibraryName), join(output, acpSessionSteeringLibraryName));
await chmod(join(output, acpSessionSteeringLibraryName), 0o644);
await copyFile(join(release, versionedJsonLibraryName), join(output, versionedJsonLibraryName));
await chmod(join(output, versionedJsonLibraryName), 0o644);
await copyFile(join(release, messagingChunksLibraryName), join(output, messagingChunksLibraryName));
await chmod(join(output, messagingChunksLibraryName), 0o644);
await copyFile(join(release, cacheExpiryCompactionLibraryName), join(output, cacheExpiryCompactionLibraryName));
await chmod(join(output, cacheExpiryCompactionLibraryName), 0o644);
await copyFile(join(release, legacyMessageLibraryName), join(output, legacyMessageLibraryName));
await chmod(join(output, legacyMessageLibraryName), 0o644);
await copyFile(join(release, usageReadGateLibraryName), join(output, usageReadGateLibraryName));
await chmod(join(output, usageReadGateLibraryName), 0o644);
await copyFile(join(release, sunraCatalogLibraryName), join(output, sunraCatalogLibraryName));
await chmod(join(output, sunraCatalogLibraryName), 0o644);
await copyFile(join(release, channelRepliesLibraryName), join(output, channelRepliesLibraryName));
await chmod(join(output, channelRepliesLibraryName), 0o644);
await copyFile(join(release, browserToolInputLibraryName), join(output, browserToolInputLibraryName));
await chmod(join(output, browserToolInputLibraryName), 0o644);
await copyFile(join(release, codexIdleSessionsLibraryName), join(output, codexIdleSessionsLibraryName));
await chmod(join(output, codexIdleSessionsLibraryName), 0o644);
await copyFile(join(release, providerSignInWaitsLibraryName), join(output, providerSignInWaitsLibraryName));
await chmod(join(output, providerSignInWaitsLibraryName), 0o644);
await copyFile(join(release, runtimeSnapshotLibraryName), join(output, runtimeSnapshotLibraryName));
await chmod(join(output, runtimeSnapshotLibraryName), 0o644);
await copyFile(join(release, agentSqlRulesLibraryName), join(output, agentSqlRulesLibraryName));
await chmod(join(output, agentSqlRulesLibraryName), 0o644);
await copyFile(join(release, workflowFileOwnersLibraryName), join(output, workflowFileOwnersLibraryName));
await chmod(join(output, workflowFileOwnersLibraryName), 0o644);
await copyFile(join(release, turnSlotsLibraryName), join(output, turnSlotsLibraryName));
await chmod(join(output, turnSlotsLibraryName), 0o644);
await copyFile(join(release, databaseRowsLibraryName), join(output, databaseRowsLibraryName));
await chmod(join(output, databaseRowsLibraryName), 0o644);
await copyFile(join(release, handoffHistoryLibraryName), join(output, handoffHistoryLibraryName));
await chmod(join(output, handoffHistoryLibraryName), 0o644);
await copyFile(join(release, routineStartRetryLibraryName), join(output, routineStartRetryLibraryName));
await chmod(join(output, routineStartRetryLibraryName), 0o644);
await copyFile(join(release, channelManagementLibraryName), join(output, channelManagementLibraryName));
await chmod(join(output, channelManagementLibraryName), 0o644);
await copyFile(join(release, channelRequestReturnsLibraryName), join(output, channelRequestReturnsLibraryName));
await chmod(join(output, channelRequestReturnsLibraryName), 0o644);
await copyFile(join(release, toolGuidanceLibraryName), join(output, toolGuidanceLibraryName));
await chmod(join(output, toolGuidanceLibraryName), 0o644);
await copyFile(join(release, browserPageRequestsLibraryName), join(output, browserPageRequestsLibraryName));
await chmod(join(output, browserPageRequestsLibraryName), 0o644);
await copyFile(join(release, browserControlLibraryName), join(output, browserControlLibraryName));
await chmod(join(output, browserControlLibraryName), 0o644);
await copyFile(join(release, threadMessageOrderLibraryName), join(output, threadMessageOrderLibraryName));
await chmod(join(output, threadMessageOrderLibraryName), 0o644);
await copyFile(join(release, browserControlSessionsLibraryName), join(output, browserControlSessionsLibraryName));
await chmod(join(output, browserControlSessionsLibraryName), 0o644);
await copyFile(join(release, webhookTriggerLibraryName), join(output, webhookTriggerLibraryName));
await chmod(join(output, webhookTriggerLibraryName), 0o644);
await copyFile(join(release, memoryHoldLibraryName), join(output, memoryHoldLibraryName));
await chmod(join(output, memoryHoldLibraryName), 0o644);
await copyFile(join(release, attentionClipLibraryName), join(output, attentionClipLibraryName));
await chmod(join(output, attentionClipLibraryName), 0o644);
await copyFile(join(release, browserSettleLibraryName), join(output, browserSettleLibraryName));
await chmod(join(output, browserSettleLibraryName), 0o644);
await copyFile(join(release, discordMatchingLibraryName), join(output, discordMatchingLibraryName));
await chmod(join(output, discordMatchingLibraryName), 0o644);
await copyFile(join(release, idleThreadPoolLibraryName), join(output, idleThreadPoolLibraryName));
await chmod(join(output, idleThreadPoolLibraryName), 0o644);
await copyFile(join(release, slackMatchingLibraryName), join(output, slackMatchingLibraryName));
await chmod(join(output, slackMatchingLibraryName), 0o644);
await copyFile(join(release, storedFileTextLibraryName), join(output, storedFileTextLibraryName));
await chmod(join(output, storedFileTextLibraryName), 0o644);
await copyFile(join(release, telegramMatchingLibraryName), join(output, telegramMatchingLibraryName));
await chmod(join(output, telegramMatchingLibraryName), 0o644);
await copyFile(join(release, dashboardCountsLibraryName), join(output, dashboardCountsLibraryName));
await chmod(join(output, dashboardCountsLibraryName), 0o644);
await copyFile(join(release, githubOutputLibraryName), join(output, githubOutputLibraryName));
await chmod(join(output, githubOutputLibraryName), 0o644);
await copyFile(join(release, browserCardFillLibraryName), join(output, browserCardFillLibraryName));
await chmod(join(output, browserCardFillLibraryName), 0o644);
await copyFile(join(release, hostedSiteEventsLibraryName), join(output, hostedSiteEventsLibraryName));
await chmod(join(output, hostedSiteEventsLibraryName), 0o644);
await copyFile(join(release, sidebarAgentOrderLibraryName), join(output, sidebarAgentOrderLibraryName));
await chmod(join(output, sidebarAgentOrderLibraryName), 0o644);
await copyFile(join(release, agentWaitsLibraryName), join(output, agentWaitsLibraryName));
await chmod(join(output, agentWaitsLibraryName), 0o644);
await copyFile(join(release, sidebarFolderTreeLibraryName), join(output, sidebarFolderTreeLibraryName));
await chmod(join(output, sidebarFolderTreeLibraryName), 0o644);
await copyFile(join(release, browserProfilesLibraryName), join(output, browserProfilesLibraryName));
await chmod(join(output, browserProfilesLibraryName), 0o644);
await copyFile(join(release, crmDatesLibraryName), join(output, crmDatesLibraryName));
await chmod(join(output, crmDatesLibraryName), 0o644);
await copyFile(join(release, crmAgentViewLibraryName), join(output, crmAgentViewLibraryName));
await chmod(join(output, crmAgentViewLibraryName), 0o644);
await copyFile(join(release, antigravityTokenLibraryName), join(output, antigravityTokenLibraryName));
await chmod(join(output, antigravityTokenLibraryName), 0o644);
await copyFile(join(release, threadSummariesLibraryName), join(output, threadSummariesLibraryName));
await chmod(join(output, threadSummariesLibraryName), 0o644);
await copyFile(join(release, workflowAccessLibraryName), join(output, workflowAccessLibraryName));
await chmod(join(output, workflowAccessLibraryName), 0o644);
await copyFile(join(release, discordEventsLibraryName), join(output, discordEventsLibraryName));
await chmod(join(output, discordEventsLibraryName), 0o644);
await copyFile(join(release, memoryReviewCursorsLibraryName), join(output, memoryReviewCursorsLibraryName));
await chmod(join(output, memoryReviewCursorsLibraryName), 0o644);
await copyFile(join(release, deletedThreadMessagesLibraryName), join(output, deletedThreadMessagesLibraryName));
await chmod(join(output, deletedThreadMessagesLibraryName), 0o644);
await copyFile(join(release, slackEventsLibraryName), join(output, slackEventsLibraryName));
await chmod(join(output, slackEventsLibraryName), 0o644);
await copyFile(join(release, pinnedThreadMessagesLibraryName), join(output, pinnedThreadMessagesLibraryName));
await chmod(join(output, pinnedThreadMessagesLibraryName), 0o644);
await copyFile(join(release, telegramRenderLibraryName), join(output, telegramRenderLibraryName));
await chmod(join(output, telegramRenderLibraryName), 0o644);
await copyFile(join(release, hostedSiteEventLogLibraryName), join(output, hostedSiteEventLogLibraryName));
await chmod(join(output, hostedSiteEventLogLibraryName), 0o644);
await copyFile(join(release, telegramChatsLibraryName), join(output, telegramChatsLibraryName));
await chmod(join(output, telegramChatsLibraryName), 0o644);
await copyFile(join(release, messagePinsLibraryName), join(output, messagePinsLibraryName));
await chmod(join(output, messagePinsLibraryName), 0o644);
await copyFile(join(release, slackRenderLibraryName), join(output, slackRenderLibraryName));
await chmod(join(output, slackRenderLibraryName), 0o644);
await copyFile(join(release, storageUsageQueriesLibraryName), join(output, storageUsageQueriesLibraryName));
await chmod(join(output, storageUsageQueriesLibraryName), 0o644);
await copyFile(join(release, workflowAnswersLibraryName), join(output, workflowAnswersLibraryName));
await chmod(join(output, workflowAnswersLibraryName), 0o644);
await copyFile(join(release, whatsappRenderLibraryName), join(output, whatsappRenderLibraryName));
await chmod(join(output, whatsappRenderLibraryName), 0o644);
await copyFile(join(release, routineCheckScriptLibraryName), join(output, routineCheckScriptLibraryName));
await chmod(join(output, routineCheckScriptLibraryName), 0o644);
await copyFile(join(release, retentionPrunerLibraryName), join(output, retentionPrunerLibraryName));
await chmod(join(output, retentionPrunerLibraryName), 0o644);
await copyFile(join(release, routineRecordsLibraryName), join(output, routineRecordsLibraryName));
await chmod(join(output, routineRecordsLibraryName), 0o644);
await copyFile(join(release, messagingToolsLibraryName), join(output, messagingToolsLibraryName));
await chmod(join(output, messagingToolsLibraryName), 0o644);
await copyFile(join(release, browserSnapshotDeliveryLibraryName), join(output, browserSnapshotDeliveryLibraryName));
await chmod(join(output, browserSnapshotDeliveryLibraryName), 0o644);
await copyFile(join(release, usageCollectionLibraryName), join(output, usageCollectionLibraryName));
await chmod(join(output, usageCollectionLibraryName), 0o644);
await copyFile(join(release, profileToolsLibraryName), join(output, profileToolsLibraryName));
await chmod(join(output, profileToolsLibraryName), 0o644);
await copyFile(join(release, acpAgentScanLibraryName), join(output, acpAgentScanLibraryName));
await chmod(join(output, acpAgentScanLibraryName), 0o644);
await copyFile(join(release, codexArchiveRetriesLibraryName), join(output, codexArchiveRetriesLibraryName));
await chmod(join(output, codexArchiveRetriesLibraryName), 0o644);
await copyFile(join(release, feedbackWithdrawalLibraryName), join(output, feedbackWithdrawalLibraryName));
await chmod(join(output, feedbackWithdrawalLibraryName), 0o644);
await copyFile(join(release, whatsappEventsLibraryName), join(output, whatsappEventsLibraryName));
await chmod(join(output, whatsappEventsLibraryName), 0o644);
await copyFile(join(release, userBrowsingLogLibraryName), join(output, userBrowsingLogLibraryName));
await chmod(join(output, userBrowsingLogLibraryName), 0o644);
await copyFile(join(release, whatsappSessionLibraryName), join(output, whatsappSessionLibraryName));
await chmod(join(output, whatsappSessionLibraryName), 0o644);
await copyFile(join(release, deleteAgentLibraryName), join(output, deleteAgentLibraryName));
await chmod(join(output, deleteAgentLibraryName), 0o644);
await copyFile(join(release, acpSubagentUpdatesLibraryName), join(output, acpSubagentUpdatesLibraryName));
await chmod(join(output, acpSubagentUpdatesLibraryName), 0o644);
await copyFile(join(release, subagentUpdatesLibraryName), join(output, subagentUpdatesLibraryName));
await chmod(join(output, subagentUpdatesLibraryName), 0o644);
await copyFile(join(release, kimiCodeCarryOverLibraryName), join(output, kimiCodeCarryOverLibraryName));
await chmod(join(output, kimiCodeCarryOverLibraryName), 0o644);
await copyFile(join(release, agentUsageLibraryName), join(output, agentUsageLibraryName));
await chmod(join(output, agentUsageLibraryName), 0o644);
await copyFile(join(release, providerModelsLibraryName), join(output, providerModelsLibraryName));
await chmod(join(output, providerModelsLibraryName), 0o644);
await copyFile(join(release, threadMessageFoldLibraryName), join(output, threadMessageFoldLibraryName));
await chmod(join(output, threadMessageFoldLibraryName), 0o644);
await copyFile(join(release, conversationReadStateLibraryName), join(output, conversationReadStateLibraryName));
await chmod(join(output, conversationReadStateLibraryName), 0o644);
await copyFile(join(release, routineResultStoreLibraryName), join(output, routineResultStoreLibraryName));
await chmod(join(output, routineResultStoreLibraryName), 0o644);
await copyFile(join(release, routineFlowStoreLibraryName), join(output, routineFlowStoreLibraryName));
await chmod(join(output, routineFlowStoreLibraryName), 0o644);
await copyFile(join(release, agentWaitStoreLibraryName), join(output, agentWaitStoreLibraryName));
await chmod(join(output, agentWaitStoreLibraryName), 0o644);
await copyFile(join(release, workflowGitHubStoreLibraryName), join(output, workflowGitHubStoreLibraryName));
await chmod(join(output, workflowGitHubStoreLibraryName), 0o644);
await copyFile(join(release, webhookRouteStoreLibraryName), join(output, webhookRouteStoreLibraryName));
await chmod(join(output, webhookRouteStoreLibraryName), 0o644);
await copyFile(join(release, crmSourceStoreLibraryName), join(output, crmSourceStoreLibraryName));
await chmod(join(output, crmSourceStoreLibraryName), 0o644);
await copyFile(join(release, routineStoreLibraryName), join(output, routineStoreLibraryName));
await chmod(join(output, routineStoreLibraryName), 0o644);
await copyFile(join(release, messagingStoreLibraryName), join(output, messagingStoreLibraryName));
await chmod(join(output, messagingStoreLibraryName), 0o644);
await copyFile(join(release, agentMemoryStoreLibraryName), join(output, agentMemoryStoreLibraryName));
await chmod(join(output, agentMemoryStoreLibraryName), 0o644);
await copyFile(join(release, memoryStoreLibraryName), join(output, memoryStoreLibraryName));
await chmod(join(output, memoryStoreLibraryName), 0o644);
await copyFile(join(release, providerAccountStoreLibraryName), join(output, providerAccountStoreLibraryName));
await chmod(join(output, providerAccountStoreLibraryName), 0o644);
await copyFile(join(release, agentThreadStoreLibraryName), join(output, agentThreadStoreLibraryName));
await chmod(join(output, agentThreadStoreLibraryName), 0o644);
await copyFile(join(release, workflowStoreLibraryName), join(output, workflowStoreLibraryName));
await chmod(join(output, workflowStoreLibraryName), 0o644);
await copyFile(join(release, channelStoreLibraryName), join(output, channelStoreLibraryName));
await chmod(join(output, channelStoreLibraryName), 0o644);
await copyFile(join(release, claudeHistoryLibraryName), join(output, claudeHistoryLibraryName));
await chmod(join(output, claudeHistoryLibraryName), 0o644);
await copyFile(join(release, threadEventCompactionLibraryName), join(output, threadEventCompactionLibraryName));
await chmod(join(output, threadEventCompactionLibraryName), 0o644);
await copyFile(join(release, mcpServerStoreLibraryName), join(output, mcpServerStoreLibraryName));
await chmod(join(output, mcpServerStoreLibraryName), 0o644);
await copyFile(join(release, agentStoreLibraryName), join(output, agentStoreLibraryName));
await chmod(join(output, agentStoreLibraryName), 0o644);
await copyFile(join(release, protocolLibraryName), join(output, protocolLibraryName));
await chmod(join(output, protocolLibraryName), 0o644);
await copyFile(join(release, acpFlavorLibraryName), join(output, acpFlavorLibraryName));
await chmod(join(output, acpFlavorLibraryName), 0o644);
await copyFile(join(release, conversationQueriesLibraryName), join(output, conversationQueriesLibraryName));
await chmod(join(output, conversationQueriesLibraryName), 0o644);
await copyFile(join(release, acpFlavorAntigravityLibraryName), join(output, acpFlavorAntigravityLibraryName));
await chmod(join(output, acpFlavorAntigravityLibraryName), 0o644);
await copyFile(join(release, providerHistoryStoreLibraryName), join(output, providerHistoryStoreLibraryName));
await chmod(join(output, providerHistoryStoreLibraryName), 0o644);
await copyFile(join(release, agentTasksLibraryName), join(output, agentTasksLibraryName));
await chmod(join(output, agentTasksLibraryName), 0o644);
await copyFile(join(release, threadReplayLibraryName), join(output, threadReplayLibraryName));
await chmod(join(output, threadReplayLibraryName), 0o644);
await copyFile(join(release, telegramUpdatesLibraryName), join(output, telegramUpdatesLibraryName));
await chmod(join(output, telegramUpdatesLibraryName), 0o644);
await copyFile(join(release, messagingHelpersLibraryName), join(output, messagingHelpersLibraryName));
await chmod(join(output, messagingHelpersLibraryName), 0o644);
await copyFile(join(release, whatsappDriverLibraryName), join(output, whatsappDriverLibraryName));
await chmod(join(output, whatsappDriverLibraryName), 0o644);
await copyFile(join(release, providerSessionsLibraryName), join(output, providerSessionsLibraryName));
await chmod(join(output, providerSessionsLibraryName), 0o644);
await copyFile(join(release, browserChallengeLibraryName), join(output, browserChallengeLibraryName));
await chmod(join(output, browserChallengeLibraryName), 0o644);
await copyFile(join(release, antigravityUsageLibraryName), join(output, antigravityUsageLibraryName));
await chmod(join(output, antigravityUsageLibraryName), 0o644);
await copyFile(join(release, providerUsageParsersLibraryName), join(output, providerUsageParsersLibraryName));
await chmod(join(output, providerUsageParsersLibraryName), 0o644);
await copyFile(join(release, customEndpointsLibraryName), join(output, customEndpointsLibraryName));
await chmod(join(output, customEndpointsLibraryName), 0o644);
await copyFile(join(release, mcpStdioRelayLibraryName), join(output, mcpStdioRelayLibraryName));
await chmod(join(output, mcpStdioRelayLibraryName), 0o644);
await copyFile(join(release, browserNavigationLibraryName), join(output, browserNavigationLibraryName));
await chmod(join(output, browserNavigationLibraryName), 0o644);
await copyFile(join(release, browserElementNotesLibraryName), join(output, browserElementNotesLibraryName));
await chmod(join(output, browserElementNotesLibraryName), 0o644);
await copyFile(join(release, workspaceSandboxLibraryName), join(output, workspaceSandboxLibraryName));
await chmod(join(output, workspaceSandboxLibraryName), 0o644);
await copyFile(join(release, workspaceInstructionsLibraryName), join(output, workspaceInstructionsLibraryName));
await chmod(join(output, workspaceInstructionsLibraryName), 0o644);
await copyFile(join(release, browserPressGuardLibraryName), join(output, browserPressGuardLibraryName));
await chmod(join(output, browserPressGuardLibraryName), 0o644);
await copyFile(join(release, slackWebApiLibraryName), join(output, slackWebApiLibraryName));
await chmod(join(output, slackWebApiLibraryName), 0o644);
await copyFile(join(release, providerTempLibraryName), join(output, providerTempLibraryName));
await chmod(join(output, providerTempLibraryName), 0o644);
await copyFile(join(release, threadLifecycleLibraryName), join(output, threadLifecycleLibraryName));
await chmod(join(output, threadLifecycleLibraryName), 0o644);
await copyFile(join(release, localMcpBridgeLibraryName), join(output, localMcpBridgeLibraryName));
await chmod(join(output, localMcpBridgeLibraryName), 0o644);
await copyFile(join(release, browserUnsentTextLibraryName), join(output, browserUnsentTextLibraryName));
await chmod(join(output, browserUnsentTextLibraryName), 0o644);
await copyFile(join(release, creditMediaLibraryName), join(output, creditMediaLibraryName));
await chmod(join(output, creditMediaLibraryName), 0o644);
await copyFile(join(release, higgsfieldMediaLibraryName), join(output, higgsfieldMediaLibraryName));
await chmod(join(output, higgsfieldMediaLibraryName), 0o644);
await copyFile(join(release, sunraMediaLibraryName), join(output, sunraMediaLibraryName));
await chmod(join(output, sunraMediaLibraryName), 0o644);
await copyFile(join(release, workflowWalkTextLibraryName), join(output, workflowWalkTextLibraryName));
await chmod(join(output, workflowWalkTextLibraryName), 0o644);
await copyFile(join(release, mediaCatalogLibraryName), join(output, mediaCatalogLibraryName));
await chmod(join(output, mediaCatalogLibraryName), 0o644);
await copyFile(join(release, providerRuntimeLibraryName), join(output, providerRuntimeLibraryName));
await chmod(join(output, providerRuntimeLibraryName), 0o644);
await copyFile(join(release, mailboxStoreLibraryName), join(output, mailboxStoreLibraryName));
await chmod(join(output, mailboxStoreLibraryName), 0o644);
await copyFile(join(release, attachmentFilesLibraryName), join(output, attachmentFilesLibraryName));
await chmod(join(output, attachmentFilesLibraryName), 0o644);
await copyFile(join(release, databaseCoreLibraryName), join(output, databaseCoreLibraryName));
await chmod(join(output, databaseCoreLibraryName), 0o644);
await copyFile(join(release, browserHostLibraryName), join(output, browserHostLibraryName));
await chmod(join(output, browserHostLibraryName), 0o644);
await copyFile(join(release, conversationWriterKeysLibraryName), join(output, conversationWriterKeysLibraryName));
await chmod(join(output, conversationWriterKeysLibraryName), 0o644);
await copyFile(join(release, contextCompactionLibraryName), join(output, contextCompactionLibraryName));
await chmod(join(output, contextCompactionLibraryName), 0o644);
await copyFile(join(release, browserCaptureLibraryName), join(output, browserCaptureLibraryName));
await chmod(join(output, browserCaptureLibraryName), 0o644);
await copyFile(join(release, usageReportHelpersLibraryName), join(output, usageReportHelpersLibraryName));
await chmod(join(output, usageReportHelpersLibraryName), 0o644);
await copyFile(join(release, cliCodeLoginLibraryName), join(output, cliCodeLoginLibraryName));
await chmod(join(output, cliCodeLoginLibraryName), 0o644);
await copyFile(join(release, agentFoldersToolLibraryName), join(output, agentFoldersToolLibraryName));
await chmod(join(output, agentFoldersToolLibraryName), 0o644);
await copyFile(join(release, agentInterruptToolLibraryName), join(output, agentInterruptToolLibraryName));
await chmod(join(output, agentInterruptToolLibraryName), 0o644);
await copyFile(join(release, channelAgentToolsLibraryName), join(output, channelAgentToolsLibraryName));
await chmod(join(output, channelAgentToolsLibraryName), 0o644);
await copyFile(join(release, browserScreenshotFileLibraryName), join(output, browserScreenshotFileLibraryName));
await chmod(join(output, browserScreenshotFileLibraryName), 0o644);
await copyFile(join(release, conversationSearchWorkerLibraryName), join(output, conversationSearchWorkerLibraryName));
await chmod(join(output, conversationSearchWorkerLibraryName), 0o644);
await copyFile(join(release, attentionRegistryLibraryName), join(output, attentionRegistryLibraryName));
await chmod(join(output, attentionRegistryLibraryName), 0o644);
await copyFile(join(release, drainSchedulerLibraryName), join(output, drainSchedulerLibraryName));
await chmod(join(output, drainSchedulerLibraryName), 0o644);
await copyFile(join(release, mailboxSyncLibraryName), join(output, mailboxSyncLibraryName));
await chmod(join(output, mailboxSyncLibraryName), 0o644);
await copyFile(join(release, conversationRuntimeLibraryName), join(output, conversationRuntimeLibraryName));
await chmod(join(output, conversationRuntimeLibraryName), 0o644);
await copyFile(join(release, avatarFileLibraryName), join(output, avatarFileLibraryName));
await chmod(join(output, avatarFileLibraryName), 0o644);
await copyFile(join(release, bootRecoveryLibraryName), join(output, bootRecoveryLibraryName));
await chmod(join(output, bootRecoveryLibraryName), 0o644);
await copyFile(join(release, browserUploadsLibraryName), join(output, browserUploadsLibraryName));
await chmod(join(output, browserUploadsLibraryName), 0o644);
await copyFile(join(release, browserCdpSnapshotLibraryName), join(output, browserCdpSnapshotLibraryName));
await chmod(join(output, browserCdpSnapshotLibraryName), 0o644);
await copyFile(join(release, whatsappChatsLibraryName), join(output, whatsappChatsLibraryName));
await chmod(join(output, whatsappChatsLibraryName), 0o644);
await copyFile(join(release, whatsappLoopGuardLibraryName), join(output, whatsappLoopGuardLibraryName));
await chmod(join(output, whatsappLoopGuardLibraryName), 0o644);
await copyFile(join(release, whatsappSendersLibraryName), join(output, whatsappSendersLibraryName));
await chmod(join(output, whatsappSendersLibraryName), 0o644);
await copyFile(join(release, higgsfieldCatalogLibraryName), join(output, higgsfieldCatalogLibraryName));
await chmod(join(output, higgsfieldCatalogLibraryName), 0o644);
await copyFile(join(release, libraryFoldersLibraryName), join(output, libraryFoldersLibraryName));
await chmod(join(output, libraryFoldersLibraryName), 0o644);
await copyFile(join(release, codexModelSourceLibraryName), join(output, codexModelSourceLibraryName));
await chmod(join(output, codexModelSourceLibraryName), 0o644);
for (const name of binaries) {
  await copyFile(join(release, name), join(output, name));
  await chmod(join(output, name), 0o755);
}

const metadataText = execFileSync("cargo", ["metadata", "--format-version", "1", "--manifest-path", manifestPath], {
  encoding: "utf8",
});
const parsed = JSON.parse(metadataText);
if (!isMetadata(parsed)) throw new Error("Cargo returned an invalid metadata document.");
const licensesDir = join(output, "licenses");
await mkdir(licensesDir, { recursive: true });
const entries: LicenseEntry[] = [];
for (const pkg of parsed.packages) {
  if (pkg.name.startsWith("openbot-")) continue;
  const sourceRoot = dirname(pkg.manifest_path);
  const files = (await readdir(sourceRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /^(license|notice)/iu.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const copied: string[] = [];
  for (const file of files) {
    const name = `${pkg.name}-${pkg.version}-${file}`;
    await copyFile(join(sourceRoot, file), join(licensesDir, name));
    copied.push(name);
  }
  if (pkg.name === "ring") {
    for (const file of ["LICENSE-APACHE", "LICENSE-MIT"]) {
      const source = join(sourceRoot, "src", "polyfill", "once_cell", file);
      const name = `${pkg.name}-${pkg.version}-once_cell-${file}`;
      await copyFile(source, join(licensesDir, name));
      copied.push(name);
    }
  }
  entries.push({
    name: pkg.name,
    version: pkg.version,
    license: pkg.license ?? "see crate manifest",
    files: copied,
  });
}
entries.sort((left, right) => left.name.localeCompare(right.name) || left.version.localeCompare(right.version));
await writeFile(join(licensesDir, "manifest.json"), `${JSON.stringify(entries, null, 2)}\n`);
await writeFile(
  join(licensesDir, "README.txt"),
  "This folder holds the license texts of the Rust crates linked into the OpenBot native binaries. The manifest names each crate, its declared license and its files. Crates with no license file are covered by the license expression in the crate manifest. SQLite is compiled from the public domain amalgamation by libsqlite3-sys.\n",
);

createOpenBotLogger("stage-native").info(`Staged native binaries for ${target} in ${output}.`);
