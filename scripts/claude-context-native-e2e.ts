import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeContextCategories } from "../src/backend/claude-context-categories";
import { claudeContextCategoriesNative } from "../src/backend/claude-context-categories-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "claude-context-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, usage: unknown, direct: () => boolean): void {
  process.env.OPENBOT_CLAUDE_CONTEXT_DISABLED = "1";
  const expected = claudeContextCategories(usage);
  delete process.env.OPENBOT_CLAUDE_CONTEXT_DISABLED;
  const nativeOk = direct();
  const wired = claudeContextCategories(usage);
  process.env.OPENBOT_CLAUDE_CONTEXT_DISABLED = "1";
  const fallback = claudeContextCategories(usage);
  delete process.env.OPENBOT_CLAUDE_CONTEXT_DISABLED;
  const pass =
    JSON.stringify(wired) === JSON.stringify(expected) &&
    JSON.stringify(fallback) === JSON.stringify(expected) &&
    nativeOk;
  results.push({ name, pass, nativeUsed: nativeOk });
}

function nativeFor(usage: {
  totalTokens: number;
  categories: readonly { name: string; tokens: number; isDeferred?: boolean }[];
  messageBreakdown?: { toolCallTokens: number; toolResultTokens: number };
}): ReturnType<typeof claudeContextCategoriesNative> {
  return claudeContextCategoriesNative({
    totalTokens: usage.totalTokens,
    categories: usage.categories,
    toolCallTokens: usage.messageBreakdown?.toolCallTokens,
    toolResultTokens: usage.messageBreakdown?.toolResultTokens,
  });
}

const typical = {
  totalTokens: 1000,
  categories: [
    { name: "System prompt", tokens: 200 },
    { name: "Memory files", tokens: 100 },
    { name: "System tools", tokens: 150 },
    { name: "MCP tools", tokens: 50 },
    { name: "Skills", tokens: 80 },
    { name: "Custom agents", tokens: 20 },
    { name: "Messages", tokens: 400 },
  ],
  messageBreakdown: { toolCallTokens: 50, toolResultTokens: 70 },
};
compare("typical", typical, () => nativeFor(typical) !== undefined);

const excessPositive = { ...typical, totalTokens: 800, messageBreakdown: undefined };
compare("excess-positive-no-breakdown", excessPositive, () => nativeFor(excessPositive) !== undefined);

const excessNegative = { ...typical, totalTokens: 1200 };
compare("excess-negative-other", excessNegative, () => nativeFor(excessNegative) !== undefined);

const deferredSkipped = {
  totalTokens: 500,
  categories: [
    { name: "System prompt", tokens: 100 },
    { name: "System tools", tokens: 400, isDeferred: true },
    { name: "Messages", tokens: 400 },
  ],
};
compare("deferred-skipped", deferredSkipped, () => nativeFor(deferredSkipped) !== undefined);

const unknownSkipped = {
  totalTokens: 100,
  categories: [
    { name: "Something else", tokens: 999 },
    { name: "System prompt", tokens: 100 },
  ],
};
compare("unknown-name-skipped", unknownSkipped, () => nativeFor(unknownSkipped) !== undefined);

const messagesNegative = {
  totalTokens: 100,
  categories: [
    { name: "Messages", tokens: 10 },
    { name: "System prompt", tokens: 1000 },
  ],
};
compare("messages-negative-invalid", messagesNegative, () => nativeFor(messagesNegative) === undefined);

const noMessages = {
  totalTokens: 100,
  categories: [{ name: "System prompt", tokens: 100 }],
  messageBreakdown: { toolCallTokens: 10, toolResultTokens: 10 },
};
compare("no-messages-category", noMessages, () => nativeFor(noMessages) !== undefined);

const fractional = {
  totalTokens: 100.5,
  categories: [
    { name: "System prompt", tokens: 10.5 },
    { name: "Messages", tokens: 90 },
  ],
};
compare("fractional-tokens", fractional, () => nativeFor(fractional) !== undefined);

const emptyCategories = { totalTokens: 0, categories: [] };
compare("empty-categories", emptyCategories, () => nativeFor(emptyCategories) !== undefined);

compare("invalid-negative-total", { totalTokens: -1, categories: [] }, () => true);
compare("invalid-categories-not-array", { totalTokens: 10, categories: "x" }, () => true);
compare("invalid-missing-name", { totalTokens: 10, categories: [{ tokens: 5 }] }, () => true);
compare("invalid-nan-tokens", { totalTokens: 10, categories: [{ name: "Messages", tokens: Number.NaN }] }, () => true);

const unicodeName = {
  totalTokens: 100,
  categories: [
    { name: "Système prompt", tokens: 50 },
    { name: "Messages", tokens: 50 },
  ],
};
compare("unicode-name-gated", unicodeName, () => nativeFor(unicodeName) === undefined);

const hugeOverflow = {
  totalTokens: 1e308,
  categories: [
    { name: "System prompt", tokens: 1e308 },
    { name: "System prompt", tokens: 1e308 },
    { name: "Messages", tokens: 10 },
  ],
};
compare("huge-overflow", hugeOverflow, () => nativeFor(hugeOverflow) === undefined);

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
  throw new Error(`${report.failed} claude context case(s) differ. See ${join(outDir, "report.json")}`);
}
