import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isCrossDeviceError, isMissingFileError } from "../src/backend/file-errors";
import { fileErrorCodeIsNative } from "../src/backend/file-errors-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "file-errors-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_FILE_ERRORS_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_FILE_ERRORS_DISABLED;
  const native = run();
  process.env.OPENBOT_FILE_ERRORS_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_FILE_ERRORS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

function codedError(code: unknown): Error {
  const error = new Error("boom");
  Object.defineProperty(error, "code", { value: code });
  return error;
}

const cases: unknown[] = [
  codedError("ENOENT"),
  codedError("EXDEV"),
  codedError("EACCES"),
  codedError(404),
  codedError(null),
  new Error("plain"),
  "ENOENT",
  null,
  undefined,
  { code: "ENOENT" },
];

for (const [index, error] of cases.entries()) {
  compare(`missing-${index}`, () => isMissingFileError(error));
  compare(`cross-device-${index}`, () => isCrossDeviceError(error));
}

delete process.env.OPENBOT_FILE_ERRORS_DISABLED;
results.push({
  name: "direct-facade",
  pass:
    fileErrorCodeIsNative({ isError: true, code: "ENOENT", expected: "ENOENT" }) === true &&
    fileErrorCodeIsNative({ isError: true, code: "ENOENT", expected: "EXDEV" }) === false &&
    fileErrorCodeIsNative({ isError: false, code: "ENOENT", expected: "ENOENT" }) === false &&
    fileErrorCodeIsNative({ isError: true, code: null, expected: "ENOENT" }) === false,
});
process.env.OPENBOT_FILE_ERRORS_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: fileErrorCodeIsNative({ isError: true, code: "ENOENT", expected: "ENOENT" }) === undefined,
});
delete process.env.OPENBOT_FILE_ERRORS_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} file-errors case(s) differ. See ${join(outDir, "report.json")}`);
}
