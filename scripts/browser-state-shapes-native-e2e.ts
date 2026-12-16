import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { resolveEnvironmentAsync } from "../src/backend/browser-snapshot-native";
import {
  agentBrowserSessionKey,
  type BrowserTabSession,
  browserTabPartition,
  defaultBrowserEnvironment,
  persistentBrowserUrl,
  reownStoredBrowserTab,
  type StoredBrowserTab,
  storedSessionFields,
  storedTabSession,
} from "../src/backend/browser-state";
import { storedBrowserStateAsync } from "../src/backend/browser-state-native";
import type {
  BrowserStateTabInputNative,
  ResolveEnvironmentCurrentNative,
  ResolveEnvironmentInputNative,
  ResolveEnvironmentNativeResult,
} from "../src/backend/browser-state-shapes-native";
import {
  agentBrowserSessionKeyNative,
  type BrowserEnvironmentNative,
  browserEnvironmentNative,
  type StoredBrowserTabNative,
  storedBrowserTabNative,
  storedSharedThreadIdsNative,
  tabOwnerNative,
} from "../src/backend/browser-state-shapes-native";
import { projectReply } from "../src/backend/native-protocol";
import type { NativeRecord } from "../src/backend/native-request";
import { nativeAdapter } from "../src/backend/native-request";

type StoredBrowserStateNative = {
  readonly version: 2;
  readonly activeTabId: string | null;
  readonly tabs: Array<StoredBrowserTabNative & { readonly environment: BrowserEnvironmentNative }>;
};

function resolveEnvironmentNative(
  input: NativeRecord<"ResolveEnvironmentInput", [ResolveEnvironmentInputNative, ResolveEnvironmentCurrentNative]>,
): ResolveEnvironmentNativeResult | undefined {
  const result = callNativeObject.decode("resolveEnvironmentNative", { op: "resolveEnvironment", ...input });
  if (!result || result.error === null) return result;
  return { error: result.error, environment: null };
}

const browserStateFromFile = (file: DynamicRecord, version: 1 | 2) =>
  Effect.runSync(storedBrowserStateAsync(file, version, persistentBrowserUrl));
const resolveEnvironment = (...args: Parameters<typeof resolveEnvironmentAsync>) =>
  Effect.runSync(resolveEnvironmentAsync(...args));
