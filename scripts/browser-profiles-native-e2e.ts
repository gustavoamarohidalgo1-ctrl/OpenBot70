import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { type BrowserProfileRecord, BrowserProfileStore } from "../src/backend/browser-profiles/browser-profile-store";
import {
  browserProfileRecordNative,
  browserProxyRecordNative,
  namedTargetPickNative,
  nameMismatchGuardNative,
  profileLimitReachedNative,
  sameNameAccentNative,
} from "../src/backend/browser-profiles/browser-profiles-native";
import { type BrowserProxyRecord, BrowserProxyStore } from "../src/backend/browser-profiles/browser-proxy-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-profiles-native-e2e");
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

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const profileCases: Array<{ name: string; row: DynamicRecord; expected: unknown }> = [
  {
    name: "valid",
    row: { profile_id: "p1", name: "Main", hue: 30 },
    expected: { kind: "record", record: { id: "p1", name: "Main", hue: 30 } },
  },
  {
    name: "hue-string",
    row: { profile_id: "p1", name: "Main", hue: "30" },
    expected: { kind: "badColumn", column: "hue" },
  },
  {
    name: "hue-null",
    row: { profile_id: "p1", name: "Main", hue: null },
    expected: { kind: "badColumn", column: "hue" },
  },
  {
    name: "hue-unlisted",
    row: { profile_id: "p1", name: "Main", hue: 999 },
    expected: { kind: "badHue" },
  },
  {
    name: "hue-before-id",
    row: { profile_id: 7, name: "Main", hue: 999 },
    expected: { kind: "badHue" },
  },
  {
    name: "id-number",
    row: { profile_id: 7, name: "Main", hue: 30 },
    expected: { kind: "badColumn", column: "profile_id" },
  },
  {
    name: "name-missing",
    row: { profile_id: "p1", hue: 30 },
    expected: { kind: "badColumn", column: "name" },
  },
  {
    name: "hue-float-listed",
    row: { profile_id: "p1", name: "Main", hue: 30.0 },
    expected: { kind: "record", record: { id: "p1", name: "Main", hue: 30 } },
  },
];

