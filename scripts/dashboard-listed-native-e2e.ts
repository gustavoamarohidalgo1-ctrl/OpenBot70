import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listedCardNative, requestNative } from "../src/backend/agent/dashboard-tools-native";

function refusalResponseNative(input: Parameters<typeof requestNative.api.refusalResponse>[0]) {
  const result = requestNative.api.refusalResponse(input);
  if (!result) return undefined;
  return {
    text: result.text,
    cols: typeof result.cols === "number" ? result.cols : null,
    rows: typeof result.rows === "number" ? result.rows : null,
  };
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "dashboard-listed-native-e2e");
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
function check(name: string, native: unknown, expected: unknown): void {
  results.push({
    name,
    pass: JSON.stringify(native) === JSON.stringify(expected),
    nativeUsed: native !== undefined,
  });
}
check(
  "listed-stat",
  parseNative(
    listedCardNative({
      card: {
        id: "c1",
        title: "Visits",
        body: { kind: "stat", value: "42", caption: "today" },
        cols: 2,
        rows: 1,
        agentId: "a1",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      agentId: "a1",
      withSource: false,
      chartType: null,
      refreshValue: null,
    }),
  ),
  {
    cardId: "c1",
    title: "Visits",
    kind: "stat",
    number: "42",
    caption: "today",
    cols: 2,
    rows: 1,
    madeByYou: true,
    updatedAt: "2026-01-01T00:00:00Z",
  },
);
check(
  "listed-chart-source",
  parseNative(
    listedCardNative({
      card: {
        id: "c2",
        title: "Trend",
        body: { kind: "chart", source: "line\n1,2" },
        cols: 4,
        rows: 2,
        agentId: "a2",
        request: "show trend",
        refresh: { everySeconds: 60 },
        updatedAt: "2026-01-02T00:00:00Z",
      },
      agentId: "a1",
      withSource: true,
      chartType: "line",
      refreshValue: { everySeconds: 60 },
    }),
  ),
  {
    cardId: "c2",
    title: "Trend",
    kind: "chart",
    chartType: "line",
    chart: "line\n1,2",
    cols: 4,
    rows: 2,
    madeByYou: false,
    request: "show trend",
    refresh: { everySeconds: 60 },
    updatedAt: "2026-01-02T00:00:00Z",
  },
);
check(
  "refusal-size",
  refusalResponseNative({
    reason: "size",
    message: "Too big.",
    hasBody: true,
    nearestCols: 4,
    nearestRows: 2,
    refreshMin: 30,
    refreshMax: 3600,
  }),
  { text: "Too big. The nearest size that fits is cols 4, rows 2.", cols: 4, rows: 2 },
);
check(
  "refusal-refresh",
  refusalResponseNative({
    reason: "refresh",
    message: "Bad refresh.",
    hasBody: false,
    nearestCols: null,
    nearestRows: null,
    refreshMin: 30,
    refreshMax: 3600,
  }),
  { text: "Bad refresh. Give refresh.command and refresh.everySeconds from 30 to 3600.", cols: null, rows: null },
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
  throw new Error(`${report.failed} dashboard listed case(s) differ. See ${join(outDir, "report.json")}`);
}
