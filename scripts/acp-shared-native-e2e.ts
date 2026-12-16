import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asksForStartModels, isDynamicToolNamespace, withStartModels } from "../src/backend/acp-shared";
import {
  asksForStartModelsNative,
  isDynamicToolNamespaceNative,
  withStartModelsNative,
} from "../src/backend/acp-shared-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "acp-shared-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_ACP_SHARED_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_ACP_SHARED_DISABLED;
  const native = run();
  process.env.OPENBOT_ACP_SHARED_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_ACP_SHARED_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const withCases: unknown[] = [
  {},
  { a: 1 },
  { openbotStartModels: false },
  { openbotStartModels: true, other: "x" },
  null,
  "str",
  [1, 2],
  42,
  { nested: { list: [1, { deep: true }] } },
  undefined,
];
for (const [index, params] of withCases.entries()) {
  compare(`with-start-${index}`, () => withStartModels(params));
  compare(`asks-start-${index}`, () => asksForStartModels(params));
}

const namespaceCases: unknown[] = [
  { type: "namespace", name: "ns", tools: [{ type: "function", name: "f", inputSchema: { type: "object" } }] },
  { type: "namespace", name: "ns", tools: [] },
  { type: "namespace", name: "ns", tools: [{ type: "function", name: "f" }] },
  { type: "namespace", name: "ns", tools: [{ type: "function", name: "f", inputSchema: [] }] },
  { type: "namespace", name: 3, tools: [] },
  { type: "other", name: "ns", tools: [] },
  { type: "namespace", name: "ns", tools: "nope" },
  { type: "namespace", name: "ns", tools: [{ type: "other", name: "f", inputSchema: {} }] },
  null,
  "namespace",
];
for (const [index, value] of namespaceCases.entries()) {
  compare(`tool-namespace-${index}`, () => isDynamicToolNamespace(value));
}

delete process.env.OPENBOT_ACP_SHARED_DISABLED;
results.push({
  name: "direct-facades",
  pass:
    JSON.stringify(withStartModelsNative({ a: 1 })) === '{"a":1,"openbotStartModels":true}' &&
    JSON.stringify(withStartModelsNative(null)) === '{"openbotStartModels":true}' &&
    asksForStartModelsNative({ openbotStartModels: true }) === true &&
    asksForStartModelsNative({ openbotStartModels: "yes" }) === false &&
    isDynamicToolNamespaceNative(namespaceCases[0]) === true &&
    isDynamicToolNamespaceNative(namespaceCases[2]) === false,
});
process.env.OPENBOT_ACP_SHARED_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    withStartModelsNative({}) === undefined &&
    asksForStartModelsNative({}) === undefined &&
    isDynamicToolNamespaceNative(null) === undefined,
});
delete process.env.OPENBOT_ACP_SHARED_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} acp-shared case(s) differ. See ${join(outDir, "report.json")}`);
}
