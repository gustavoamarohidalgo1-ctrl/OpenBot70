import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  browsingLineNative,
  callNative,
  operations as memoryReviewOps,
  type RedactedStepPrep,
  redactedMessageNative,
  reviewExcerptBoundsNative,
  reviewedMemoriesSelectNative,
  skillSuggestionMessageNative,
} from "../src/backend/agent/memory-review-native";
import {
  acceptedSuggestion,
  type ReviewSkill,
  type SkillReviewSuggestion,
} from "../src/backend/agent/memory-review-prompt";
import type { UserBrowsingStep } from "../src/backend/user-browsing-log";

function redactedStepNative(step: UserBrowsingStep, prep: RedactedStepPrep): UserBrowsingStep | undefined {
  const raw = callNative.decode("redactedStepNative", { op: "redactedStep", step, ...prep });
  if (!raw) return undefined;
  return {
    at: raw.at,
    kind: raw.kind,
    host: raw.host,
    path: raw.path,
    ...("title" in step ? { title: raw.title } : {}),
    ...("role" in step ? { role: raw.role } : {}),
    ...("name" in step ? { name: raw.name } : {}),
  };
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/memory-review-parity-e2e");
const LOCAL_ID = "local-skill-123e4567-e89b-1234-5678-1234567890ab";

function libraryFile(): "openbot_memory_review.dll" | "libopenbot_memory_review.dylib" | "libopenbot_memory_review.so" {
  if (process.platform === "win32") return "openbot_memory_review.dll";
  if (process.platform === "darwin") return "libopenbot_memory_review.dylib";
  return "libopenbot_memory_review.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_MEMORY_REVIEW_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_MEMORY_REVIEW_DISABLED;
  const native = run();
  process.env.OPENBOT_MEMORY_REVIEW_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_MEMORY_REVIEW_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

interface SuggestionCase {
  readonly name: string;
  readonly suggestion: SkillReviewSuggestion | null | undefined;
  readonly skills: readonly ReviewSkill[];
  readonly canCreate: boolean;
}

const CASES: readonly SuggestionCase[] = [
  { name: "null-suggestion", suggestion: null, skills: [], canCreate: true },
  { name: "undefined-suggestion", suggestion: undefined, skills: [], canCreate: true },
  {
    name: "update-local-found",
    suggestion: { action: "update", skillId: LOCAL_ID, name: "Old Name", message: "Do it this way." },
    skills: [{ skillId: LOCAL_ID, name: "  My Skill  " }],
    canCreate: false,
  },
  {
    name: "update-local-not-found",
    suggestion: { action: "update", skillId: LOCAL_ID, name: "Old Name", message: "Do it this way." },
    skills: [{ skillId: "local-skill-123e4567-e89b-1234-5678-1234567890ac", name: "Other Skill" }],
    canCreate: true,
  },
  {
    name: "update-nonlocal-id",
    suggestion: { action: "update", skillId: "remote-1", name: "Old Name", message: "Do it this way." },
    skills: [{ skillId: "remote-1", name: "Remote Skill" }],
    canCreate: true,
  },
  {
    name: "update-blank-skill-name",
    suggestion: { action: "update", skillId: LOCAL_ID, name: "Old Name", message: "Do it this way." },
    skills: [{ skillId: LOCAL_ID, name: "   " }],
    canCreate: true,
  },
  {
    name: "update-no-skill-id",
    suggestion: { action: "update", name: "Old Name", message: "Do it this way." },
    skills: [{ skillId: LOCAL_ID, name: "My Skill" }],
    canCreate: true,
  },
  {
    name: "create-not-allowed",
    suggestion: { action: "create", name: "New Skill", message: "Lesson here." },
    skills: [],
    canCreate: false,
  },
  {
    name: "create-ok",
    suggestion: { action: "create", name: "New Skill", message: "Lesson here." },
    skills: [{ skillId: LOCAL_ID, name: "Other Skill" }],
    canCreate: true,
  },
  {
    name: "create-clash-trim-case",
    suggestion: { action: "create", name: "Cloud Worker", message: "Lesson here." },
    skills: [{ skillId: LOCAL_ID, name: "  cloud worker " }],
    canCreate: true,
  },
  {
    name: "create-similar-not-clash",
    suggestion: { action: "create", name: "Cloud Worker", message: "Lesson here." },
    skills: [{ skillId: LOCAL_ID, name: "cloud workers" }],
    canCreate: true,
  },
  {
    name: "gate-locale-i-fallback",
    suggestion: { action: "create", name: "DIY Project", message: "Lesson here." },
    skills: [{ skillId: LOCAL_ID, name: "diy project" }],
    canCreate: true,
  },
  {
    name: "gate-nonascii-fallback",
    suggestion: { action: "create", name: "Café Deploy", message: "Lesson here." },
    skills: [{ skillId: LOCAL_ID, name: "café deploy" }],
    canCreate: true,
  },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_MEMORY_REVIEW_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `memory review library not found at ${libraryPath}`);

  for (const entry of CASES) {
    compare(entry.name, () => acceptedSuggestion(entry.suggestion, entry.skills, entry.canCreate));
  }

  const updated = acceptedSuggestion(
    { action: "update", skillId: LOCAL_ID, name: "Old Name", message: "Do it this way." },
    [{ skillId: LOCAL_ID, name: "  My Skill  " }],
    false,
  );
  assert.equal(updated?.name, "My Skill", "update fixture");

  const redact = (text: string) => text.replaceAll("secret", "***");
  const step = redactedStepNative(
    { at: 1, kind: "page", host: "example.com", path: "/secret/path", title: "secret title" },
    { path: "/***/path", title: "*** title", name: null, hasTitle: true, hasName: false },
  );
  results.push({
    name: "redacted-step",
    pass: step?.path === "/***/path" && step.title === "*** title" && !("name" in (step ?? {})) && redact("x") === "x",
  });
  const message = redactedMessageNative(
    {
      id: "m1",
      author: "user",
      text: "my secret text",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      trace: {
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: null,
        steps: [
          {
            id: "s1",
            kind: "tool",
            text: "secret step",
            command: "run secret",
            startedAt: "2026-01-01T00:00:00.000Z",
            endedAt: null,
          },
        ],
      },
    },
    "my *** text",
    [
      {
        hasText: true,
        text: "*** step",
        hasCommand: true,
        command: "run ***",
        hasError: false,
        error: null,
      },
    ],
  );
  results.push({
    name: "redacted-message",
    pass:
      message?.text === "my *** text" &&
      message.trace?.steps[0]?.text === "*** step" &&
      message.trace?.steps[0]?.command === "run ***" &&
      !("error" in (message.trace?.steps[0] ?? {})),
  });
  results.push({
    name: "excerpt-bounds",
    pass:
      JSON.stringify(
        reviewExcerptBoundsNative(
          [
            { id: "a", isReset: false },
            { id: "b", isReset: false },
            { id: "c", isReset: true },
            { id: "d", isReset: false },
            { id: "e", isReset: true },
          ],
          "b",
        ),
      ) === '{"start":3,"end":4}' &&
      JSON.stringify(reviewExcerptBoundsNative([{ id: "a", isReset: false }], null)) === '{"start":0,"end":1}',
  });
  results.push({
    name: "review-turn-and-skill-lines",
    pass:
      memoryReviewOps.isReviewTurnNative("memory-review-3") === true &&
      memoryReviewOps.isReviewTurnNative("other") === false &&
      JSON.stringify(
        memoryReviewOps.skillLinesNative([
          { suggestion: true, text: "Try this skill.", action: null, skillName: null },
          { suggestion: false, text: "ignored", action: "installed", skillName: "Old" },
          { suggestion: false, text: "ignored", action: "updated", skillName: "New" },
          { suggestion: false, text: "ignored", action: null, skillName: null },
        ]),
      ) === JSON.stringify(["Try this skill.", 'Saved a change to the skill "New".']),
  });
  const suggestionMessage = skillSuggestionMessageNative({
    turnId: "memory-review-3",
    createdAt: "2026-01-01T00:00:00.000Z",
    itemType: "skill-suggestion:create",
    text: "Use this.",
    name: "A very long skill name that exceeds",
    nameLimit: 10,
  });
  results.push({
    name: "prompt-words",
    pass:
      JSON.stringify(memoryReviewOps.promptWordsNative("Hello, HELLO world! The user prefers Café naïve 42")) ===
        JSON.stringify(["hello", "world", "the", "user", "prefers", "café", "naïve"]) &&
      JSON.stringify(memoryReviewOps.promptWordsNative("a an the")) === '["the"]',
  });
  results.push({
    name: "reviewed-memories-select",
    pass:
      JSON.stringify(
        reviewedMemoriesSelectNative({
          entries: [
            { index: 0, inclusion: "essential", textLength: 10, updatedAt: "2026-01-01", score: 0 },
            { index: 1, inclusion: "searchable", textLength: 100, updatedAt: "2026-01-02", score: 5 },
            { index: 2, inclusion: "searchable", textLength: 5000, updatedAt: "2026-01-03", score: 9 },
            { index: 3, inclusion: "searchable", textLength: 100, updatedAt: "2026-01-04", score: 5 },
          ],
          budget: 300,
        }),
      ) === "[0,1,3]",
  });
  results.push({
    name: "browsing-line-and-language-rule",
    pass:
      JSON.stringify(
        browsingLineNative({
          at: "2026-01-01T12:30",
          host: "example.com",
          path: "/docs",
          kind: "page",
          loaded: "Docs",
          clicked: "",
        }),
      ) === '{"at":"2026-01-01T12:30","site":"example.com","path":"/docs","loaded":"Docs"}' &&
      JSON.stringify(
        browsingLineNative({
          at: "2026-01-01T12:30",
          host: "example.com",
          path: "/docs",
          kind: "click",
          loaded: "",
          clicked: 'button "Save"',
        }),
      ) === '{"at":"2026-01-01T12:30","site":"example.com","path":"/docs","clicked":"button \\"Save\\""}' &&
      memoryReviewOps.languageRuleNative(false, false)?.startsWith('Start the answer with "language":') === true &&
      memoryReviewOps
        .languageRuleNative(true, true)
        ?.includes("the skills, the earlier skill questions, the work steps, the browsing steps") === true,
  });
  results.push({
    name: "skill-suggestion-message",
    pass:
      suggestionMessage?.id === "memory-review-3:skill-suggestion" &&
      suggestionMessage.itemType === "skill-suggestion:create" &&
      suggestionMessage.skillSuggestion?.name === "A very lon",
  });

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
