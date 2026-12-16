import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { isAdditionalSettingNative, sessionSettingsSnapshotNative } from "../src/backend/acp-configuration-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "session-settings-native-e2e");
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
const validEfforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
const effortOption = {
  id: "thought",
  name: "Thought",
  category: "thought_level",
  type: "select",
  currentValue: "high",
  options: [{ value: "high", name: "High" }],
};
const plainOption = {
  id: "theme",
  name: "Theme",
  type: "select",
  currentValue: "dark",
  options: [
    { value: "dark", name: "Dark" },
    { value: "light", name: "Light" },
  ],
};
const restrictedOption = {
  id: "apiKey",
  name: "API Key",
  type: "boolean",
  currentValue: false,
};
results.push({
  name: "additional-effort",
  pass: isAdditionalSettingNative({ option: effortOption, categories: ["thought_level"], validEfforts }) === false,
  nativeUsed:
    isAdditionalSettingNative({ option: effortOption, categories: ["thought_level"], validEfforts }) !== undefined,
});
results.push({
  name: "additional-plain",
  pass: isAdditionalSettingNative({ option: plainOption, categories: ["thought_level"], validEfforts }) === true,
  nativeUsed:
    isAdditionalSettingNative({ option: plainOption, categories: ["thought_level"], validEfforts }) !== undefined,
});
results.push({
  name: "additional-restricted",
  pass: isAdditionalSettingNative({ option: restrictedOption, categories: ["thought_level"], validEfforts }) === false,
  nativeUsed:
    isAdditionalSettingNative({ option: restrictedOption, categories: ["thought_level"], validEfforts }) !== undefined,
});
const snapshot = parseNative(
  sessionSettingsSnapshotNative({
    options: [effortOption, plainOption, restrictedOption],
    categories: ["thought_level"],
    validEfforts,
  }),
);
const snapshotOptions = isDynamicRecord(snapshot) && Array.isArray(snapshot.options) ? snapshot.options : undefined;
results.push({
  name: "session-snapshot",
  pass:
    snapshotOptions?.length === 1 &&
    isDynamicRecord(snapshotOptions[0]) &&
    snapshotOptions[0].id === "theme" &&
    Array.isArray(snapshotOptions[0].options),
  nativeUsed: snapshot !== undefined,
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
  throw new Error(`${report.failed} session settings case(s) differ. See ${join(outDir, "report.json")}`);
}