for (const entry of profileCases) {
  const native = browserProfileRecordNative(entry.row);
  record(`profile:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const proxyCases: Array<{ name: string; row: DynamicRecord; expected: unknown }> = [
  {
    name: "computer-valid",
    row: { proxy_id: "x1", kind: "computer", member_id: "m1" },
    expected: { kind: "record", record: { kind: "computer", id: "x1", memberId: "m1" } },
  },
  {
    name: "address-valid",
    row: {
      proxy_id: "x2",
      kind: "address",
      scheme: "socks5",
      host: "proxy.example",
      port: 1080,
      username: "user",
      has_password: 1,
    },
    expected: {
      kind: "record",
      record: {
        kind: "address",
        id: "x2",
        scheme: "socks5",
        host: "proxy.example",
        port: 1080,
        username: "user",
        hasPassword: true,
      },
    },
  },
  {
    name: "address-no-password",
    row: {
      proxy_id: "x2",
      kind: "address",
      scheme: "http",
      host: "proxy.example",
      port: 8080,
      username: null,
      has_password: 0,
    },
    expected: {
      kind: "record",
      record: {
        kind: "address",
        id: "x2",
        scheme: "http",
        host: "proxy.example",
        port: 8080,
        username: null,
        hasPassword: false,
      },
    },
  },
  {
    name: "address-password-two",
    row: {
      proxy_id: "x2",
      kind: "address",
      scheme: "https",
      host: "proxy.example",
      port: 443,
      username: null,
      has_password: 2,
    },
    expected: {
      kind: "record",
      record: {
        kind: "address",
        id: "x2",
        scheme: "https",
        host: "proxy.example",
        port: 443,
        username: null,
        hasPassword: false,
      },
    },
  },
  {
    name: "kind-bad",
    row: { proxy_id: "x1", kind: "other", member_id: "m1" },
    expected: { kind: "badColumn", column: "kind" },
  },
  {
    name: "id-before-scheme",
    row: { proxy_id: 5, kind: "address", scheme: "bad", host: "h", port: 1, username: null, has_password: 0 },
    expected: { kind: "badColumn", column: "proxy_id" },
  },
  {
    name: "scheme-bad",
    row: { proxy_id: "x", kind: "address", scheme: "bad", host: "h", port: 1, username: null, has_password: 0 },
    expected: { kind: "badColumn", column: "scheme" },
  },
  {
    name: "host-number",
    row: { proxy_id: "x", kind: "address", scheme: "http", host: 9, port: 1, username: null, has_password: 0 },
    expected: { kind: "badColumn", column: "host" },
  },
  {
    name: "port-string",
    row: { proxy_id: "x", kind: "address", scheme: "http", host: "h", port: "80", username: null, has_password: 0 },
    expected: { kind: "badColumn", column: "port" },
  },
  {
    name: "username-number",
    row: { proxy_id: "x", kind: "address", scheme: "http", host: "h", port: 80, username: 4, has_password: 0 },
    expected: { kind: "badColumn", column: "username" },
  },
  {
    name: "has-password-string",
    row: { proxy_id: "x", kind: "address", scheme: "http", host: "h", port: 80, username: null, has_password: "1" },
    expected: { kind: "badColumn", column: "has_password" },
  },
  {
    name: "member-number",
    row: { proxy_id: "x", kind: "computer", member_id: 3 },
    expected: { kind: "badColumn", column: "member_id" },
  },
];

for (const entry of proxyCases) {
  const native = browserProxyRecordNative(entry.row);
  record(`proxy:${entry.name}`, same(native, entry.expected), native !== undefined);
}

const nonascii = browserProfileRecordNative({ profile_id: "p1", name: "Café", hue: 30 });
record("profile:nonascii-fallback", nonascii === undefined, false);

const root = await mkdtemp(join(tmpdir(), "openbot-browser-profiles-native-"));
const database = new OpenBotDatabase(root);
await Effect.runPromise(Effect.result(database.initialize()).pipe(Effect.asVoid));
const profiles = new BrowserProfileStore(database);
const proxies = new BrowserProxyStore(database);
const created = profiles.create("Main", 30);
const proxyId = proxies.create({
  scheme: "socks5",
  host: "proxy.example",
  port: 1080,
  username: "user",
  password: new TextEncoder().encode("secret"),
});
const computer = proxies.ensureComputer("member-1");

interface WiredStores {
  profileList: BrowserProfileRecord[];
  profileGet: BrowserProfileRecord | null;
  proxyList: BrowserProxyRecord[];
  proxyGet: BrowserProxyRecord | null;
  computerGet: BrowserProxyRecord | null;
}

function wiredRun(disabled: boolean): WiredStores {
  if (disabled) process.env.OPENBOT_BROWSER_PROFILES_DISABLED = "1";
  else delete process.env.OPENBOT_BROWSER_PROFILES_DISABLED;
  return {
    profileList: profiles.list(),
    profileGet: profiles.get(created.id) ?? null,
    proxyList: proxies.list(),
    proxyGet: proxies.get(proxyId) ?? null,
    computerGet: proxies.get(computer.id) ?? null,
  };
}

const wiredExpected = wiredRun(true);
const wiredActual = wiredRun(false);
record(
  "wired:stores",
  same(wiredActual, wiredExpected) &&
    same(wiredActual.profileList, [created]) &&
    same(wiredActual.computerGet, computer),
  true,
);

process.env.OPENBOT_BROWSER_PROFILES_DISABLED = "1";
const disabledExpected = browserProfileRecordNative({ profile_id: "p1", name: "Main", hue: 30 });
const disabledNative = browserProxyRecordNative({ proxy_id: "x", kind: "computer", member_id: "m" });
delete process.env.OPENBOT_BROWSER_PROFILES_DISABLED;
record("disabled:facade-fallback", disabledExpected === undefined && disabledNative === undefined, false);

database.close();

record(
  "tool:name-decisions",
  sameNameAccentNative("Café".normalize("NFD"), "Cafe".normalize("NFD")) === true &&
    namedTargetPickNative([false, true, true]) === 1 &&
    namedTargetPickNative([false]) === null &&
    profileLimitReachedNative(true, 5, 5) === true &&
    profileLimitReachedNative(false, 9, 5) === false &&
    nameMismatchGuardNative(true, false) === true &&
    nameMismatchGuardNative(true, true) === false,
  true,
);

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
  throw new Error(`${report.failed} browser profiles case(s) differ. See ${join(outDir, "report.json")}`);
}
