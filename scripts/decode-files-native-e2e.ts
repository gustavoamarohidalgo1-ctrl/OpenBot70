import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFilesNative } from "../src/backend/messaging/messaging-history-store-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "decode-files-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function parseNative(text: string | undefined): object | string | undefined {
  return text === undefined ? undefined : JSON.parse(text);
}
const results: CaseResult[] = [];
const native = parseNative(
  decodeFilesNative(
    JSON.stringify([
      { id: "f1", name: "a.txt", mimeType: "text/plain", size: 12, url: "https://x/a.txt", path: "/tmp/a.txt" },
      { id: 5, name: "bad" },
    ]),
  ),
);
results.push({
  name: "decode-files",
  pass:
    Array.isArray(native) &&
    native.length === 1 &&
    typeof native[0] === "object" &&
    native[0] !== null &&
    "id" in native[0] &&
    native[0].id === "f1" &&
    native[0].path === "/tmp/a.txt",
  nativeUsed: native !== undefined,
});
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
  throw new Error(`${report.failed} decode files case(s) differ. See ${join(outDir, "report.json")}`);
}
