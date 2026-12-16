import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrowserTarget } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { ACTIONABLE_ROLES, type SnapshotTarget, semanticAxMatchesInFrames } from "../src/backend/browser-cdp-snapshot";
import type { CdpResult } from "../src/backend/browser-cdp-values";
import { semanticAxMatchesNative } from "../src/backend/browser-snapshot-native";

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-snapshot-matches-native-e2e");
const BINARY = resolve(
  import.meta.dirname,
  "../native/target/release",
  process.platform === "win32" ? "openbot-browser-snapshot.exe" : "openbot-browser-snapshot",
);

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

mkdirSync(OUT, { recursive: true });
if (!isFile(BINARY)) {
  const built = spawnSync(
    "cargo",
    [
      "build",
      "--release",
      "--manifest-path",
      resolve(import.meta.dirname, "../native/Cargo.toml"),
      "-p",
      "openbot-browser-snapshot",
    ],
    { stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error("The browser snapshot binary did not build.");
}
process.env.OPENBOT_BROWSER_SNAPSHOT_PATH = BINARY;
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;

interface AxSpec {
  readonly id: unknown;
  readonly role: unknown;
  readonly name: unknown;
  readonly description?: unknown;
  readonly ignored?: boolean;
}

function axNode(spec: AxSpec): CdpResult {
  return {
    backendDOMNodeId: spec.id,
    ignored: spec.ignored ?? false,
    role: { value: spec.role },
    name: { value: spec.name },
    description: { value: spec.description ?? "" },
  };
}

type RoleOrTextTarget = Extract<BrowserTarget, { kind: "role" | "text" }>;

interface CaseSpec {
  readonly name: string;
  readonly frames: CdpResult[][];
  readonly capture: SnapshotTarget;
  readonly target: RoleOrTextTarget;
  readonly allowNonActionableRole: boolean;
  readonly limit: number;
}

const withIds: SnapshotTarget = { sessionId: "session-1", targetId: "target-1" };
const withoutIds: SnapshotTarget = {};

const cases: CaseSpec[] = [
  {
    name: "role-match",
    frames: [[axNode({ id: 1, role: "Button", name: "Save changes" }), axNode({ id: 2, role: "link", name: "Go" })]],
    capture: withIds,
    target: { kind: "role", role: "BUTTON", name: "save" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "role-nonactionable-blocked",
    frames: [[axNode({ id: 3, role: "banner", name: "Headline" })]],
    capture: withIds,
    target: { kind: "role", role: "banner" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "role-nonactionable-allowed",
    frames: [[axNode({ id: 3, role: "banner", name: "Headline" })]],
    capture: withIds,
    target: { kind: "role", role: "banner" },
    allowNonActionableRole: true,
    limit: 5,
  },
  {
    name: "role-no-name-filter",
    frames: [[axNode({ id: 4, role: "button", name: "One" }), axNode({ id: 5, role: "button", name: "Two" })]],
    capture: withoutIds,
    target: { kind: "role", role: "button" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "text-target-description",
    frames: [[axNode({ id: 6, role: "textbox", name: "Notes", description: "Search the site" })]],
    capture: withIds,
    target: { kind: "text", text: "search" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "text-exact-trim",
    frames: [[axNode({ id: 7, role: "button", name: "  Save  " })]],
    capture: withoutIds,
    target: { kind: "text", text: "save", exact: true },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "dedupe-across-frames",
    frames: [[axNode({ id: 8, role: "button", name: "First" })], [axNode({ id: 8, role: "button", name: "Second" })]],
    capture: withIds,
    target: { kind: "role", role: "button" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "ignored-then-valid",
    frames: [
      [axNode({ id: 9, role: "button", name: "Hidden", ignored: true })],
      [axNode({ id: 9, role: "button", name: "Shown" })],
    ],
    capture: withIds,
    target: { kind: "role", role: "button" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "bad-ids",
    frames: [
      [
        axNode({ id: 0, role: "button", name: "Zero" }),
        axNode({ id: "11", role: "button", name: "String id" }),
        { role: { value: "button" }, name: { value: "No id" } },
        axNode({ id: 12, role: "button", name: "Valid" }),
      ],
    ],
    capture: withoutIds,
    target: { kind: "role", role: "button" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "limit-early-exit",
    frames: [
      [
        axNode({ id: 13, role: "button", name: "A" }),
        axNode({ id: 14, role: "button", name: "B" }),
        axNode({ id: 15, role: "button", name: "C" }),
      ],
    ],
    capture: withIds,
    target: { kind: "role", role: "button" },
    allowNonActionableRole: false,
    limit: 2,
  },
  {
    name: "unicode-case",
    frames: [[axNode({ id: 16, role: "button", name: "Éclair" }), axNode({ id: 17, role: "button", name: "Straße" })]],
    capture: withIds,
    target: { kind: "text", text: "éCLAIR" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "numeric-ax-values",
    frames: [[axNode({ id: 18, role: "BUTTON", name: 42 })]],
    capture: withIds,
    target: { kind: "role", role: "button", name: "42" },
    allowNonActionableRole: false,
    limit: 5,
  },
  {
    name: "empty-frames",
    frames: [[], []],
    capture: withIds,
    target: { kind: "role", role: "button" },
    allowNonActionableRole: false,
    limit: 5,
  },
];

const entries: { name: string; count: number }[] = [];
for (const spec of cases) {
  const expected = semanticAxMatchesInFrames(
    spec.frames,
    spec.capture,
    spec.target,
    spec.allowNonActionableRole,
    spec.limit,
  );
  const native = await Effect.runPromise(
    semanticAxMatchesNative({
      frames: spec.frames,
      sessionId: spec.capture.sessionId,
      targetId: spec.capture.targetId,
      target: spec.target,
      allowNonActionableRole: spec.allowNonActionableRole,
      limit: spec.limit,
      actionableRoles: [...ACTIONABLE_ROLES],
    }),
  );
  assert.notEqual(native, null, `the native matches returned null in case ${spec.name}`);
  assert.deepEqual(native, expected, `the native matches differ in case ${spec.name}`);
  entries.push({ name: spec.name, count: expected.length });
}

process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED = "1";
assert.equal(
  await Effect.runPromise(
    semanticAxMatchesNative({
      frames: cases[0]?.frames ?? [],
      sessionId: "session-1",
      targetId: undefined,
      target: { kind: "role", role: "button" },
      allowNonActionableRole: false,
      limit: 5,
      actionableRoles: [...ACTIONABLE_ROLES],
    }),
  ),
  null,
  "disabled native matches must return null",
);
delete process.env.OPENBOT_BROWSER_SNAPSHOT_DISABLED;
entries.push({ name: "disabled-returns-null", count: 0 });

const report = { cases: entries.length, entries, binary: BINARY };
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`browser-snapshot-matches-native-e2e: ${entries.length} case groups passed\n`);
