import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CRM_TEXT_FIELDS, type CrmActivity, type CrmPrivateField } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import agent from "../native/openbot-native/agent.json";
import daemon from "../native/openbot-native/daemon-events.json";
import messages from "../native/openbot-native/messages.json";
import mutations from "../native/openbot-native/mutations.json";
import protocol from "../native/openbot-native/protocol.json";
import queries from "../native/openbot-native/queries.json";
import { generationInstructions, generationSettings, toolHandling } from "../src/backend/agent/agent-catalog";
import { operations as drain } from "../src/backend/agent/drain-scheduler-native";
import { textKeyParamsNative } from "../src/backend/browser-cdp-input-native";
import type { CrmAgentRecord, CrmAgentValue } from "../src/backend/crm/crm-agent-view";
import { crmCompactNative, crmFormatAmountNative, projectActivity } from "../src/backend/crm/crm-agent-view-native";
import type { CrmDetails } from "../src/backend/crm/crm-store";
import {
  claudeThinking,
  type DaemonProfile,
  decodeDaemonFrame,
  directDeltaMethod,
  directTerminal,
  directToolEvent,
  museHistoryGroups,
} from "../src/backend/daemon-frame";
import { readColumns } from "../src/backend/database/database-rows";
import { mutationSql, prepareMutation } from "../src/backend/database/mutation";
import { readSql } from "../src/backend/database/read-query";
import { messagingTranslationsNative } from "../src/backend/messaging/messaging-catalog";
import { decodeProcessReply } from "../src/backend/native-process-reply";
import { projectReply, protocolChecksum, type Reply } from "../src/backend/native-protocol";
import { nativeStringFilter } from "../src/backend/native-request";
import { workflowProjection } from "../src/backend/workflows/workflow-native";
import { checkImageInterrupt } from "./native-image-interrupt";

function crmActivityProjectionNative(kind: string, field: string | null, hidden: ReadonlySet<CrmPrivateField>) {
  if (process.env.OPENBOT_CRM_AGENT_VIEW_DISABLED === "1") return undefined;
  const result = projectActivity(JSON.stringify({ kind, field, hidden: [...hidden], textFields: CRM_TEXT_FIELDS }));
  if (!result) return undefined;
  try {
    return projectReply("crmActivityProjection", JSON.parse(result));
  } catch {
    return undefined;
  }
}

function activityProjection(kind: string, field: string | null, hidden: Hidden): Reply<"crmActivityProjection"> {
  const native = crmActivityProjectionNative(kind, field, hidden);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}
