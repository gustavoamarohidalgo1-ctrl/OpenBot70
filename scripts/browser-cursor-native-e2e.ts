import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browserViewCursor } from "../src/backend/browser-cursor";
import { browserViewCursorNative } from "../src/backend/browser-cursor-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-cursor-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_CURSOR_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_BROWSER_CURSOR_DISABLED;
  const native = run();
  process.env.OPENBOT_BROWSER_CURSOR_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_BROWSER_CURSOR_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const cases: readonly string[] = [
  "pointer",
  "hand",
  "text",
  "vertical-text",
  "crosshair",
  "cell",
  "wait",
  "progress",
  "help",
  "move",
  "m-panning",
  "grab",
  "grabbing",
  "not-allowed",
  "nodrop",
  "drag-drop-none",
  "zoom-in",
  "zoom-out",
  "e-resize",
  "w-resize",
  "ew-resize",
  "ew-no-resize",
  "m-panning-horizontal",
  "n-resize",
  "s-resize",
  "ns-resize",
  "ns-no-resize",
  "m-panning-vertical",
  "ne-resize",
  "sw-resize",
  "nesw-resize",
  "nesw-no-resize",
  "nw-resize",
  "se-resize",
  "nwse-resize",
  "nwse-no-resize",
  "col-resize",
  "row-resize",
  "none",
  "default",
  "unknown-cursor",
  "",
  "POINTER",
];
for (const [index, electronType] of cases.entries()) {
  compare(`cursor-${index}`, () => browserViewCursor(electronType));
}

delete process.env.OPENBOT_BROWSER_CURSOR_DISABLED;
results.push({
  name: "direct-facade",
  pass:
    browserViewCursorNative("hand") === "pointer" &&
    browserViewCursorNative("m-panning-vertical") === "ns-resize" &&
    browserViewCursorNative("bogus") === "default",
});
process.env.OPENBOT_BROWSER_CURSOR_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass: browserViewCursorNative("hand") === undefined,
});
delete process.env.OPENBOT_BROWSER_CURSOR_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-cursor case(s) differ. See ${join(outDir, "report.json")}`);
}
