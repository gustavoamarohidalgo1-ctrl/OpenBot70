import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLAN_APPROVE, PLAN_MODE_OFF, PLAN_STOP, PLAN_STOPPED, PLAN_UNANSWERED } from "../src/backend/agent/plan-approval";
import * as native from "../src/backend/claude-daemon-client-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-daemon-client-native-e2e");
mkdirSync(outDir, { recursive: true });
const passed: string[] = [];
function check(name: string, run: () => void): void {
  run();
  passed.push(name);
}

check("bridge-tool-names", () => {
  assert.deepEqual(
    native.bridgeToolNamesNative({
      channelTools: true,
      visibleNames: ["ask_user", "search"],
      channelToolNames: ["channel_reply", "other", "channel_result"],
    }),
    { names: ["search", "channel_reply", "channel_result"] },
  );
  assert.deepEqual(
    native.bridgeToolNamesNative({ channelTools: false, visibleNames: ["ask_user", "read"], channelToolNames: ["channel_result"] }),
    { names: ["read"] },
  );
});

check("probe-env-merge", () => {
  assert.deepEqual(
    native.probeEnvMergeNative({
      stateEntries: [
        { key: "A", value: "1", present: true },
        { key: "B", value: null, present: false },
      ],
      environmentEntries: [{ key: "A", value: "2" }],
    }),
    { env: { A: "2" } },
  );
});

check("daemon-decisions", () => {
  assert.deepEqual(native.daemonCallDecisionNative({ methodIsStart: false, ready: false }), { code: "waitReady" });
  assert.deepEqual(native.daemonCallDecisionNative({ methodIsStart: false, ready: true }), { code: "callNow" });
  assert.deepEqual(native.daemonCallDecisionNative({ methodIsStart: true, ready: false }), { code: "callNow" });
  assert.deepEqual(native.callNowGuardNative({ childPresent: true, exitCodePresent: false, stdinPresent: true }), {
    closed: false,
  });
  assert.deepEqual(native.callNowGuardNative({ childPresent: true, exitCodePresent: false, stdinPresent: false }), {
    closed: true,
  });
});

check("state-environment", () => {
  assert.deepEqual(native.stateEnvNative({ A: "1", B: "2", PATH: "/old" }, "/opt/bin", true), {
    A: "1",
    B: "2",
    PATH: "/opt/bin",
    DISABLE_AUTOUPDATER: "1",
  });
  assert.deepEqual(native.stateEnvNative({ A: "1" }, "", false), { A: "1" });
  assert.deepEqual(native.stateEnvNative({ A: "1" }, null, false), { A: "1" });
});

check("state-launch-args", () => {
  const servers = { one: { type: "stdio", command: "srv" } };
  assert.deepEqual(
    native.launchArgsNative({
      resume: true,
      threadId: "thread-1",
      model: "claude-real",
      appliedEffort: "xhigh",
      persistSession: false,
      mcpConfigFile: "/tmp/mcp.json",
      servers,
      disallowedTools: ["toolA", "toolB"],
      promptSnapshotFlag: true,
    }),
    [
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--resume",
      "thread-1",
      "--model",
      "claude-real",
      "--effort",
      "xhigh",
      "--no-session-persistence",
      "--disallowedTools",
      "toolA,toolB",
      "--permission-mode",
      "default",
      "--strict-mcp-config",
      "--mcp-config",
      "/tmp/mcp.json",
      "--system-prompt-snapshot",
      "off",
    ],
  );
  const withServers = native.launchArgsNative({
    resume: false,
    threadId: "thread-2",
    model: null,
    appliedEffort: null,
    persistSession: true,
    mcpConfigFile: null,
    servers,
    disallowedTools: [],
    promptSnapshotFlag: false,
  });
  assert.deepEqual(withServers.slice(-2), ["--mcp-config", JSON.stringify({ mcpServers: servers })]);
  assert.ok(withServers.includes("--session-id"));
  assert.ok(!withServers.includes("--model"));
  const noServers = native.launchArgsNative({
    resume: false,
    threadId: "thread-3",
    model: null,
    appliedEffort: "",
    persistSession: true,
    mcpConfigFile: null,
    servers: {},
    disallowedTools: [],
    promptSnapshotFlag: false,
  });
  assert.ok(!noServers.includes("--mcp-config"));
  assert.ok(!noServers.includes("--effort"));
});