function compact(record: { [key: string]: CrmAgentValue | undefined }): CrmAgentRecord {
  const native = crmCompactNative(record);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
function formatCrmAmount(minor: number, currency: string): string {
  const exponent = crmCurrencyExponent(currency);
  const native = crmFormatAmountNative(minor, currency, exponent);
  if (native !== undefined) return native;
  throw new Error("Native operation is unavailable.");
}
type Hidden = ReadonlySet<CrmPrivateField>;
const exponents = new Map<string, number>();
function crmCurrencyExponent(currency: string): number {
  const known = exponents.get(currency);
  if (known !== undefined) return known;
  let exponent = 2;
  try {
    exponent =
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {}
  exponents.set(currency, exponent);
  return exponent;
}
const CRM_HIDDEN = "hidden";

function crmActivityView(activity: CrmActivity, hidden: Hidden): CrmAgentRecord | null {
  const field = activity.details.field;
  const projection = activityProjection(activity.kind, isString(field) ? field : null, hidden);
  if (projection.skip) return null;
  const details: CrmDetails = { ...activity.details };
  if (projection.hideFromTo) {
    details.from = CRM_HIDDEN;
    details.to = CRM_HIDDEN;
  }
  for (const key of projection.drop) delete details[key];
  const currency = details.currency;
  if (isString(currency)) {
    for (const key of projection.amountKeys) {
      const value = details[key];
      if (isNumber(value)) details[key === "amountMinor" ? "amount" : key] = formatCrmAmount(value, currency);
    }
    if (field === "amountMinor") details.field = "amount";
    delete details.amountMinor;
    delete details.currency;
  }
  const actor = activity.actor;
  return compact({
    at: activity.createdAt,
    kind: activity.kind,
    by: actor.kind === "person" ? (actor.name ?? "owner") : actor.id,
    proposedBy: activity.proposedBy,
    ...details,
  });
}

function digest(catalog: DynamicRecord) {
  return createHash("sha256").update(JSON.stringify(catalog)).digest("hex");
}

function disabled<T>(key: string, run: () => T) {
  const prior = process.env[key];
  process.env[key] = "1";
  try {
    return run();
  } finally {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  }
}

function document(text: string | null | undefined) {
  assert.equal(typeof text, "string");
  assert.ok(text);
  const value = JSON.parse(text);
  if (typeof value === "string" || Array.isArray(value) || isDynamicRecord(value)) return value;
  throw new TypeError();
}

function checkStatements(
  symbol: "openbot_native_mutation_v1" | "openbot_native_read_query_v1",
  catalog: Record<string, { lines: string[]; arguments: object }>,
) {
  const render = nativeStringFilter(symbol);
  const checksum = digest(catalog);
  for (const [name, spec] of Object.entries(catalog)) {
    const fields = Object.keys(spec.arguments).map((slot) => `field_${slot}_á_$&`);
    const expected = spec.lines.join("\n").replace(/@\{(\d+)\}/gu, (_, slot: string) => {
      const value = fields[Number(slot)];
      assert.ok(value);
      return value;
    });
    assert.equal(render(JSON.stringify([checksum, name, fields])), expected, name);
    assert.equal(render(JSON.stringify([checksum, name, [...fields, "unexpected"]])), null);
    assert.equal(render(JSON.stringify(["old", name, fields])), null);
  }
  return Object.keys(catalog).length;
}

function checkDatabase() {
  const write = checkStatements("openbot_native_mutation_v1", mutations);
  const read = checkStatements("openbot_native_read_query_v1", queries);
  const columns = nativeStringFilter("openbot_native_columns_v1");
  let projections = 0;
  for (const [name, rule] of Object.entries(protocol.responses)) {
    if (!("columns" in rule)) continue;
    const schema = Object.entries(rule.schema.shape);
    const values = schema.map(([key, spec], i) => ("nullable" in spec ? null : "text" in spec ? `${key} 文` : i + 0.5));
    const expected = Object.fromEntries(schema.map(([key], i) => [key, values[i]]));
    const prefix = `${protocolChecksum()}\n${name}\n`;
    assert.deepEqual(document(columns(prefix + JSON.stringify(values))), expected, name);
    assert.equal(columns(`${prefix}[]`), null);
    assert.equal(columns(prefix + JSON.stringify(values.map(() => false))), null);
    projections++;
  }
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE projection_channels(channel_id TEXT PRIMARY KEY, channel_json TEXT NOT NULL)");
    const upsert = prepareMutation(db, "channelStore.upsertChannels");
    const readChannel = db.prepare("SELECT channel_json FROM projection_channels WHERE channel_id = ?");
    upsert.run("a", "original");
    db.exec("BEGIN");
    upsert.run("a", "updated");
    assert.equal(readChannel.get("a")?.channel_json, "updated");
    prepareMutation(db, "channelStore.deleteChannels").run("a");
    assert.equal(readChannel.get("a"), undefined);
    db.exec("ROLLBACK");
    assert.equal(readChannel.get("a")?.channel_json, "original");
    const sql = () => mutationSql("channelStore.upsertChannels");
    assert.equal(sql(), disabled("OPENBOT_MUTATION_DISABLED", sql));
    const select = () => readSql("providerHistoryImport.storedTurnMessages", "?, ?");
    assert.equal(select(), disabled("OPENBOT_READ_QUERY_DISABLED", select));
    const row = () => readColumns({ id: "ñ", thread_id: "t", other: 1n }, "columns.decodeSessionRow.id");
    assert.deepEqual(row(), { id: "ñ", thread_id: "t" });
    assert.deepEqual(row(), disabled("OPENBOT_DATABASE_ROWS_DISABLED", row));
    assert.throws(() => readColumns({ id: "a" }, "columns.decodeSessionRow.id"), /Invalid SQLite column thread_id/);
  } finally {
    db.close();
  }
  return { write, read, projections };
}

function checkFrames() {
  const frame = nativeStringFilter("openbot_native_daemon_frame_v1");
  const checksum = digest(daemon);
  let count = 0;
  function compare(profile: DaemonProfile, input: DynamicRecord, expected: DynamicRecord | undefined) {
    const line = JSON.stringify(input);
    assert.deepEqual(document(frame(`${checksum}\n${profile}\n${line}`)), expected ?? {});
    const parse = () => decodeDaemonFrame(profile, line);
    assert.deepEqual(parse(), expected);
    assert.deepEqual(disabled("OPENBOT_DAEMON_FRAME_DISABLED", parse), expected);
    count++;
  }
  compare(
    "pi",
    { event: "exit", params: { message: "done", code: 5, signal: "SIGINT", spawn: true } },
    { event: "exit", params: { message: "done", code: 5, signal: "SIGINT", plain: true } },
  );
  const error = { kind: "msp", message: "oh", data_kind: "network", code: -1, data: { code: 2 } };
  compare(
    "acpState",
    { id: 3, error: { ...error, dataKind: "other" } },
    { id: 3, error: { ...error, dataKind: "network" } },
  );
  compare("codex", { event: "request", params: { method: "x", id: false } }, undefined);
  compare(
    "museState",
    {
      event: "historyFragment",
      params: { readId: "r", fragment: { turnId: 2, items: [null, { type: "a", text: "x" }, {}], complete: 1 } },
    },
    {
      event: "historyFragment",
      params: { readId: "r", fragment: { turnId: "", items: [{ type: "a", text: "x" }], complete: false } },
    },
  );
  compare("instructions", { id: 1 }, { id: 1, result: null });
  const session = nativeStringFilter("openbot_native_daemon_acp_session_v1");
  assert.deepEqual(
    document(session(`release\n${JSON.stringify({ canClose: true, force: true, sessionProcess: true })}`)),
    { closeSession: false, forcedCloseMeta: { "cognition.ai/force": true } },
  );
  const flags = {
    active: true,
    stale: true,
    close: true,
    resume: true,
    hasCode: true,
    lost: true,
    lostRecovered: true,
    sessionProcess: true,
    processClosed: true,
  };
  assert.deepEqual(document(session(`recovery\n${JSON.stringify(flags)}`)), { stale: true, lost: false, dead: true });
  assert.deepEqual(document(session(`recovery\n${JSON.stringify({ ...flags, interrupted: true })}`)), {
    stale: false,
    lost: false,
    dead: false,
  });
  const direct = nativeStringFilter("openbot_native_daemon_direct_v1");
  function project(name: string, fields: unknown) {
    return document(direct(`${name}\n${JSON.stringify(fields)}`));
  }
  assert.deepEqual(
    project("museHistory", [
      ["a", "b", "a", null, ""],
      ["b", "c"],
    ]),
    [
      ["c", []],
      ["b", [1]],
      ["a", [0, 2]],
    ],
  );
  assert.deepEqual(project("claudeThinking", ["text", "thinking", "other", "text", "thinking"]), {
    blocks: [1, 4],
    before: [0],
    follows: true,
  });
  assert.deepEqual(project("acpTool", "failed"), { done: true, clearAttempt: true, method: "item/completed" });
  assert.equal(project("terminal", [false, true, true]), "interrupted");
  assert.equal(project("terminal", [true, true, false]), "failed");
  assert.equal(project("delta", ["muse", "reasoning", "summary.1"]), "item/reasoning/summaryTextDelta");
  const decisions = () => ({
    thinking: claudeThinking({
      content: [
        { type: "text", text: "start" },
        { type: "thinking", thinking: "one" },
        { type: "text", text: "end" },
      ],
    }),
    terminal: directTerminal(true, true, false),
    tool: directToolEvent("failed"),
    delta: directDeltaMethod("muse", "reasoning", "summary.1"),
    groups: museHistoryGroups(
      [{ turnId: "a" }, { turnId: "b" }, { turnId: "a" }, { turnId: null }],
      new Map([
        ["b", "failed"],
        ["c", "completed"],
      ]),
    ),
  });
  assert.deepEqual(decisions(), disabled("OPENBOT_DAEMON_FRAME_DISABLED", decisions));
  return count;
}

function checkMessages() {
  const action = {
    type: "approval",
    decision: "accept",
    token: "sample",
    actorId: "user",
    target: { platformChannelId: "room", replyThreadId: null },
    platformMessageId: "5",
  };
  const reply = { route: "answerCallback", callbackQueryId: "123", action };
  const raw = JSON.stringify({ result: { ...reply, action: { ...action, extra: "drop" } } });
  const project = nativeStringFilter("openbot_native_process_reply_v1");
  assert.deepEqual(document(project(`${protocolChecksum()}\nmessagingTelegramRoute\n${raw}`)), reply);
  assert.deepEqual(decodeProcessReply("messagingTelegramRoute", raw), reply);
  const invalid = { ...reply, action: { ...action, decision: "other" } };
  assert.equal(decodeProcessReply("messagingTelegramRoute", JSON.stringify({ result: invalid })), undefined);
  assert.equal(projectReply("messagingTelegramRoute", invalid), undefined);
  assert.deepEqual(decodeProcessReply("messagingDiscordHistory", JSON.stringify({ result: { messages: [] } })), {
    messages: [],
  });
  assert.deepEqual(decodeProcessReply("messagingSlackInbound", JSON.stringify({ result: { message: null } })), {
    message: null,
  });
  const request = nativeStringFilter("openbot_native_messaging_catalog_v1");
  const layout = request(JSON.stringify([digest(messages), "requestLayout", { method: "telegram.contentPlan" }]));
  assert.ok(layout);
  const plan: { fields: Record<string, string[]> } = JSON.parse(layout);
  assert.deepEqual(plan.fields.names, ["0", "1"]);
  assert.deepEqual(plan.fields.buttons, ["label", "action", "token"]);
  const button = { label: "Done", action: "stop", token: "sample" };
  const expected = { rendered: "reply", names: [["id", "name"]], buttons: [button], prefixes: { stop: "s:" } };
  const translate = messagingTranslationsNative((method, params, decode) => {
    assert.equal(method, "contentPlan");
    assert.deepEqual(params, expected);
    const value = decode(null);
    if (value === undefined) return Effect.die(new Error("missing decode"));
    return Effect.succeed(value);
  })("telegram.contentPlan", () => true);
  const run = () =>
    Effect.runSync(translate("reply", expected.names, [{ ...button, extra: "drop" }], expected.prefixes));
  assert.equal(run(), true);
  assert.equal(disabled("OPENBOT_MESSAGING_CATALOG_DISABLED", run), true);
}

function checkCrm() {
  const page = { data: [{ id: "c1", name: "Ada", extra: true }], has_more: false };
  assert.deepEqual(decodeProcessReply("crmStripeCustomers", JSON.stringify(page)), {
    data: [{ id: "c1", name: "Ada" }],
    has_more: false,
  });
  assert.equal(decodeProcessReply("crmStripeCustomers", JSON.stringify({ ...page, data: [{ id: 1 }] })), undefined);
  const activity: CrmActivity = {
    id: "a",
    customerId: "c",
    actor: { kind: "person", id: null, name: null },
    kind: "payment-created",
    details: { amountMinor: 512, currency: "USD", label: "Plan" },
    proposedBy: null,
    createdAt: "2026-01-01",
  };
  assert.deepEqual(crmActivityProjectionNative("payment-created", null, new Set(["amounts"])), {
    skip: false,
    hideFromTo: false,
    drop: ["amountMinor", "amount"],
    amountKeys: [],
  });
  const view = () => crmActivityView(activity, new Set(["amounts"]));
  const hidden = { at: activity.createdAt, kind: activity.kind, by: "owner", label: "Plan" };
  assert.deepEqual(view(), hidden);
  assert.deepEqual(disabled("OPENBOT_CRM_AGENT_VIEW_DISABLED", view), hidden);
  assert.deepEqual(crmActivityView(activity, new Set()), { ...hidden, amount: "5.12 USD" });
}

function checkWorkflows() {
  const chat = {
    connection: "trigger",
    useOrigin: "trigger",
    origin: "a",
    placePresent: false,
    action: "post",
    emojiValues: ["ok"],
    hasInput: true,
    hasBody: false,
  };
  assert.deepEqual(workflowProjection("slackOutput", chat), { error: "placeMissing" });
  assert.deepEqual(workflowProjection("telegramOutput", chat), { error: "eventText" });
  assert.deepEqual(
    workflowProjection("editFields", { beforeNames: ["title", "event"], patchKeys: ["event", "media"] }),
    { names: ["title", "event", "media"], checkEvent: true, checkMedia: true },
  );
  assert.deepEqual(
    workflowProjection("higgsfieldChoices", {
      kind: "image",
      specs: { aspect: "1:1", options: [{ name: "tone", value: "warm" }], resolution: "2K", transparent: true },
      plan: {
        options: { tone: { warm: "vivid" }, fast: { off: false } },
        defaults: { fast: "off" },
        background: { param: "remove_bg" },
      },
    }),
    { tone: "vivid", fast: false, aspect_ratio: "1:1", resolution: "2k", remove_bg: true },
  );
}

function checkAgents() {
  const project = nativeStringFilter("openbot_native_agent_catalog_v1");
  for (const mode of ["media", "text", "webSearch"] as const) {
    const settings = () => generationSettings(mode);
    assert.ok(project(JSON.stringify([digest(agent), "generation", mode, {}])));
    assert.deepEqual(settings(), disabled("OPENBOT_AGENT_CATALOG_DISABLED", settings));
    assert.equal(settings().features.image_generation, mode === "media");
    assert.equal(settings().web_search, mode === "webSearch" ? "live" : "disabled");
    assert.deepEqual(generationInstructions(mode), agent.generation.instructions[mode]);
  }
  for (const tool of ["read_video", "attach_files_to_response", "channel_create", "other", "web_search"]) {
    assert.deepEqual(
      toolHandling(tool),
      disabled("OPENBOT_AGENT_CATALOG_DISABLED", () => toolHandling(tool)),
    );
  }
  const keys = [{ char: "A", code: "KeyA", keyCode: 65, shift: true }];
  const named = textKeyParamsNative.document("object", { character: "A", usKeys: keys, shiftModifier: 8 });
  assert.deepEqual(named, { code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 8 });
  assert.deepEqual(textKeyParamsNative.from.document("object", "A", keys, 8), named);
  const first = { hasReply: false, heldByTask: false, senderIds: ["sender"] };
  const requests = [
    first,
    first,
    { ...first, hasReply: true, senderIds: ["done"] },
    { ...first, heldByTask: true, senderIds: ["held"] },
  ];
  assert.deepEqual(drain.taskReportWaitingNative({ guardsPass: true, busy: false, requests }), {
    senderIds: ["sender"],
  });
  assert.deepEqual(drain.taskReportWaitingNative({ guardsPass: true, busy: true, requests }), { senderIds: [] });
}

const database = checkDatabase();
const frames = checkFrames();
checkMessages();
checkCrm();
checkWorkflows();
checkAgents();
const interrupts = await checkImageInterrupt();
const report = { database, frames, interrupts, messaging: true, crm: true, workflows: true, agents: true };
const folder = resolve(import.meta.dirname, "../.openbot-build/backend-rust-routing-parity");
mkdirSync(folder, { recursive: true });
const text = `${JSON.stringify(report, null, 2)}\n`;
writeFileSync(resolve(folder, "report.json"), text);
process.stdout.write(text);
