import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { marketplaceSourceNative, migrateLegacyAgentNative } from "../src/backend/agent-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "agent-store-2-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map((entry) => canonical(entry)).join(",") + "]";
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return "{" + entries.map(([key, entry]) => JSON.stringify(key) + ":" + canonical(entry)).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}
const results: CaseResult[] = [];
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: canonical(native) === canonical(expected),
    nativeUsed: native !== undefined,
  });
}
check("marketplace-undefined", marketplaceSourceNative(false, undefined), true);
check(
  "marketplace-valid",
  marketplaceSourceNative(true, { listingId: "l1", versionId: "v1", version: 2, skillIds: ["s1"], routineIds: [] }),
  true,
);
check(
  "marketplace-bad-version",
  marketplaceSourceNative(true, { listingId: "l1", versionId: "v1", version: 0, skillIds: [], routineIds: [] }),
  false,
);
check(
  "migrate-legacy",
  parseNative(
    migrateLegacyAgentNative(
      {
        id: "a1",
        name: "Helper",
        title: "Assistant",
        description: "Does things",
        notifications: true,
        model: "gpt-5",
        reasoningEffort: "medium",
        threadId: null,
        workspacePath: "/tmp/ws",
        preview: "",
        updatedAt: null,
      },
      "codex",
      "full",
    ),
  ),
  {
    access: "full",
    avatarHue: null,
    avatarSeed: "a1",
    avatarUrl: null,
    computerUse: true,
    description: "Does things",
    id: "a1",
    model: "gpt-5",
    name: "Helper",
    notifications: true,
    preview: "",
    provider: "codex",
    reasoningEffort: "medium",
    threadId: null,
    title: "Assistant",
    updatedAt: null,
    workspacePath: "/tmp/ws",
  },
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
  throw new Error(`${report.failed} agent store 2 case(s) differ. See ${join(outDir, "report.json")}`);
}