check("sdk-model", () => {
  assert.equal(native.sdkModelNative("m1", "sdk-m1", false, "fallback"), "sdk-m1");
  assert.equal(native.sdkModelNative("m1", "", true, "fallback"), "");
  assert.equal(native.sdkModelNative("m-list", null, true, "fallback"), "m-list");
  assert.equal(native.sdkModelNative("claude-opus", null, false, "fallback"), "claude-opus");
  assert.equal(native.sdkModelNative("gpt-5", null, false, "claude-sonnet"), "claude-sonnet");
});

check("effort-plan", () => {
  assert.equal(native.effortPlanNative("m1", null, null), null);
  assert.equal(native.effortPlanNative("m1", "", null), null);
  assert.equal(native.effortPlanNative("m1", "low", null), "low");
  assert.equal(native.effortPlanNative(null, "huge", null), "high");
  assert.equal(native.effortPlanNative("m1", "high", { supported: ["low"], defaultEffort: "max" }), "max");
  assert.equal(native.effortPlanNative("m1", "low", { supported: ["low"], defaultEffort: "max" }), "low");
  assert.equal(native.effortPlanNative("", "high", { supported: ["low"], defaultEffort: "max" }), "high");
});

check("list-models-plan", () => {
  const plan = native.listModelsPlanNative([
    null,
    {},
    {
      resolvedModel: "  m1 ",
      displayName: "Model 1",
      value: "default",
      supportedEffortLevels: ["high", "medium", "high", "bogus"],
      supportsEffort: true,
      supportsFastMode: true,
    },
    { resolvedModel: "m1", value: "duplicate", supportsEffort: false },
    { value: "  m2  ", supportedEffortLevels: ["low"], supportsEffort: false },
    { resolvedModel: "m3", value: "", displayName: "" },
    { resolvedModel: "   ", value: "m4", supportedEffortLevels: [] },
  ]);
  assert.deepEqual(plan.listedIds, ["m1", "m2", "m3", "m4"]);
  assert.deepEqual(plan.sdkValues, [
    ["m1", "m1"],
    ["m2", "m2"],
    ["m3", "m3"],
    ["m4", "m4"],
  ]);
  assert.deepEqual(plan.capabilities, [
    ["m1", { supported: ["high", "medium"], defaultEffort: "high" }],
    ["m2", null],
    ["m3", { supported: ["medium"], defaultEffort: "medium" }],
    ["m4", { supported: ["medium"], defaultEffort: "medium" }],
  ]);
  assert.deepEqual(plan.output, [
    {
      model: "m1",
      displayName: "Model 1",
      defaultReasoningEffort: "high",
      supportedReasoningEfforts: [{ reasoningEffort: "high" }, { reasoningEffort: "medium" }],
      serviceTiers: [{ id: "fast", name: "Fast" }],
    },
    {
      model: "m2",
      displayName: "m2",
      defaultReasoningEffort: "low",
      supportedReasoningEfforts: [{ reasoningEffort: "low" }],
    },
    {
      model: "m3",
      displayName: "",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
    },
    {
      model: "m4",
      displayName: "m4",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
    },
  ]);
  const empty = native.listModelsPlanNative([]);
  assert.deepEqual(empty, { output: [], capabilities: [], sdkValues: [], listedIds: [] });
});

check("usage-plan", () => {
  const empty = native.usagePlanNative({}, null, 1000);
  assert.deepEqual(empty, { error: null, limits: { rateLimits: null, rateLimitsByLimitId: null } });
  const missing = native.usagePlanNative({ usage: { rate_limits_available: true } }, null, 1000);
  assert.deepEqual(missing, { error: "Claude could not read the plan usage.", limits: null });
  const result = {
    initialization: { account: { email: "person@example.com" } },
    usage: {
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 12.5, resets_at: "1970-01-01T00:30:00Z" },
        seven_day: { utilization: 30, resets_at: "1970-01-01T00:15:00Z" },
        seven_day_sonnet: { utilization: 40, resets_at: "1970-01-01T00:21:00Z" },
      },
    },
  };
  assert.deepEqual(native.usagePlanNative(result, "claude-sonnet-4", 1000), {
    error: null,
    limits: {
      rateLimits: {
        limitId: "claude",
        primary: { usedPercent: 12.5, windowDurationMins: 300, resetsAt: 1800 },
        secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1260 },
      },
      rateLimitsByLimitId: null,
      signedInEmail: "person@example.com",
    },
  });
  const nonSonnet = native.usagePlanNative(
    {
      usage: {
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: 5, resets_at: "1970-01-01T00:30:00Z" },
          seven_day_sonnet: { utilization: 1, resets_at: "1970-01-01T00:21:00Z" },
          seven_day: { utilization: 30, resets_at: "1970-01-01T00:25:00Z" },
        },
      },
    },
    null,
    1000,
  );
  assert.deepEqual(
    nonSonnet.limits?.rateLimits,
    {
      limitId: "claude",
      primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 1800 },
      secondary: { usedPercent: 30, windowDurationMins: 10080, resetsAt: 1500 },
    },
  );
  const expired = native.usagePlanNative(
    {
      initialization: { account: { email: "" } },
      usage: {
        rate_limits_available: true,
        rate_limits: { seven_day: { utilization: 30, resets_at: "1970-01-01T00:10:00Z" } },
      },
    },
    null,
    1000,
  );
  assert.deepEqual(expired, { error: null, limits: { rateLimits: null, rateLimitsByLimitId: null } });
});