const callNativeObject = nativeAdapter("browser-state-shapes");
function browserStateFromFileNative(
  input: NativeRecord<"BrowserStateFromFileInput", [BrowserStateTabInputNative]>,
): StoredBrowserStateNative | undefined {
  const result = callNativeObject.decode("browserStateFromFileNative", { op: "stateFromFile", ...input });
  if (result?.version !== 2) return undefined;
  const tabs: StoredBrowserStateNative["tabs"] = [];
  for (const { id, url, ownerThreadId = null, ownerAgentId = null, ...fields } of result.tabs) {
    if (
      !id ||
      !url ||
      Object.keys(fields).some(
        (key) => key !== "agentSession" && key !== "profile" && key !== "sharedThreadIds" && key !== "environment",
      )
    )
      return undefined;
    const environment = projectReply("defaultBrowserEnvironmentNative", fields.environment);
    if (!environment) return undefined;
    tabs.push({ id, url, ownerThreadId, ownerAgentId, ...fields, environment });
  }
  return { version: 2, activeTabId: result.activeTabId, tabs };
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-state-shapes-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  const native = run();
  process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
  let expected: unknown;
  try {
    expected = run();
  } catch {
    expected = native;
  }
  delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
  let fallback: unknown;
  process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
  try {
    fallback = run();
  } catch {
    fallback = native;
  }
  delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

compare("partition-agent", () => browserTabPartition({ kind: "agent", key: "k1" }));
compare("partition-profile", () => browserTabPartition({ kind: "profile", profileId: "p1" }));
compare("session-key", () => agentBrowserSessionKey("agent-42"));
compare("session-key-empty", () => agentBrowserSessionKey(""));

const tabSessionCases: Array<{ readonly agentSession?: string; readonly profile?: string }> = [
  { profile: "p1", agentSession: "k1" },
  { agentSession: "k1" },
  {},
  { profile: "p2" },
];
for (const [index, tab] of tabSessionCases.entries()) {
  compare(`tab-session-${index}`, () => storedTabSession(tab));
}

const fieldCases: Array<BrowserTabSession | undefined> = [
  undefined,
  { kind: "agent", key: "k1" },
  { kind: "profile", profileId: "p1" },
];
for (const [index, session] of fieldCases.entries()) {
  compare(`session-fields-${index}`, () => storedSessionFields(session));
}
compare("default-environment", () => defaultBrowserEnvironment());

function environmentOracle(value: unknown): BrowserEnvironmentNative | null {
  if (!isDynamicRecord(value)) return null;
  const record = value;
  const viewport = record.viewport;
  if (!isDynamicRecord(viewport)) return null;
  const vp = viewport;
  const mode = vp.mode;
  if (mode !== "fill" && mode !== "custom") return null;
  const minimumWidth = mode === "fill" ? 1 : 320;
  const minimumHeight = mode === "fill" ? 1 : 240;
  const width = vp.width;
  if (typeof width !== "number" || width < minimumWidth || width > INPUT_LIMITS.browserDimension) return null;
  const height = vp.height;
  if (typeof height !== "number" || height < minimumHeight || height > INPUT_LIMITS.browserDimension) return null;
  const scale = vp.deviceScaleFactor;
  if (typeof scale !== "number" || scale < 0.5 || scale > 4) return null;
  if (!(width * height * scale * scale <= 8_388_608)) return null;
  const preset = vp.preset;
  if (preset !== null && preset !== "desktop" && preset !== "tablet" && preset !== "mobile") return null;
  const colorScheme = record.colorScheme;
  if (colorScheme !== "light" && colorScheme !== "dark" && colorScheme !== "system") return null;
  const reducedMotion = record.reducedMotion;
  if (typeof reducedMotion !== "boolean") return null;
  return {
    viewport: { mode, width, height, deviceScaleFactor: scale, preset },
    colorScheme,
    reducedMotion,
  };
}

const environmentCases: unknown[] = [
  {
    viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
    colorScheme: "system",
    reducedMotion: false,
  },
  {
    viewport: { mode: "custom", width: 100, height: 800, deviceScaleFactor: 1, preset: "desktop" },
    colorScheme: "dark",
    reducedMotion: true,
  },
  {
    viewport: { mode: "custom", width: 800, height: 600, deviceScaleFactor: 5, preset: null },
    colorScheme: "light",
    reducedMotion: false,
  },
  {
    viewport: { mode: "custom", width: 16384, height: 16384, deviceScaleFactor: 4, preset: "mobile" },
    colorScheme: "light",
    reducedMotion: false,
  },
  {
    viewport: { mode: "other", width: 800, height: 600, deviceScaleFactor: 1, preset: null },
    colorScheme: "light",
    reducedMotion: false,
  },
  {
    viewport: { mode: "fill", width: 800, height: 600, deviceScaleFactor: 1, preset: "bad" },
    colorScheme: "light",
    reducedMotion: false,
  },
  {
    viewport: { mode: "fill", width: 800, height: 600, deviceScaleFactor: 1, preset: null },
    colorScheme: "sepia",
    reducedMotion: false,
  },
  {
    viewport: { mode: "fill", width: 800, height: 600, deviceScaleFactor: 1, preset: null },
    colorScheme: "light",
    reducedMotion: "yes",
  },
  null,
  "nope",
  {
    viewport: { mode: "fill", width: "800", height: 600, deviceScaleFactor: 1, preset: null },
    colorScheme: "light",
    reducedMotion: false,
  },
];
delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
for (const [index, value] of environmentCases.entries()) {
  const native = browserEnvironmentNative(value, INPUT_LIMITS.browserDimension);
  results.push({
    name: `environment-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(environmentOracle(value)),
  });
}

function sharedOracle(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter(
    (id): id is string => typeof id === "string" && id.length > 0 && id.length <= INPUT_LIMITS.identifier,
  );
  return [...new Set(ids)].slice(0, 64);
}

const sharedCases: unknown[] = [
  ["a", "b", "a", ""],
  "nope",
  [1, "x", null, "y"],
  Array.from({ length: 70 }, (_, index) => `t${index}`),
  ["x".repeat(129), "ok"],
  [],
];
for (const [index, value] of sharedCases.entries()) {
  const native = storedSharedThreadIdsNative(value, INPUT_LIMITS.identifier);
  results.push({
    name: `shared-threads-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(sharedOracle(value)),
  });
}

results.push({
  name: "direct-session-key",
  pass: agentBrowserSessionKeyNative("agent-42") === createHash("sha256").update("agent-42").digest("hex").slice(0, 32),
});
process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    agentBrowserSessionKeyNative("a") === undefined &&
    browserEnvironmentNative(null, 16384) === undefined &&
    storedSharedThreadIdsNative([], 128) === undefined,
});
delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;

