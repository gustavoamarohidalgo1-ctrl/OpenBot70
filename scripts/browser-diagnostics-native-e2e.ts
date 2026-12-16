import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { BrowserDiagnostics } from "../src/backend/browser-diagnostics";
import { resolveBrowserSnapshotBinary } from "../src/backend/browser-snapshot-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-diagnostics-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

function canonicalText(value: unknown): string {
  const text = JSON.stringify(value, (_key, entry: unknown) => {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      return Object.fromEntries(
        Object.entries(entry)
          .filter(([key]) => key !== "timestamp")
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
      );
    }
    return entry;
  });
  return text ?? "undefined";
}

function matches(actual: unknown, expected: unknown): boolean {
  return canonicalText(actual) === canonicalText(expected);
}

function seeded(): BrowserDiagnostics {
  const diagnostics = new BrowserDiagnostics();
  diagnostics.add({ kind: "console", level: "error", message: "boom one" });
  diagnostics.add({ kind: "network", level: "info", message: "fetch done", url: "https://x/" });
  diagnostics.add({ kind: "console", level: "warning", message: "careful" });
  diagnostics.add({ kind: "load", level: "error", message: "boom two", url: "https://y/" });
  diagnostics.action({ action: "click", target: "#go", outcome: "success" });
  diagnostics.action({ action: "type", target: "#name", outcome: "error", detail: "not editable" });
  return diagnostics;
}

interface Case {
  readonly name: string;
  readonly run: (diagnostics: BrowserDiagnostics) => Promise<unknown>;
  readonly sync: (diagnostics: BrowserDiagnostics) => unknown;
}

const cases: Case[] = [
  {
    name: "snapshot",
    run: (diagnostics) => Effect.runPromise(diagnostics.snapshotAsync()),
    sync: (diagnostics) => diagnostics.snapshot(),
  },
  {
    name: "status-errors",
    run: (diagnostics) => Effect.runPromise(diagnostics.takeStatusErrorsAsync()),
    sync: (diagnostics) => diagnostics.takeStatusErrors(),
  },
];

const results: CaseResult[] = [];
const nativeUsed = resolveBrowserSnapshotBinary() !== null;
for (const entry of cases) {
  const expected = entry.sync(seeded());
  const actual = await entry.run(seeded());
  const pass = matches(actual, expected);
  results.push({ name: entry.name, pass, nativeUsed });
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
  throw new Error(`${report.failed} browser-diagnostics case(s) differ. See ${join(outDir, "report.json")}`);
}