check("auth-status-plan", () => {
  const ok = native.authStatusPlanNative(
    JSON.stringify({ loggedIn: true, email: "a@b.c", extra: 1 }),
    false,
    false,
    false,
    null,
  );
  assert.deepEqual(ok, { action: "status", status: { loggedIn: true, email: "a@b.c", extra: 1 }, updateCache: true });
  const apiKey = native.authStatusPlanNative(JSON.stringify({ loggedIn: true }), false, false, true, null);
  assert.equal("updateCache" in apiKey ? apiKey.updateCache : undefined, false);
  const loggedOutFailure = native.authStatusPlanNative(JSON.stringify({ loggedIn: false }), true, false, false, null);
  assert.equal(loggedOutFailure.action, "status");
  assert.equal(native.authStatusPlanNative(JSON.stringify({ loggedIn: true }), true, true, false, null).action, "timeout");
  assert.equal(native.authStatusPlanNative(JSON.stringify({ loggedIn: true }), true, false, false, null).action, "error");
  assert.equal(native.authStatusPlanNative("not json", true, false, false, null).action, "error");
  const unparsed = native.authStatusPlanNative("not json", false, false, false, null);
  assert.deepEqual(unparsed, { action: "default", status: { loggedIn: true }, updateCache: false });
  const cached = native.authStatusPlanNative("not json", false, false, false, { loggedIn: true, email: "cached@x" });
  assert.deepEqual(cached, { action: "default", status: { loggedIn: true, email: "cached@x" }, updateCache: false });
  const stale = native.authStatusPlanNative("not json", false, false, false, { loggedIn: false, email: "x" });
  assert.deepEqual(stale, { action: "default", status: { loggedIn: true }, updateCache: false });
  const apiKeyCached = native.authStatusPlanNative("not json", false, false, true, { loggedIn: true, email: "x" });
  assert.deepEqual(apiKeyCached, { action: "default", status: { loggedIn: true }, updateCache: false });
  assert.equal(native.authStatusPlanNative("{}", false, false, false, null).action, "default");
  assert.equal(native.authStatusPlanNative(JSON.stringify({ loggedIn: "yes" }), false, false, false, null).action, "default");
});

check("account-response", () => {
  assert.deepEqual(native.accountResponseNative({ loggedIn: true, email: "a@b.c", subscriptionType: "max", orgId: "org" }), {
    account: { type: "claude", email: "a@b.c", planType: "max", organization: "org" },
    requiresOpenaiAuth: false,
  });
  assert.deepEqual(native.accountResponseNative({ loggedIn: true, email: 5 }), {
    account: { type: "claude", email: null, planType: null, organization: null },
    requiresOpenaiAuth: false,
  });
  assert.deepEqual(native.accountResponseNative({ loggedIn: false }), { account: null, requiresOpenaiAuth: false });
});

