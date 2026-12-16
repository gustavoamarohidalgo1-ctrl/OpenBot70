import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect, Scope } from "effect";
import { type IdleThread, IdleThreadPool } from "../src/backend/idle-thread-pool";
import {
  idleThreadArmNative,
  idleThreadIdleNative,
  idleThreadReleasedNative,
  idleThreadReleaseOverNative,
} from "../src/backend/idle-thread-pool-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "idle-thread-pool-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean): Promise<boolean> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await delay(5);
  }
  return predicate();
}

record("arm:can-release", idleThreadArmNative(true) === true, true);
record("arm:cannot-release", idleThreadArmNative(false) === false, true);
record("idle:registered-idle", idleThreadIdleNative(true, false, false) === true, true);
record("idle:active-turn", idleThreadIdleNative(true, true, false) === false, true);
record("idle:starting", idleThreadIdleNative(true, false, true) === false, true);
record("idle:unregistered", idleThreadIdleNative(false, false, false) === false, true);
record("released:released", idleThreadReleasedNative(true, false) === true, true);
record("released:both-present", idleThreadReleasedNative(true, true) === false, true);
record("released:none", idleThreadReleasedNative(false, false) === false, true);

interface ReleaseCase {
  readonly name: string;
  readonly entries: readonly {
    readonly id: string;
    readonly hasTimer: boolean;
    readonly idleSince: number;
    readonly isIdle: boolean;
  }[];
  readonly limit: number;
  readonly expected: readonly string[];
}

const releaseCases: ReleaseCase[] = [
  {
    name: "oldest-first",
    entries: [
      { id: "t1", hasTimer: true, idleSince: 300, isIdle: true },
      { id: "t2", hasTimer: true, idleSince: 100, isIdle: true },
      { id: "t3", hasTimer: true, idleSince: 200, isIdle: true },
    ],
    limit: 1,
    expected: ["t2", "t3"],
  },
  {
    name: "ties-keep-input-order",
    entries: [
      { id: "t1", hasTimer: true, idleSince: 100, isIdle: true },
      { id: "t2", hasTimer: true, idleSince: 100, isIdle: true },
    ],
    limit: 1,
    expected: ["t1"],
  },
  {
    name: "filters",
    entries: [
      { id: "no-timer", hasTimer: false, idleSince: 10, isIdle: true },
      { id: "busy", hasTimer: true, idleSince: 0, isIdle: true },
      { id: "not-idle", hasTimer: true, idleSince: 10, isIdle: false },
      { id: "old", hasTimer: true, idleSince: 500, isIdle: true },
    ],
    limit: 0,
    expected: ["old"],
  },
  {
    name: "fractional-limit",
    entries: [
      { id: "t1", hasTimer: true, idleSince: 1, isIdle: true },
      { id: "t2", hasTimer: true, idleSince: 2, isIdle: true },
      { id: "t3", hasTimer: true, idleSince: 3, isIdle: true },
      { id: "t4", hasTimer: true, idleSince: 4, isIdle: true },
    ],
    limit: 1.5,
    expected: ["t1", "t2"],
  },
  {
    name: "negative-limit",
    entries: [
      { id: "t2", hasTimer: true, idleSince: 200, isIdle: true },
      { id: "t1", hasTimer: true, idleSince: 100, isIdle: true },
    ],
    limit: -3,
    expected: ["t1", "t2"],
  },
  { name: "empty-entries", entries: [], limit: 0, expected: [] },
];

for (const entry of releaseCases) {
  const native = idleThreadReleaseOverNative(entry.entries, entry.limit);
  record(
    `selection:${entry.name}`,
    native !== undefined && JSON.stringify(native) === JSON.stringify(entry.expected),
    native !== undefined,
  );
}

record(
  "selection:nonfinite-fallback",
  idleThreadReleaseOverNative([{ id: "t1", hasTimer: true, idleSince: Number.NaN, isIdle: true }], 0) === undefined,
  false,
);
record(
  "selection:nonascii-fallback",
  idleThreadReleaseOverNative([{ id: "café", hasTimer: true, idleSince: 1, isIdle: true }], 0) === undefined,
  false,
);

