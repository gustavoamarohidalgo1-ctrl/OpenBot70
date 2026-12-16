import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  AGENT_WELCOME_ITEM_TYPE,
  CHANNEL_RESUME_ITEM_TYPE,
  HOSTED_SITE_EVENT_ITEM_TYPE_PREFIX,
  MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX,
  ROUTINE_EVENT_ITEM_TYPE_PREFIX,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
  ROUTINE_RUN_EVENT_ITEM_TYPE_PREFIX,
  SETTING_LINK_ITEM_TYPE_PREFIX,
  SKILL_EVENT_ITEM_TYPE_PREFIX,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import {
  type MessageSearchPlan,
  type MessageSearchQuery,
  normalizeSearchQuery,
  searchTermCanUseIndex,
} from "../src/backend/database/conversation-message-search";
import * as nativeOps from "../src/backend/database/conversation-queries-native";
import {
  agentExclusionNative,
  decodeSearchCursorNative,
  encodeSearchCursorNative,
  escapeLikeNative,
  messageSearchQueryNative,
  normalizeSearchQueryNative,
  resolveConversationSearchPlanBinary,
  searchTermCanUseIndexNative,
} from "../src/backend/database/conversation-search-plan-native";
import { COLLAPSE_WHITESPACE_FUNCTION } from "../src/backend/database/text-functions";
import { runCauseEffect } from "../src/backend/effect-boundary";