check("prompt-image-url", () => {
  const png = "data:image/png;base64,AAAA";
  assert.deepEqual(native.promptImageUrlNative(png), { mediaType: "image/png", dataStart: 22, ok: true });
  assert.equal(png.slice((native.promptImageUrlNative(png) as { dataStart: number }).dataStart), "AAAA");
  const svg = "data:image/svg+xml;base64,AA==\r\nBB==";
  const svgPlan = native.promptImageUrlNative(svg);
  assert.equal(svgPlan.ok, true);
  if (svgPlan.ok) {
    assert.equal(svgPlan.mediaType, "image/svg+xml");
    assert.equal(svg.slice(svgPlan.dataStart), "AA==\r\nBB==");
  }
  for (const url of [
    "http://x/y.png",
    "data:image/png,AAAA",
    "data:text/plain;base64,AAAA",
    "data:image/png;base64,",
    "data:image/png;base64,AA AA",
    "data:image/;base64,AA",
    "data:image/png;base64,AA==;base64,BB",
  ]) {
    assert.deepEqual(native.promptImageUrlNative(url), { ok: false });
  }
  assert.equal(native.localImageMimeNative("/x/A.PNG"), "image/png");
  assert.equal(native.localImageMimeNative("/x/a.webp"), "image/webp");
  assert.equal(native.localImageMimeNative("/x/a.GIF"), "image/gif");
  assert.equal(native.localImageMimeNative("/x/a.png.jpg"), "image/jpeg");
  assert.equal(native.localImageMimeNative("/x/a"), "image/jpeg");
});

check("turn-plan", () => {
  assert.deepEqual(
    native.turnPlanNative({
      effortModel: "m1",
      effort: "high",
      capability: { supported: ["low"], defaultEffort: "max" },
      hasEffortLevel: false,
      hasServiceTier: false,
      serviceTierIsFast: false,
    }),
    { appliedEffort: "max", includeEffortLevel: true, effortLevel: "max", fastModePresent: false, fastMode: false },
  );
  assert.deepEqual(
    native.turnPlanNative({
      effortModel: "m1",
      effort: null,
      capability: null,
      hasEffortLevel: true,
      hasServiceTier: true,
      serviceTierIsFast: true,
    }),
    { appliedEffort: null, includeEffortLevel: true, effortLevel: null, fastModePresent: true, fastMode: true },
  );
  assert.deepEqual(
    native.turnPlanNative({
      effortModel: null,
      effort: "",
      capability: null,
      hasEffortLevel: false,
      hasServiceTier: true,
      serviceTierIsFast: false,
    }),
    { appliedEffort: null, includeEffortLevel: true, effortLevel: null, fastModePresent: true, fastMode: false },
  );
  assert.deepEqual(
    native.turnPlanNative({
      effortModel: "m1",
      effort: "bogus",
      capability: { supported: ["low"], defaultEffort: "max" },
      hasEffortLevel: false,
      hasServiceTier: false,
      serviceTierIsFast: false,
    }),
    { appliedEffort: "max", includeEffortLevel: true, effortLevel: "max", fastModePresent: false, fastMode: false },
  );
  assert.deepEqual(
    native.turnPlanNative({
      effortModel: null,
      effort: "bogus",
      capability: null,
      hasEffortLevel: false,
      hasServiceTier: false,
      serviceTierIsFast: false,
    }),
    { appliedEffort: "high", includeEffortLevel: true, effortLevel: "high", fastModePresent: false, fastMode: false },
  );
});

check("steer-turn-plan", () => {
  assert.deepEqual(native.steerTurnPlanNative("t1", "t1", null, false), {
    error: false,
    clientUuid: null,
    priorityNow: true,
  });
  assert.deepEqual(native.steerTurnPlanNative("t1", "t1", "not-a-uuid", true), {
    error: false,
    clientUuid: null,
    priorityNow: false,
  });
  assert.equal(native.steerTurnPlanNative("t1", "t2", null, false).error, true);
  assert.equal(native.steerTurnPlanNative(null, "t1", null, false).error, true);
  assert.equal(native.steerTurnPlanNative("", "", null, false).error, true);
});

check("interrupt-plan", () => {
  assert.deepEqual(native.interruptPlanNative(true, "t1", "t1"), { callInterrupt: true, response: {} });
  assert.deepEqual(native.interruptPlanNative(true, "t1", null), { callInterrupt: true, response: {} });
  assert.deepEqual(native.interruptPlanNative(false, null, "t1"), { callInterrupt: false, response: { turnActive: false } });
  assert.deepEqual(native.interruptPlanNative(true, null, null), { callInterrupt: false, response: {} });
  assert.deepEqual(native.interruptPlanNative(true, "t1", "t2"), { callInterrupt: false, response: { turnActive: false } });
  assert.deepEqual(native.interruptPlanNative(true, "", ""), { callInterrupt: false, response: {} });
});