process.env.OPENBOT_IDLE_THREAD_POOL_DISABLED = "1";
record("disabled-env:arm-fallback", idleThreadArmNative(true) === undefined, false);
record("disabled-env:selection-fallback", idleThreadReleaseOverNative([], 0) === undefined, false);
delete process.env.OPENBOT_IDLE_THREAD_POOL_DISABLED;

interface FakeThread extends IdleThread {
  readonly canReleaseNow: boolean;
}

function makeThread(id: string, canReleaseNow: boolean = true): FakeThread {
  return { id, activeTurn: null, idleRelease: null, idleSince: 0, canReleaseNow };
}

function makePool(disposed: string[], reopened: string[], idleLimit: number) {
  const scope = Scope.makeUnsafe();
  const pool = new IdleThreadPool<FakeThread, string>({
    releaseAfterMs: 60_000,
    scope: () => scope,
    idleLimit,
    canRelease: (thread) => thread.canReleaseNow,
    snapshot: (thread) => `snap:${thread.id}`,
    dispose: (thread) =>
      Effect.sync(() => {
        disposed.push(thread.id);
      }),
    reopen: (threadId, released) =>
      Effect.sync(() => {
        reopened.push(`${threadId}:${released}`);
        return null;
      }),
  });
  return { pool, scope };
}

{
  const disposed: string[] = [];
  const reopened: string[] = [];
  const { pool } = makePool(disposed, reopened, 1);
  const t1 = makeThread("t1");
  const t2 = makeThread("t2");
  const t3 = makeThread("t3");
  pool.add(t1);
  pool.add(t2);
  pool.add(t3);
  record("wired:add-arms-timers", t1.idleRelease !== null && t2.idleRelease !== null && t3.idleRelease !== null, true);
  t1.idleSince = 100;
  t2.idleSince = 200;
  t3.idleSince = 300;
  await Effect.runPromise(pool.markIdle(t3));
  const done = await waitFor(() => disposed.length === 2);
  record(
    "wired:mark-idle-releases-oldest-over-limit",
    done && disposed[0] === "t1" && disposed[1] === "t2" && pool.isReleased("t1") && !pool.has("t1"),
    true,
  );
  const restored = pool.released("t1");
  await Effect.runPromise(pool.wake("t1"));
  record(
    "wired:wake-reopens",
    restored === "snap:t1" && JSON.stringify(reopened) === JSON.stringify(["t1:snap:t1"]),
    true,
  );
  const cleared = pool.clear();
  record("wired:clear-returns-threads", cleared.length === 1 && cleared[0]?.id === "t3", true);
}

{
  const disposed: string[] = [];
  const reopened: string[] = [];
  const { pool } = makePool(disposed, reopened, 10);
  const blocked = makeThread("blocked", false);
  pool.add(blocked);
  record("wired:cannot-release-no-timer", blocked.idleRelease === null, true);
  const free = makeThread("free");
  pool.add(free);
  free.idleSince = 50;
  await Effect.runPromise(pool.releaseIdle());
  const done = await waitFor(() => disposed.length === 1);
  record("wired:release-idle-releases-armed-only", done && disposed[0] === "free", true);
  pool.clear();
}

process.env.OPENBOT_IDLE_THREAD_POOL_DISABLED = "1";

{
  const disposed: string[] = [];
  const reopened: string[] = [];
  const { pool } = makePool(disposed, reopened, 1);
  const t1 = makeThread("t1");
  const t2 = makeThread("t2");
  pool.add(t1);
  pool.add(t2);
  t1.idleSince = 100;
  t2.idleSince = 200;
  await Effect.runPromise(pool.markIdle(t2));
  const done = await waitFor(() => disposed.length === 1);
  record("wired:disabled-env-fallback", done && disposed[0] === "t1" && pool.isReleased("t1"), false);
  pool.clear();
}
delete process.env.OPENBOT_IDLE_THREAD_POOL_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} idle thread pool case(s) differ. See ${join(outDir, "report.json")}`);
}
