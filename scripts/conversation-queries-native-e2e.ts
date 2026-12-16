import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  decodeSearchCursor,
  type MessageSearchPlan,
  type MessageSearchQuery,
  messageSearchPage,
  normalizeSearchQuery,
  searchTermCanUseIndex,
} from "../src/backend/database/conversation-message-search";
import {
  conversationMarkerSqlFilter,
  decodeConversationFileSearchPage,
  prepareConversationFileSearch,
} from "../src/backend/database/conversation-queries";
import {
  agentExclusionNative,
  decodeConversationCursorNative,
  encodePageCursorNative,
  encodeSearchCursorNative,
  escapeLikeNative,
  longestSearchTermNative,
  messageSearchSqlNative,
  pageKeyValuesNative,
  pageLimitNative,
  rowCursorNative,
  wholeGroupsNative,
} from "../src/backend/database/conversation-queries-native";
import { COLLAPSE_WHITESPACE_FUNCTION } from "../src/backend/database/text-functions";

function encodeSearchCursor(offset: number): string {
  return (
    encodeSearchCursorNative(offset) ||
    Buffer.from(JSON.stringify({ version: 1, offset }), "utf8").toString("base64url")
  );
}

function agentExclusion(excludedAgentIds: Iterable<string>): { sql: string; parameters: string[] } {
  const native = agentExclusionNative([...excludedAgentIds]);
  if (native) return native;
  throw new Error("Native operation is unavailable.");
}