function agentExclusion(excludedAgentIds: Iterable<string>): { sql: string; parameters: string[] } {
  const native = nativeOps.agentExclusionNative([...excludedAgentIds]);

  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

function escapeLike(value: string): string {
  return nativeOps.escapeLikeNative(value) ?? value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
function longestSearchTerm(normalized: string): string {
  const decided = nativeOps.longestSearchTermNative(normalized);
  if (decided !== undefined) return decided;
  throw new Error("Native operation is unavailable.");
}
const SEARCH_LIVE_CHECK_EVERY_ROWS = 256;
const SEARCH_LIVE_FUNCTION = "openbot_search_live";

function messageSearchQuery(plan: MessageSearchPlan, options: { checkLive?: boolean } = {}): MessageSearchQuery {
  const { normalized, limit, offset } = plan;
  const pattern = `%${escapeLike(normalized)}%`;
  const longestTerm = longestSearchTerm(normalized);
  const longestTermPattern = `%${escapeLike(longestTerm)}%`;
  const native = nativeOps.messageSearchSqlNative({
    normalized,
    pattern,
    longestTermPattern,
    longestTerm,
    agentId: plan.agentId,
    limit,
    offset,
    useIndex: plan.useIndex,
    includeSideThreads: plan.includeSideThreads,
    checkLive: options.checkLive === true,
    excludedAgentIds: plan.excludedAgentIds,
    collapseFunction: COLLAPSE_WHITESPACE_FUNCTION,
    liveFunction: SEARCH_LIVE_FUNCTION,
    checkEveryRows: SEARCH_LIVE_CHECK_EVERY_ROWS,
    routineQuietType: ROUTINE_QUIET_ANSWER_ITEM_TYPE,
    agentWelcomeType: AGENT_WELCOME_ITEM_TYPE,
    channelResumeType: CHANNEL_RESUME_ITEM_TYPE,
    skillPrefix: SKILL_EVENT_ITEM_TYPE_PREFIX,
    routinePrefix: ROUTINE_EVENT_ITEM_TYPE_PREFIX,
    routineRunPrefix: ROUTINE_RUN_EVENT_ITEM_TYPE_PREFIX,
    hostedPrefix: HOSTED_SITE_EVENT_ITEM_TYPE_PREFIX,
    marketplacePrefix: MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX,
    settingLinkPrefix: SETTING_LINK_ITEM_TYPE_PREFIX,
  });
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-search-plan-parity-e2e");

function encodeSearchCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ version: 1, offset }), "utf8").toString("base64url");
}
function decodeSearchCursor(value: string): number {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      version?: unknown;
      offset?: unknown;
    };
    if (parsed.version !== 1 || !Number.isInteger(parsed.offset) || (parsed.offset as number) < 0) {
      throw new Error("The conversation search cursor is invalid.");
    }
    return parsed.offset as number;
  } catch {
    throw new Error("The conversation search cursor is invalid.");
  }
}
async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const binary = resolveConversationSearchPlanBinary();
  assert.ok(binary, "openbot-conversation-search binary not found. Run cargo build for the crate first.");
  const cases: string[] = [];
  const check = async (label: string, actual: Promise<unknown>, expected: unknown) => {
    assert.deepEqual(await actual, expected, `${label} differs`);
    cases.push(label);
  };

  const plans: Array<[string, MessageSearchPlan, { checkLive?: boolean }]> = [
    [
      "plan-base",
      {
        normalized: "hello world",
        agentId: null,
        limit: 20,
        offset: 0,
        includeSideThreads: false,
        excludedAgentIds: [],
        useIndex: false,
      },
      {},
    ],
    [
      "plan-agent-filter",
      {
        normalized: "hello world",
        agentId: "agent-1",
        limit: 20,
        offset: 0,
        includeSideThreads: false,
        excludedAgentIds: [],
        useIndex: false,
      },
      {},
    ],
    [
      "plan-use-index",
      {
        normalized: "hello world",
        agentId: null,
        limit: 20,
        offset: 40,
        includeSideThreads: false,
        excludedAgentIds: [],
        useIndex: true,
      },
      {},
    ],
    [
      "plan-excluded-agents",
      {
        normalized: "hello",
        agentId: null,
        limit: 5,
        offset: 0,
        includeSideThreads: false,
        excludedAgentIds: ["x", "y"],
        useIndex: false,
      },
      {},
    ],
    [
      "plan-check-live",
      {
        normalized: "hello",
        agentId: "agent-1",
        limit: 20,
        offset: 0,
        includeSideThreads: false,
        excludedAgentIds: [],
        useIndex: false,
      },
      { checkLive: true },
    ],
    [
      "plan-side-threads",
      {
        normalized: "hello world",
        agentId: null,
        limit: 20,
        offset: 0,
        includeSideThreads: true,
        excludedAgentIds: [],
        useIndex: true,
      },
      { checkLive: true },
    ],
    [
      "plan-single-term-index",
      {
        normalized: "hello",
        agentId: null,
        limit: 20,
        offset: 0,
        includeSideThreads: false,
        excludedAgentIds: [],
        useIndex: true,
      },
      {},
    ],
    [
      "plan-empty-normalized",
      {
        normalized: "",
        agentId: null,
        limit: 20,
        offset: 0,
        includeSideThreads: false,
        excludedAgentIds: [],
        useIndex: true,
      },
      {},
    ],
  ];
  for (const [label, plan, options] of plans) {
    await check(label, runCauseEffect(messageSearchQueryNative(plan, options)), messageSearchQuery(plan, options));
  }

  await check(
    "normalize-basic",
    runCauseEffect(normalizeSearchQueryNative("  Hello   WORLD\tFoo  ")),
    normalizeSearchQuery("  Hello   WORLD\tFoo  "),
  );
  await check(
    "normalize-unicode",
    runCauseEffect(normalizeSearchQueryNative("ÄÖÜ ß Test")),
    normalizeSearchQuery("ÄÖÜ ß Test"),
  );
  await check("normalize-empty", runCauseEffect(normalizeSearchQueryNative("   ")), normalizeSearchQuery("   "));
  await check(
    "can-use-index-short",
    runCauseEffect(searchTermCanUseIndexNative("ab cd")),
    searchTermCanUseIndex("ab cd"),
  );
  await check(
    "can-use-index-long",
    runCauseEffect(searchTermCanUseIndexNative("abcd ef")),
    searchTermCanUseIndex("abcd ef"),
  );
  await check(
    "can-use-index-emoji",
    runCauseEffect(searchTermCanUseIndexNative("😀😀 ab")),
    searchTermCanUseIndex("😀😀 ab"),
  );
  await check("escape-like", runCauseEffect(escapeLikeNative("50%_off\\back")), escapeLike("50%_off\\back"));
  await check("agent-exclusion-empty", runCauseEffect(agentExclusionNative([])), agentExclusion([]));
  await check("agent-exclusion-ids", runCauseEffect(agentExclusionNative(["a", "b"])), agentExclusion(["a", "b"]));

  for (const offset of [0, 7, 12345]) {
    await check(
      `cursor-encode-${offset}`,
      runCauseEffect(encodeSearchCursorNative(offset)),
      encodeSearchCursor(offset),
    );
  }
  await check(
    "cursor-decode-valid",
    Effect.runPromise(decodeSearchCursorNative(encodeSearchCursor(42))),
    decodeSearchCursor(encodeSearchCursor(42)),
  );
  const invalidCursors: Array<[string, string]> = [
    ["cursor-decode-garbage", "!!!"],
    ["cursor-decode-version", Buffer.from(JSON.stringify({ version: 2, offset: 1 }), "utf8").toString("base64url")],
    ["cursor-decode-negative", Buffer.from(JSON.stringify({ version: 1, offset: -1 }), "utf8").toString("base64url")],
    ["cursor-decode-float", Buffer.from(JSON.stringify({ version: 1, offset: 1.5 }), "utf8").toString("base64url")],
    ["cursor-decode-not-json", Buffer.from("not json", "utf8").toString("base64url")],
  ];
  for (const [label, value] of invalidCursors) {
    let expectedMessage = "";
    try {
      decodeSearchCursor(value);
    } catch (cause) {
      expectedMessage = cause instanceof Error ? cause.message : String(cause);
    }
    const actualMessage = await Effect.runPromise(
      decodeSearchCursorNative(value).pipe(
        Effect.catch((cause) => Effect.succeed(cause instanceof Error ? cause.message : String(cause))),
      ),
    );
    assert.equal(actualMessage, expectedMessage, `${label} error differs`);
    cases.push(label);
  }

  const report = { ok: true, binary, cases, scenariosEqual: true };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, scenariosEqual: true, cases })}\n`);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