check("map-daemon-failure", () => {
  assert.deepEqual(native.mapDaemonFailureNative({ kind: "timeout", message: "m", data_kind: "x" }, "method"), {
    action: "timeout",
    code: "x",
  });
  assert.deepEqual(
    native.mapDaemonFailureNative({ kind: "timeout", message: "m", data_kind: null, dataKind: "y" }, "method"),
    { action: "timeout", code: "y" },
  );
  assert.deepEqual(native.mapDaemonFailureNative({ kind: "timeout", message: "m" }, "method"), {
    action: "timeout",
    code: "method",
  });
  assert.deepEqual(native.mapDaemonFailureNative({ kind: "state", message: "m", data_kind: "turnActive" }, "x"), {
    action: "turnActive",
  });
  assert.deepEqual(native.mapDaemonFailureNative({ kind: "state", message: "m", dataKind: "other" }, "x"), {
    action: "stateError",
    message: "m",
  });
  assert.deepEqual(native.mapDaemonFailureNative({ kind: "state", message: "turnActive" }, "x"), { action: "turnActive" });
  assert.deepEqual(native.mapDaemonFailureNative({ kind: "other", message: "secret" }, "x"), {
    action: "redact",
    message: "secret",
  });
  for (const cause of [null, "text", [], {}, { kind: "x" }, { kind: 1, message: "m" }, { kind: "x", message: 2 }]) {
    assert.deepEqual(native.mapDaemonFailureNative(cause, "x"), { action: "plain" });
  }
});

check("secret-variants", () => {
  assert.deepEqual(native.secretVariantsNative(["abcd", "abc", 'a"bcd', "😀😀", "😀"]), [
    "abcd",
    "abcd",
    'a"bcd',
    'a\\"bcd',
    "😀😀",
    "😀😀",
  ]);
  assert.deepEqual(native.secretVariantsNative([]), []);
});

check("plan-tool-outcome", () => {
  assert.deepEqual(native.planToolOutcomeNative({ answers: { "question-0": { answers: [`  ${PLAN_APPROVE}  `] } } }), {
    action: "allow",
    message: null,
    passthrough: false,
  });
  assert.deepEqual(
    native.planToolOutcomeNative({ answers: { "question-0": { answers: [7, "Change it"] } } }),
    { action: "deny", message: "The user wants changes to the plan: Change it", passthrough: false },
  );
  assert.deepEqual(native.planToolOutcomeNative({ answers: { "question-0": { answers: [PLAN_STOP] } }, note: "n" }), {
    action: "deny",
    message: PLAN_STOPPED,
    passthrough: true,
  });
  assert.deepEqual(native.planToolOutcomeNative({ answers: { "question-0": { answers: ["  "] } }, note: "why" }), {
    action: "deny",
    message: `${PLAN_MODE_OFF} why`,
    passthrough: true,
  });
  assert.deepEqual(native.planToolOutcomeNative(null), {
    action: "deny",
    message: PLAN_UNANSWERED,
    passthrough: true,
  });
  assert.deepEqual(native.planToolOutcomeNative({ note: "n" }), {
    action: "deny",
    message: `${PLAN_MODE_OFF} n`,
    passthrough: true,
  });
  assert.deepEqual(native.planToolOutcomeNative({ answers: {} , note: "n" }), {
    action: "deny",
    message: `${PLAN_MODE_OFF} n`,
    passthrough: true,
  });
});

check("ask-questions-plan", () => {
  assert.deepEqual(native.askQuestionsPlanNative(undefined), []);
  assert.deepEqual(native.askQuestionsPlanNative("bad"), []);
  assert.deepEqual(
    native.askQuestionsPlanNative([
      null,
      "bad",
      { question: "Q1", header: "H1", options: [{ label: "A" }], multiSelect: true },
      { question: "Q2", header: 5, options: "no", multiSelect: false },
      { question: 3, multiSelect: "yes" },
    ]),
    [
      { id: "question-0", header: "H1", question: "Q1", options: [{ label: "A" }], multiSelect: true },
      { id: "question-1", header: "Question", question: "Q2" },
      { id: "question-2", header: "Question", question: "Claude needs more information." },
    ],
  );
});

