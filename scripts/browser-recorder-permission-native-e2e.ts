import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecorderTabCapture, RECORDER_ORIGIN } from "../src/backend/browser-recorder-permission";
import { isRecorderTabCaptureNative } from "../src/backend/browser-recorder-permission-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-recorder-permission-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED;
  const native = run();
  process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const origin = `${RECORDER_ORIGIN}/`;
const cases: Array<{
  readonly permission: string;
  readonly requestingUrl: string;
  readonly securityOrigin?: string;
  readonly mediaTypes?: readonly string[];
  readonly captureStarting: boolean;
}> = [
  {
    permission: "display-capture",
    requestingUrl: "https://example.com",
    securityOrigin: origin,
    mediaTypes: ["video"],
    captureStarting: true,
  },
  {
    permission: "display-capture",
    requestingUrl: "https://example.com",
    securityOrigin: origin,
    mediaTypes: ["video"],
    captureStarting: false,
  },
  {
    permission: "media",
    requestingUrl: "https://example.com",
    securityOrigin: origin,
    mediaTypes: ["video"],
    captureStarting: true,
  },
  {
    permission: "display-capture",
    requestingUrl: "https://example.com",
    securityOrigin: RECORDER_ORIGIN,
    mediaTypes: ["video"],
    captureStarting: true,
  },
  {
    permission: "display-capture",
    requestingUrl: "https://example.com",
    securityOrigin: origin,
    mediaTypes: ["audio", "video"],
    captureStarting: true,
  },
  {
    permission: "display-capture",
    requestingUrl: "https://example.com",
    securityOrigin: origin,
    mediaTypes: ["audio"],
    captureStarting: true,
  },
  {
    permission: "display-capture",
    requestingUrl: "https://example.com",
    securityOrigin: origin,
    captureStarting: true,
  },
  { permission: "display-capture", requestingUrl: "https://example.com", mediaTypes: ["video"], captureStarting: true },
];
for (const [index, entry] of cases.entries()) {
  compare(`recorder-capture-${index}`, () => isRecorderTabCapture(entry.permission, entry, entry.captureStarting));
}

delete process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED;
results.push({
  name: "direct-facade",
  pass:
    isRecorderTabCaptureNative({
      permission: "display-capture",
      securityOrigin: origin,
      mediaTypes: ["video"],
      captureStarting: true,
    }) === true &&
    isRecorderTabCaptureNative({
      permission: "display-capture",
      securityOrigin: origin,
      mediaTypes: ["video"],
      captureStarting: false,
    }) === false,
});
process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    isRecorderTabCaptureNative({
      permission: "display-capture",
      securityOrigin: origin,
      mediaTypes: ["video"],
      captureStarting: true,
    }) === undefined,
});
delete process.env.OPENBOT_BROWSER_RECORDER_PERMISSION_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-recorder-permission case(s) differ. See ${join(outDir, "report.json")}`);
}
