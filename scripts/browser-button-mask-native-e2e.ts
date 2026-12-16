import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browserButtonMaskNative } from "../src/backend/browser-button-mask-native";
import { buttonMask } from "../src/backend/browser-cdp-input";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-button-mask-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly button: "left" | "middle" | "right";
}

const cases: Case[] = [
  { name: "left", button: "left" },
  { name: "middle", button: "middle" },
  { name: "right", button: "right" },
];
const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_BROWSER_BUTTON_MASK_DISABLED = "1";
  const expected = buttonMask(entry.button);
  delete process.env.OPENBOT_BROWSER_BUTTON_MASK_DISABLED;
  const native = browserButtonMaskNative(entry.button);
  const wired = buttonMask(entry.button);
  process.env.OPENBOT_BROWSER_BUTTON_MASK_DISABLED = "1";
  const fallback = buttonMask(entry.button);
  delete process.env.OPENBOT_BROWSER_BUTTON_MASK_DISABLED;
  const pass = wired === expected && fallback === expected && native === expected;
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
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
  throw new Error(`${report.failed} browser button mask case(s) differ. See ${join(outDir, "report.json")}`);
}