check("ask-answers-plan", () => {
  const questions = [
    { id: "question-0", question: "Q1" },
    { id: "question-1", question: "Q2" },
    { id: "question-2", question: "Q2" },
  ];
  assert.deepEqual(
    native.askAnswersPlanNative(questions, {
      answers: {
        "question-0": { answers: ["A", 5, "B"] },
        "question-1": { answers: [7] },
      },
      note: "fallback",
    }),
    { Q1: "A, B", Q2: "fallback" },
  );
  assert.deepEqual(native.askAnswersPlanNative(questions, null), { Q1: "", Q2: "" });
  assert.deepEqual(
    native.askAnswersPlanNative([{ id: "question-0", question: "Q1" }, { id: "question-1", question: "Q1" }], {
      answers: {
        "question-0": { answers: ["first"] },
        "question-1": { answers: ["second"] },
      },
    }),
    { Q1: "second" },
  );
});

check("elicitation-result-plan", () => {
  assert.deepEqual(
    native.elicitationResultPlanNative({
      action: "accept",
      content: { s: "text", n: 5, b: false, list: ["a", "b"], empty: [], obj: {}, badList: [1], mixed: ["a", true], nil: null },
    }),
    { action: "accept", content: { s: "text", n: 5, b: false, list: ["a", "b"], empty: [] } },
  );
  assert.deepEqual(native.elicitationResultPlanNative({ action: "accept" }), { action: "accept", content: {} });
  assert.deepEqual(native.elicitationResultPlanNative({ action: "accept", content: "bad" }), {
    action: "accept",
    content: {},
  });
  assert.deepEqual(native.elicitationResultPlanNative({ action: "decline" }), { action: "decline" });
  assert.deepEqual(native.elicitationResultPlanNative({ action: "other" }), { action: "cancel" });
  assert.deepEqual(native.elicitationResultPlanNative(null), { action: "cancel" });
  assert.deepEqual(native.elicitationResultPlanNative({ action: 5 }), { action: "cancel" });
  assert.deepEqual(native.elicitationFieldsNative({ serverName: "srv", mode: "url", message: "msg", url: "u", elicitationId: "id" }), {
    serverName: "srv",
    mode: "url",
    message: "msg",
    url: "u",
    elicitationId: "id",
  });
  assert.deepEqual(native.elicitationFieldsNative({}), {
    serverName: null,
    mode: "form",
    message: "",
    url: null,
    elicitationId: null,
  });
});

check("stdio-relay-spec", () => {
  assert.deepEqual(
    native.stdioRelaySpecNative(
      { command: "server", args: ["a", 3, "b"], env: { A: "entry", B: 2, C: "2" }, cwd: "/work" },
      { PATH: "/bin", A: "base" },
      "/default",
    ),
    { command: "server", args: ["a", "b"], env: { PATH: "/bin", A: "entry", C: "2" }, cwd: "/work" },
  );
  assert.deepEqual(native.stdioRelaySpecNative({ command: "server" }, {}, "/default"), {
    command: "server",
    args: [],
    env: {},
    cwd: "/default",
  });
  assert.deepEqual(native.stdioRelaySpecNative({ command: "server", args: [], cwd: "" }, {}, "/default"), {
    command: "server",
    args: [],
    env: {},
    cwd: "",
  });
});

check("daemon-start-params", () => {
  assert.deepEqual(native.daemonStartParamsNative("cmd", ["a", "b"], "/tmp", { A: "1", B: undefined }), {
    command: "cmd",
    args: ["a", "b"],
    cwd: "/tmp",
    env: { A: "1" },
  });
  assert.deepEqual(native.daemonStartParamsNative(undefined, undefined, "", { X: "y" }), {
    cwd: "",
    env: { X: "y" },
  });
});

check("uuid-and-tool-result", () => {
  assert.equal(native.isStateUuidNative("123e4567-e89b-42d3-a456-426614174000"), false);
  assert.equal(native.isStateUuidNative("not-a-uuid"), false);
  assert.equal(
    native.isStateToolResultNative({
      success: true,
      contentItems: [
        { type: "inputText", text: "done" },
        { type: "inputImage", imageUrl: "https://example.com/x.png" },
      ],
    }),
    true,
  );
  assert.equal(native.isStateToolResultNative({ success: true, contentItems: [{ type: "inputText" }] }), false);
  assert.equal(native.isStateToolResultNative({ success: "yes", contentItems: [] }), false);
  assert.equal(native.isStateToolResultNative(null), false);
});

check("probe-args", () => {
  assert.deepEqual(native.probeArgsNative(), [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
  ]);
});

const report = { ok: true, total: passed.length, cases: passed };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ ok: true, total: passed.length })}\n`);
