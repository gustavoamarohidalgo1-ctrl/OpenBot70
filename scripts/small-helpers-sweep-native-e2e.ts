import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { operations as settingLinksOps } from "../src/backend/agent/setting-links-native";
import { operations as attachmentFilesOps } from "../src/backend/attachment-files-native";
import { expiryTextNative } from "../src/backend/browser-card-fill-native";
import { operations as conversationSnapshotsOps } from "../src/backend/conversation-snapshots-native";
import { isAscii } from "../src/backend/native-guards";
import { nativeAdapter } from "../src/backend/native-request";
import { operations as opencodeConfigOps } from "../src/backend/opencode-config-native";
import { routineFlowDepthsNative } from "../src/backend/routine-flows/routine-flow-store-native";

const callNative = nativeAdapter("network-address");
function ipv6GroupsNative(address: string): number[] | null | undefined {
  if (!isAscii(address)) return undefined;
  return callNative.decode("ipv6GroupsNative", { op: "ipv6Groups", address });
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "small-helpers-sweep-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsed(text: string | null | undefined): object | string | null | undefined {
  if (text === undefined || text === null) return text;
  return JSON.parse(text);
}

function push(results: CaseResult[], name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: native !== undefined && same(native, expected),
    nativeUsed: native !== undefined,
  });
}

const results: CaseResult[] = [];

push(results, "ipv6-groups", ipv6GroupsNative("2001:db8::1"), [8193, 3512, 0, 0, 0, 0, 0, 1]);
push(results, "ipv6-mapped", ipv6GroupsNative("::ffff:192.168.0.1"), [0, 0, 0, 0, 0, 65535, 49320, 1]);
push(results, "ipv6-bad", ipv6GroupsNative("not-an-ip"), null);
push(results, "ipv6-zone", ipv6GroupsNative("fe80::1%eth0"), [65152, 0, 0, 0, 0, 0, 0, 1]);

push(
  results,
  "merge-opencode-config",
  opencodeConfigOps.mergeOpenCodeConfigNative({
    base: { theme: "dark" },
    hasEntries: true,
    entries: { go: { options: { apiKey: "k" } } },
    titleOff: { title: { disable: true } },
    hasNative: false,
    nativeProviders: null,
  }),
  { theme: "dark", agent: { title: { disable: true } }, provider: { go: { options: { apiKey: "k" } } } },
);

push(
  results,
  "expiry-letters",
  expiryTextNative({ month: "03", year: "2031", placeholder: "MM / YY", maxLength: 5 }),
  "03 / 31",
);
push(
  results,
  "expiry-letters-full",
  expiryTextNative({ month: "03", year: "2031", placeholder: "MM-YYYY", maxLength: 5 }),
  "03-2031",
);
push(
  results,
  "expiry-example",
  expiryTextNative({ month: "12", year: "2030", placeholder: "12/30", maxLength: 5 }),
  "12/30",
);
push(
  results,
  "expiry-example-full",
  expiryTextNative({ month: "12", year: "2030", placeholder: "12 - 2030", maxLength: 9 }),
  "12 - 2030",
);
push(
  results,
  "expiry-fallback-4",
  expiryTextNative({ month: "01", year: "2029", placeholder: "Expiry", maxLength: 4 }),
  "0129",
);
push(
  results,
  "expiry-fallback-7",
  expiryTextNative({ month: "01", year: "2029", placeholder: "Expiry", maxLength: 7 }),
  "01/2029",
);

push(
  results,
  "attachment-record",
  parsed(
    attachmentFilesOps.attachmentRecordNative({
      id: "a1",
      name: "photo.png",
      size: 42,
      path: "/tmp/photo.png",
      digest: "abc",
      metadata: { mimeType: "image/png" },
      previewUrl: "openbot-avatar://x",
    }),
  ),
  {
    id: "a1",
    name: "photo.png",
    size: 42,
    mimeType: "image/png",
    previewUrl: "openbot-avatar://x",
    path: "/tmp/photo.png",
    sha256: "abc",
  },
);

push(
  results,
  "merge-snapshots",
  parsed(
    conversationSnapshotsOps.mergeSnapshotsNative({
      storedThreadId: "thread-old",
      live: { agentId: "agent-1", threadId: null, activeTurnId: "turn-1", revision: 5 },
      messages: [{ id: "m1" }],
    }),
  ),
  { agentId: "agent-1", threadId: "thread-old", activeTurnId: "turn-1", revision: 5, messages: [{ id: "m1" }] },
);

push(results, "rank-indexes", settingLinksOps.rankIndexesNative([0, 5, 5, 1, 9], 3), [4, 1, 2]);
push(results, "rank-indexes-empty", settingLinksOps.rankIndexesNative([0, 0], 5), []);

push(
  results,
  "flow-depths",
  parsed(
    routineFlowDepthsNative("owner", [
      { fromAgentId: "owner", toAgentId: "a" },
      { fromAgentId: "a", toAgentId: "b" },
      { fromAgentId: "owner", toAgentId: "b" },
      { fromAgentId: "b", toAgentId: "c" },
    ]),
  ),
  [
    ["owner", 0],
    ["a", 1],
    ["b", 2],
    ["c", 3],
  ],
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
  throw new Error(`${report.failed} small helper case(s) differ. See ${join(outDir, "report.json")}`);
}
