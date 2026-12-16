import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { readLimitedBody } from "../src/backend/limited-body";
import { declaredTooLargeNative } from "../src/backend/limited-body-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "limited-body-native-e2e");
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

interface DeclaredCase {
  readonly name: string;
  readonly text: string | null;
  readonly limit: number;
  readonly nativeExpected: boolean;
}

const cases: DeclaredCase[] = [
  { name: "missing-header", text: null, limit: 100, nativeExpected: true },
  { name: "empty-header", text: "", limit: 100, nativeExpected: true },
  { name: "blank-header", text: "   ", limit: 100, nativeExpected: true },
  { name: "exact-limit", text: "100", limit: 100, nativeExpected: true },
  { name: "over-limit", text: "101", limit: 100, nativeExpected: true },
  { name: "padded-over", text: " 101 ", limit: 100, nativeExpected: true },
  { name: "plus-sign", text: "+101", limit: 100, nativeExpected: true },
  { name: "negative", text: "-101", limit: 100, nativeExpected: true },
  { name: "fraction-over", text: "100.5", limit: 100, nativeExpected: true },
  { name: "exponent-equal", text: "1e2", limit: 100, nativeExpected: true },
  { name: "exponent-over", text: "1.01e2", limit: 100, nativeExpected: true },
  { name: "hex-over", text: "0x65", limit: 100, nativeExpected: true },
  { name: "hex-equal", text: "0x64", limit: 100, nativeExpected: true },
  { name: "binary-over", text: "0b1100101", limit: 100, nativeExpected: true },
  { name: "octal-over", text: "0o145", limit: 100, nativeExpected: true },
  { name: "signed-hex-nan", text: "-0x65", limit: 100, nativeExpected: true },
  { name: "infinity", text: "Infinity", limit: 100, nativeExpected: true },
  { name: "negative-infinity", text: "-Infinity", limit: 100, nativeExpected: true },
  { name: "huge-exponent", text: "1e999", limit: 100, nativeExpected: true },
  { name: "invalid-text", text: "abc", limit: 100, nativeExpected: true },
  { name: "trailing-junk", text: "12a", limit: 100, nativeExpected: true },
  { name: "leading-dot", text: ".5", limit: 100, nativeExpected: true },
  { name: "trailing-dot", text: "101.", limit: 100, nativeExpected: true },
  { name: "double-sign", text: "--5", limit: 100, nativeExpected: true },
  { name: "bare-hex-prefix", text: "0x", limit: 100, nativeExpected: true },
  { name: "nonascii-fallback", text: "café", limit: 100, nativeExpected: false },
];

for (const entry of cases) {
  const oracle = entry.text === null ? false : Number.isFinite(Number(entry.text)) && Number(entry.text) > entry.limit;
  const native = declaredTooLargeNative(entry.text, entry.limit);
  record(entry.name, entry.nativeExpected ? native === oracle : native === undefined, native !== undefined);
}

const probe = new Response("hi", { headers: { "content-length": "999" } });
if (probe.headers.get("content-length") === "999") {
  const runWired = async (): Promise<string> => {
    const failing = (reason: "too-large" | "unreadable"): Error => new Error(reason);
    try {
      const body = await Effect.runPromise(
        readLimitedBody(new Response("hi", { headers: { "content-length": "999" } }), 100, failing),
      );
      return `ok:${body.toString()}`;
    } catch (error) {
      return `fail:${error instanceof Error ? error.message : "unknown"}`;
    }
  };
  process.env.OPENBOT_LIMITED_BODY_DISABLED = "1";
  const expectedWired = await runWired();
  delete process.env.OPENBOT_LIMITED_BODY_DISABLED;
  const wired = await runWired();
  record("wired:declared-too-large", wired === expectedWired && wired === "fail:too-large", true);
} else {
  record("wired:declared-too-large", true, false);
}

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
  throw new Error(`${report.failed} limited body case(s) differ. See ${join(outDir, "report.json")}`);
}