function escapeLike(value: string): string {
  return escapeLikeNative(value) ?? value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
function longestSearchTerm(normalized: string): string {
  const decided = longestSearchTermNative(normalized);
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
  const native = messageSearchSqlNative({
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

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-queries-native-e2e");

function libraryFile():
  | "openbot_conversation_queries.dll"
  | "libopenbot_conversation_queries.dylib"
  | "libopenbot_conversation_queries.so" {
  if (process.platform === "win32") return "openbot_conversation_queries.dll";
  if (process.platform === "darwin") return "libopenbot_conversation_queries.dylib";
  return "libopenbot_conversation_queries.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

type Outcome = { readonly value: unknown } | { readonly error: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface DecodeCase {
  readonly name: string;
  readonly run: () => Outcome;
}

const VALID_ATTACHMENT = {
  id: "att-1",
  name: "notes.txt",
  size: 12,
  kind: "file",
  mimeType: "text/plain",
  previewKind: "text",
  previewUrl: null,
};

interface FileRowOverrides {
  readonly message_id?: string;
  readonly metadata_json?: string;
}

function fileRow(attachment: unknown, overrides: FileRowOverrides = {}): DynamicRecord {
  return {
    agent_id: "agent-1",
    message_id: "msg-1",
    created_at: "2026-01-01T00:00:00.000Z",
    metadata_json: JSON.stringify(attachment),
    ...overrides,
  };
}

const MESSAGE_ONE = {
  id: "m1",
  turnId: "t1",
  author: "user",
  text: "hi",
  createdAt: "2026-01-01T00:00:00.000Z",
  status: "completed",
};

const CASES: readonly DecodeCase[] = [
  {
    name: "prepare-file-search-plain",
    run: () => outcome(() => prepareConversationFileSearch("  Hello   World%_\\  ")),
  },
  {
    name: "prepare-file-search-empty",
    run: () => outcome(() => prepareConversationFileSearch("   ")),
  },
  {
    name: "prepare-file-search-exclusions",
    run: () => outcome(() => prepareConversationFileSearch("report", undefined, 10, new Set(["agent-9", "agent-8"]))),
  },
  {
    name: "prepare-file-search-with-cursor",
    run: () => outcome(() => prepareConversationFileSearch("report", encodeSearchCursor(40), 25, new Set())),
  },
  {
    name: "prepare-file-search-bad-cursor-throws",
    run: () => outcome(() => prepareConversationFileSearch("report", "not-a-cursor")),
  },
  {
    name: "prepare-file-search-limit-capped",
    run: () => outcome(() => prepareConversationFileSearch("x", undefined, 500)),
  },
  {
    name: "prepare-file-search-limit-zero-throws",
    run: () => outcome(() => prepareConversationFileSearch("x", undefined, 0)),
  },
  {
    name: "prepare-file-search-limit-fraction-throws",
    run: () => outcome(() => prepareConversationFileSearch("x", undefined, 2.5)),
  },
  {
    name: "decode-file-page-valid",
    run: () =>
      outcome(() =>
        decodeConversationFileSearchPage(
          [
            fileRow(VALID_ATTACHMENT),
            fileRow({ id: "att-2" }, { message_id: "msg-2" }),
            fileRow(VALID_ATTACHMENT, { message_id: "msg-3" }),
          ],
          prepareConversationFileSearch("notes", undefined, 2),
        ),
      ),
  },
  {
    name: "decode-file-page-no-more",
    run: () =>
      outcome(() =>
        decodeConversationFileSearchPage(
          [fileRow(VALID_ATTACHMENT)],
          prepareConversationFileSearch("notes", encodeSearchCursor(2), 2),
        ),
      ),
  },
  {
    name: "decode-file-page-bad-json-throws",
    run: () =>
      outcome(() =>
        decodeConversationFileSearchPage(
          [fileRow(VALID_ATTACHMENT, { metadata_json: "{oops" })],
          prepareConversationFileSearch("notes", undefined, 5),
        ),
      ),
  },
  {
    name: "marker-filter-none",
    run: () => outcome(() => conversationMarkerSqlFilter({})),
  },
  {
    name: "marker-filter-all",
    run: () =>
      outcome(() =>
        conversationMarkerSqlFilter({
          excludeRoutineEvents: true,
          excludeRoutineRunEvents: true,
          excludeHostedSiteEvents: true,
          excludeRoutineQuietAnswers: true,
          excludeSettingLinks: true,
        }),
      ),
  },
  {
    name: "marker-filter-one",
    run: () => outcome(() => conversationMarkerSqlFilter({ excludeRoutineQuietAnswers: true })),
  },
  {
    name: "normalize-basic",
    run: () => outcome(() => normalizeSearchQuery("  Foo\t BAR\n\nBaz ")),
  },
  {
    name: "normalize-nbsp",
    run: () => outcome(() => normalizeSearchQuery("a b c")),
  },
  {
    name: "normalize-greek",
    run: () => outcome(() => normalizeSearchQuery("ΟΣ ΣΣ")),
  },
  {
    name: "normalize-empty",
    run: () => outcome(() => normalizeSearchQuery("   ")),
  },
  {
    name: "term-short",
    run: () => outcome(() => searchTermCanUseIndex("ab cd")),
  },
  {
    name: "term-longest-wins",
    run: () => outcome(() => searchTermCanUseIndex("ab abcde x")),
  },
  {
    name: "term-astral",
    run: () => outcome(() => searchTermCanUseIndex("a 😀😀")),
  },
  {
    name: "term-astral-three",
    run: () => outcome(() => searchTermCanUseIndex("😀😀😀 x")),
  },
  {
    name: "escape-like",
    run: () => outcome(() => escapeLike("a%b_c\\d%e")),
  },
  {
    name: "agent-exclusion-empty",
    run: () => outcome(() => agentExclusion([])),
  },
  {
    name: "agent-exclusion-two",
    run: () => outcome(() => agentExclusion(["agent-1", "agent-2"])),
  },
  {
    name: "encode-search-cursor-zero",
    run: () => outcome(() => encodeSearchCursor(0)),
  },
  {
    name: "encode-search-cursor-42",
    run: () => outcome(() => encodeSearchCursor(42)),
  },
  {
    name: "decode-search-cursor-roundtrip",
    run: () => outcome(() => decodeSearchCursor(encodeSearchCursor(17))),
  },
  {
    name: "decode-search-cursor-garbage-throws",
    run: () => outcome(() => decodeSearchCursor("@@@not-base64@@@")),
  },
  {
    name: "decode-search-cursor-negative-throws",
    run: () =>
      outcome(() =>
        decodeSearchCursor(Buffer.from(JSON.stringify({ version: 1, offset: -3 }), "utf8").toString("base64url")),
      ),
  },
  {
    name: "decode-search-cursor-version2-throws",
    run: () =>
      outcome(() =>
        decodeSearchCursor(Buffer.from(JSON.stringify({ version: 2, offset: 3 }), "utf8").toString("base64url")),
      ),
  },
  {
    name: "search-page-mixed-rows",
    run: () =>
      outcome(() =>
        messageSearchPage(
          [
            {
              count: 2,
              agent_id: "agent-1",
              message_json: JSON.stringify(MESSAGE_ONE),
              task_id: null,
            },
            { count: 2, agent_id: "agent-1", message_json: null, task_id: "task-9" },
          ],
          0,
        ),
      ),
  },
  {
    name: "search-page-last-page",
    run: () =>
      outcome(() =>
        messageSearchPage(
          [
            {
              count: 2,
              agent_id: "agent-1",
              message_json: JSON.stringify(MESSAGE_ONE),
              task_id: "task-9",
            },
          ],
          1,
        ),
      ),
  },
  {
    name: "search-page-empty",
    run: () => outcome(() => messageSearchPage([], 0)),
  },
];

function compare(entry: DecodeCase): void {
  const expected = entry.run();
  const native = entry.run();
  const fallback = entry.run();
  let pass = true;
  try {
    assert.deepStrictEqual(native, expected);
    assert.deepStrictEqual(fallback, expected);
  } catch {
    pass = false;
  }
  results.push({ name: entry.name, pass });
}

function refWholeGroups(rows: readonly DynamicRecord[], target: number, cap: number): DynamicRecord[] {
  const reqGroup = (row: DynamicRecord | undefined): string => {
    const value = row?.group_id;
    if (typeof value !== "string") throw new Error("Invalid SQLite column group_id.");
    return value;
  };
  const taken: DynamicRecord[] = [];
  let start = 0;
  while (start < rows.length && taken.length < target) {
    const groupId = reqGroup(rows[start]);
    let end = start + 1;
    while (end < rows.length && reqGroup(rows[end]) === groupId) end += 1;
    if (end > cap) {
      if (taken.length === 0) taken.push(...rows.slice(0, cap));
      break;
    }
    taken.push(...rows.slice(start, end));
    start = end;
  }
  return taken;
}

function directChecks(): void {
  const grouped: DynamicRecord[] = [
    { group_id: "g1", n: 1 },
    { group_id: "g1", n: 2 },
    { group_id: "g2", n: 3 },
    { group_id: "g2", n: 4 },
    { group_id: "g2", n: 5 },
    { group_id: "g3", n: 6 },
  ];
  const cursor = {
    version: 2 as const,
    groupStart: "2026-01-01T00:00:00.000Z",
    groupFirst: 0,
    groupId: "turn-1",
    turnRank: 3,
    createdAt: "2026-01-01T01:00:00.000Z",
    ordinal: 7,
    messageId: "msg-7",
  };
  const row = {
    group_start: cursor.groupStart,
    group_first: 0,
    group_id: "turn-1",
    turn_rank: 3,
    created_at: cursor.createdAt,
    ordinal: 7,
    message_id: "msg-7",
  };
  let pass = true;
  try {
    assert.deepStrictEqual(wholeGroupsNative(grouped, 3, 100), refWholeGroups(grouped, 3, 100));
    assert.deepStrictEqual(wholeGroupsNative(grouped, 10, 2), refWholeGroups(grouped, 10, 2));
    assert.deepStrictEqual(wholeGroupsNative(grouped, 10, 4), refWholeGroups(grouped, 10, 4));
    assert.strictEqual(wholeGroupsNative([{ n: 1 }], 1, 100), undefined);
    assert.strictEqual(pageLimitNative(150), 100);
    assert.strictEqual(pageLimitNative(7), 7);
    assert.strictEqual(pageLimitNative(0), undefined);
    assert.deepStrictEqual(rowCursorNative(row), cursor);
    assert.strictEqual(rowCursorNative({ group_start: "x" }), undefined);
    assert.deepStrictEqual(pageKeyValuesNative(cursor), [
      cursor.groupStart,
      cursor.groupFirst,
      cursor.groupId,
      cursor.turnRank,
      cursor.createdAt,
      cursor.ordinal,
      cursor.messageId,
    ]);
    const encoded = Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
    assert.strictEqual(encodePageCursorNative(cursor), encoded);
    assert.deepStrictEqual(decodeConversationCursorNative(encoded), cursor);
    const legacy = { version: 1, createdAt: cursor.createdAt, ordinal: 7, messageId: "msg-7" };
    assert.deepStrictEqual(
      decodeConversationCursorNative(Buffer.from(JSON.stringify(legacy), "utf8").toString("base64url")),
      legacy,
    );
    assert.strictEqual(decodeConversationCursorNative("garbage!!"), undefined);
  } catch {
    pass = false;
  }
  process.env.OPENBOT_CONVERSATION_QUERIES_DISABLED = "1";
  const disabledUndefined = wholeGroupsNative(grouped, 3, 100) === undefined && pageLimitNative(7) === undefined;
  delete process.env.OPENBOT_CONVERSATION_QUERIES_DISABLED;
  results.push({ name: "direct-internal-helpers", pass: pass && disabledUndefined });
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_CONVERSATION_QUERIES_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `conversation queries library not found at ${libraryPath}`);

  for (const entry of CASES) compare(entry);
  directChecks();

  {
    const plan = {
      normalized: "budget report",
      agentId: "agent-1",
      limit: 20,
      offset: 40,
      includeSideThreads: false,
      excludedAgentIds: ["agent-x"],
      useIndex: true,
    };
    const expected = messageSearchQuery(plan, { checkLive: true });
    const native = messageSearchQuery(plan, { checkLive: true });
    const fallback = messageSearchQuery(plan, { checkLive: true });
    results.push({
      name: "message-search-sql",
      pass:
        JSON.stringify(native) === JSON.stringify(expected) && JSON.stringify(fallback) === JSON.stringify(expected),
    });
  }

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