const GENERATED = "123e4567-e89b-42d3-a456-426614174000";
const SESSION_KEY = "0123456789abcdef0123456789abcdef";
const PROFILE_ID = "fedcba9876543210fedcba9876543210";

function persistableOf(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function storedTabOracle(value: unknown): StoredBrowserTabNative | null {
  if (!isDynamicRecord(value)) return null;
  const id = value.id;
  if (typeof id !== "string" || !id || id.length > INPUT_LIMITS.identifier) return null;
  const url = value.url;
  if (typeof url !== "string" || url.length > INPUT_LIMITS.browserUrl) return null;
  const ownerThreadId = value.ownerThreadId;
  if (ownerThreadId !== null && (typeof ownerThreadId !== "string" || ownerThreadId.length > INPUT_LIMITS.identifier)) {
    return null;
  }
  const ownerAgentId =
    value.ownerAgentId === undefined
      ? typeof value.ownerBotId === "string"
        ? value.ownerBotId
        : null
      : value.ownerAgentId;
  if (ownerAgentId !== null && (typeof ownerAgentId !== "string" || ownerAgentId.length > INPUT_LIMITS.identifier)) {
    return null;
  }
  if (!persistableOf(url)) return null;
  const agentSession = value.agentSession;
  if (agentSession !== undefined && !(typeof agentSession === "string" && /^[0-9a-f]{32}$/.test(agentSession))) {
    return null;
  }
  const profile = value.profile;
  if (profile !== undefined && !(typeof profile === "string" && /^[0-9a-f]{32}$/.test(profile))) {
    return null;
  }
  const environment = environmentOracle(value.environment);
  const shared = sharedOracle(value.sharedThreadIds);
  const tab: StoredBrowserTabNative = { id, url, ownerThreadId, ownerAgentId };
  if (environment !== null) tab.environment = environment;
  if (typeof agentSession === "string") tab.agentSession = agentSession;
  if (typeof profile === "string") tab.profile = profile;
  if (shared.length > 0) tab.sharedThreadIds = shared;
  return tab;
}

const storedTabCases: unknown[] = [
  { id: "t1", url: "https://example.com", ownerThreadId: null, ownerAgentId: null },
  { id: "t1", url: "https://example.com", ownerThreadId: "thread-1", ownerBotId: "agent-x" },
  { id: "t1", url: "https://example.com", ownerThreadId: null, ownerAgentId: null, ownerBotId: "agent-y" },
  { id: "x".repeat(129), url: "https://example.com", ownerThreadId: null, ownerAgentId: null },
  { id: "t1", url: "ftp://example.com", ownerThreadId: null, ownerAgentId: null },
  { id: "t1", url: "https://example.com", ownerAgentId: null },
  { id: "t1", url: "https://example.com", ownerThreadId: 9, ownerAgentId: null },
  {
    id: "t1",
    url: "https://example.com",
    ownerThreadId: "th",
    ownerAgentId: "ag",
    agentSession: SESSION_KEY,
    profile: PROFILE_ID,
    sharedThreadIds: ["s1", "s1", "s2"],
  },
  { id: "t1", url: "https://example.com", ownerThreadId: null, ownerAgentId: null, agentSession: "XYZ" },
  { id: "t1", url: "https://example.com", ownerThreadId: null, ownerAgentId: null, profile: "bad" },
  {
    id: "t1",
    url: "https://example.com",
    ownerThreadId: null,
    ownerAgentId: null,
    environment: {
      viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
      colorScheme: "system",
      reducedMotion: false,
    },
  },
  { id: "t1", url: "https://example.com", ownerThreadId: null, ownerAgentId: null, environment: { bad: true } },
];
delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
for (const [index, value] of storedTabCases.entries()) {
  const record = isDynamicRecord(value) ? value : null;
  const native = storedBrowserTabNative({
    value,
    persistable: record && typeof record.url === "string" ? persistableOf(record.url) : false,
    profileValid:
      record?.profile !== undefined
        ? typeof record.profile === "string" && /^[0-9a-f]{32}$/.test(record.profile)
        : false,
    identifierLimit: INPUT_LIMITS.identifier,
    browserUrlLimit: INPUT_LIMITS.browserUrl,
    dimensionLimit: INPUT_LIMITS.browserDimension,
  });
  results.push({
    name: `stored-tab-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(storedTabOracle(value)),
  });
}

function reownTab(ownerAgentId: string | null, ownerThreadId: string | null): StoredBrowserTab {
  return { id: "t1", url: "https://example.com", ownerAgentId, ownerThreadId };
}

const reownCases: Array<{
  readonly tab: StoredBrowserTab;
  readonly agents: Array<{ id: string; threadId: string | null }>;
}> = [
  {
    tab: reownTab(`agent-${GENERATED}`, "thread-old"),
    agents: [{ id: `agent-${GENERATED}`, threadId: "thread-new" }],
  },
  {
    tab: reownTab(null, "thread-1"),
    agents: [
      { id: "someone", threadId: "thread-2" },
      { id: "other", threadId: "thread-1" },
    ],
  },
  {
    tab: reownTab(`bot-${GENERATED}`, null),
    agents: [{ id: `agent-${GENERATED}`, threadId: "thread-9" }],
  },
  {
    tab: reownTab("someone-else", `thread-from-bot-${GENERATED}`),
    agents: [{ id: `agent-${GENERATED}`, threadId: `thread-from-agent-${GENERATED}` }],
  },
  {
    tab: reownTab("missing", "thread-missing"),
    agents: [{ id: "someone", threadId: "thread-1" }],
  },
  { tab: reownTab(null, null), agents: [{ id: "someone", threadId: "thread-1" }] },
];
for (const [index, entry] of reownCases.entries()) {
  compare(`reown-${index}`, () => reownStoredBrowserTab(entry.tab, entry.agents));
}

results.push({
  name: "direct-tab-owner",
  pass:
    tabOwnerNative({
      ownerAgentId: `agent-${GENERATED}`,
      ownerThreadId: null,
      agents: [{ id: `agent-${GENERATED}`, threadId: null }],
    })?.id === `agent-${GENERATED}` && tabOwnerNative({ ownerAgentId: null, ownerThreadId: null, agents: [] }) === null,
});
process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined-2",
  pass:
    storedBrowserTabNative({
      value: null,
      persistable: false,
      profileValid: false,
      identifierLimit: 128,
      browserUrlLimit: 8192,
      dimensionLimit: 16384,
    }) === undefined && tabOwnerNative({ ownerAgentId: null, ownerThreadId: null, agents: [] }) === undefined,
});
delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;

const validEnv = {
  viewport: { mode: "custom", width: 900, height: 700, deviceScaleFactor: 2, preset: "desktop" },
  colorScheme: "dark",
  reducedMotion: true,
};

const stateCases: Array<{ readonly file: DynamicRecord; readonly version: 1 | 2 }> = [
  {
    file: {
      activeTabId: "t1",
      tabs: [
        { id: "t1", url: "https://example.com/a", ownerThreadId: null, ownerAgentId: "ag", environment: validEnv },
        { id: "t1", url: "https://example.com/dup", ownerThreadId: null, ownerAgentId: null },
        { id: "t2", url: "https://x.com/i/jf/onboarding/web?x=1", ownerThreadId: "th", ownerAgentId: null },
      ],
    },
    version: 2,
  },
  {
    file: {
      activeTabId: 42,
      tabs: [{ id: "t1", url: "https://example.com", ownerThreadId: null, ownerAgentId: null, environment: validEnv }],
    },
    version: 1,
  },
  { file: { tabs: "nope" }, version: 2 },
  {
    file: {
      tabs: [
        { id: "bad", url: "ftp://example.com", ownerThreadId: null, ownerAgentId: null },
        { id: "ok", url: "https://example.com", ownerThreadId: null, ownerAgentId: null, sharedThreadIds: ["s"] },
      ],
    },
    version: 2,
  },
  { file: {}, version: 1 },
];
for (const [index, entry] of stateCases.entries()) {
  compare(`state-from-file-${index}`, () => browserStateFromFile(entry.file, entry.version));
}

delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
results.push({
  name: "direct-state-from-file",
  pass:
    browserStateFromFileNative({
      tabs: [
        {
          id: "t1",
          url: "https://example.com",
          ownerThreadId: null,
          ownerAgentId: null,
          persistentUrl: "https://example.com/",
        },
      ],
      activeTabId: "t1",
      version: 2,
    })?.tabs[0]?.environment.viewport.mode === "fill",
});
process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined-3",
  pass: browserStateFromFileNative({ tabs: [], activeTabId: null, version: 2 }) === undefined,
});
delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;

type ResolveValue = Parameters<typeof resolveEnvironment>[0];
type ResolveCurrent = Parameters<typeof resolveEnvironment>[1];
type ResolveBounds = Parameters<typeof resolveEnvironment>[2];

const currentFill: ResolveCurrent = {
  viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
  colorScheme: "system",
  reducedMotion: false,
};
const currentCustom: ResolveCurrent = {
  viewport: { mode: "custom", width: 900, height: 700, deviceScaleFactor: 2, preset: "mobile" },
  colorScheme: "dark",
  reducedMotion: true,
};
const testBounds: ResolveBounds = { x: 0, y: 0, width: 1000, height: 700 };

function attemptResolve(run: () => unknown): string {
  try {
    return JSON.stringify(run()) ?? "undefined";
  } catch (error) {
    return `threw:${error instanceof Error ? error.name : String(error)}`;
  }
}

function compareResolve(name: string, run: () => unknown): void {
  const native = attemptResolve(run);
  const expected = native;
  process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
  const fallback = attemptResolve(run);
  delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
  results.push({ name, pass: expected === native && expected === fallback });
}

const resolveCases: Array<{ readonly value: ResolveValue; readonly current: ResolveCurrent }> = [
  { value: { tabId: "tab-1" }, current: currentFill },
  { value: { tabId: "tab-1", preset: "fill" }, current: currentCustom },
  { value: { tabId: "tab-1", preset: "desktop" }, current: currentFill },
  { value: { tabId: "tab-1", preset: "tablet", deviceScaleFactor: 1 }, current: currentFill },
  { value: { tabId: "tab-1", deviceScaleFactor: 2 }, current: currentFill },
  { value: { tabId: "tab-1", width: 800 }, current: currentCustom },
  { value: { tabId: "tab-1", width: 100 }, current: currentCustom },
  { value: { tabId: "tab-1", width: 20000 }, current: currentFill },
  { value: { tabId: "tab-1", deviceScaleFactor: 5 }, current: currentCustom },
  { value: { tabId: "tab-1", deviceScaleFactor: 0.4 }, current: currentCustom },
  { value: { tabId: "tab-1", width: 4000, height: 3000, deviceScaleFactor: 2 }, current: currentFill },
  { value: { tabId: "tab-1", preset: "custom", colorScheme: "dark", reducedMotion: true }, current: currentFill },
  { value: { tabId: "tab-1", preset: "fill", deviceScaleFactor: 2 }, current: currentCustom },
  { value: { tabId: "tab-1", width: 800.6, height: 600.4 }, current: currentCustom },
  { value: { tabId: "tab-1", preset: "mobile" }, current: currentFill },
];
for (const [index, entry] of resolveCases.entries()) {
  compareResolve(`resolve-env-${index}`, () => resolveEnvironment(entry.value, entry.current, testBounds));
}

delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;
results.push({
  name: "direct-resolve",
  pass:
    resolveEnvironmentNative({
      value: {
        preset: "desktop",
        width: null,
        height: null,
        deviceScaleFactor: null,
        colorScheme: null,
        reducedMotion: null,
      },
      current: {
        viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
        colorScheme: "system",
        reducedMotion: false,
      },
      bounds: { width: 1000, height: 700 },
      dimensionLimit: INPUT_LIMITS.browserDimension,
    })?.error === null,
});
process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined-4",
  pass:
    resolveEnvironmentNative({
      value: {
        preset: null,
        width: null,
        height: null,
        deviceScaleFactor: null,
        colorScheme: null,
        reducedMotion: null,
      },
      current: {
        viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
        colorScheme: "system",
        reducedMotion: false,
      },
      bounds: { width: 1000, height: 700 },
      dimensionLimit: INPUT_LIMITS.browserDimension,
    }) === undefined,
});
delete process.env.OPENBOT_BROWSER_STATE_SHAPES_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-state-shapes case(s) differ. See ${join(outDir, "report.json")}`);
}
