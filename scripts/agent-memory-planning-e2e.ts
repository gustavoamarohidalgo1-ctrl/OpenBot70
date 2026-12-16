import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_MEMORY_CONTEXT_BUDGET_BYTES, essentialMemoryBytes } from "@openbot/contracts/agent-memory-context";
import type { AgentMemory, AgentMemorySelection } from "@openbot/contracts/ipc";
import { planMemoryContext, planMemoryRemember, planMemorySelection } from "../src/backend/agent/agent-memory-planning";

type Memory = Pick<AgentMemory, "id" | "text" | "origin" | "site">;

function memory(id: string, text: string): Memory {
  return { id, text, origin: "manual" };
}

function selection(memoryId: string, userControlled = false): AgentMemorySelection {
  return { memoryId, inclusion: "searchable", userControlled, revision: 4 };
}

function change(item: Memory, inclusion: AgentMemorySelection["inclusion"] = "essential") {
  return { memoryId: item.id, expectedRevision: 4, inclusion, memory: item };
}

function context(all: Memory[], essential: Memory[]) {
  return {
    all: new Map(all.map((item) => [item.id, item])),
    essential: new Map(essential.map((item) => [item.id, item])),
  };
}

const passed: string[] = [];
function check(name: string, actual: unknown, expected: unknown) {
  assert.deepStrictEqual(actual, expected, name);
  passed.push(name);
}

const a = memory("a", "one");
const b = memory("b", "two");
const c = memory("c", "three");
const first = selection(a.id);
const locked = selection(b.id, true);
const selections = [first, locked];
const base = context([a, b, c], [a, b]);
const selectA = change(a);
const selectB = change(b);
check("A missing selection conflicts", planMemorySelection(base, selections, [change(c)]), "conflict");
check("A missing memory conflicts", planMemorySelection(base, selections, [{ ...selectA, memory: null }]), "conflict");
check("Repeated IDs conflict", planMemorySelection(base, selections, [selectA, selectA]), "conflict");
check(
  "A stale revision takes priority over user control",
  planMemorySelection(base, selections, [{ ...selectB, expectedRevision: 3 }]),
  "conflict",
);
check("The first error wins", planMemorySelection(base, selections, [selectB, change(c)]), "userControlled");

const entries = Array.from({ length: 17 }, (_, index) => memory(`row-${index}`, `é🙂"\n${index}`));
const remaining = AGENT_MEMORY_CONTEXT_BUDGET_BYTES - essentialMemoryBytes(entries);
for (const [index, item] of entries.entries()) {
  item.text += "x".repeat(Math.floor(remaining / entries.length) + Number(index < remaining % entries.length));
}
const last = entries.at(-1);
const oldest = entries[0];
assert.ok(last);
assert.ok(oldest);
const full = context(entries, entries.slice(0, -1));
const rows = entries.map((item) => selection(item.id));
const over = { ...last, text: `${last.text}!` };
const pending = context([...entries.slice(0, -1), over], entries.slice(0, -1));
check("The exact UTF-8 limit is permitted", planMemorySelection(full, rows, [change(last)]), "save");
check("The staged text determines the size", planMemorySelection(pending, rows, [change(last)]), "budget");
check(
  "A later removal can free space in the same request",
  planMemorySelection(pending, rows, [change(last), change(oldest, "searchable")]),
  "save",
);
check(
  "A missing staged row uses stored text",
  planMemorySelection(context([], entries.slice(0, -1)), rows, [change(over)]),
  "budget",
);

const savedSite = { ...oldest, site: "saved.example" };
const saved = [savedSite, ...entries.slice(1)];
const withSites = context(saved, saved.slice(0, -1));
const storedContext = planMemoryContext(withSites, []);
assert.ok(storedContext);
check(
  "The site of an existing essential memory counts toward the budget",
  planMemorySelection(storedContext, rows, [change(last)]),
  "budget",
);
const stagedUpdate = {
  type: "remember",
  callId: "update",
  agentId: "agent",
  epoch: 0,
  sourceTurnId: "turn",
  memoryId: oldest.id,
  text: oldest.text,
  inclusion: "essential",
} as const;
const retained = planMemoryContext(withSites, [stagedUpdate]);
assert.ok(retained);
check("A staged edit keeps the saved site", retained.essential.get(oldest.id)?.site, savedSite.site);
const stagedSite = planMemoryContext(full, [{ ...stagedUpdate, site: "staged.example" }]);
assert.ok(stagedSite);
check("A newly staged site counts toward the budget", planMemorySelection(stagedSite, rows, [change(last)]), "budget");
const duplicate = planMemoryContext(withSites, [{ ...stagedUpdate, memoryId: last.id }]);
assert.ok(duplicate);
check(
  "A duplicate keeps the target site and removes the source",
  [duplicate.essential.get(oldest.id)?.site, duplicate.all.has(last.id)],
  [savedSite.site, false],
);

const edit = {
  current: { id: a.id, site: "original.example" },
  memoryId: a.id,
  text: b.text,
  site: undefined,
  inclusion: null,
};
check("A user selection on a duplicate takes priority", planMemoryRemember(base, selections, edit), {
  duplicateId: b.id,
  sourceSelection: first,
  duplicateSelection: locked,
  selectedInEssentials: true,
  preview: null,
});
check(
  "The candidate replaces both original and duplicate in order",
  planMemoryRemember(context([a, b, c], [a, c, b]), selections, { ...edit, inclusion: "essential" }).preview,
  [c, { ...b, site: "original.example" }],
);
check(
  "A self edit uses automatic origin and an explicit site",
  planMemoryRemember(base, selections, { ...edit, text: a.text, site: "new.example" }).preview,
  [b, { id: a.id, text: a.text, origin: "automatic", site: "new.example" }],
);
const create = { current: null, memoryId: undefined, text: "new fact", site: undefined, inclusion: "essential" };
const placeholder: Memory = { id: "00000000-0000-0000-0000-000000000000", text: create.text, origin: "automatic" };
check("A new memory reserves a full ID", planMemoryRemember(base, selections, create).preview, [a, b, placeholder]);
const staged = context([a], [a]);
staged.all.set("pending:call", placeholder);
staged.essential.set("pending:call", placeholder);
check("A pending ID and its key are distinct", planMemoryRemember(staged, selections, { ...create, inclusion: null }), {
  duplicateId: placeholder.id,
  sourceSelection: null,
  duplicateSelection: null,
  selectedInEssentials: true,
  preview: [a, placeholder],
});
check(
  "The first matching key wins and all copies leave the preview",
  planMemoryRemember(context([c, b, memory("copy", b.text)], [c, b, memory("copy", b.text)]), [], {
    ...create,
    text: b.text,
  }).preview,
  [c, b],
);

const output = resolve(import.meta.dirname, "..", ".openbot-build", "agent-memory-planning-e2e");
mkdirSync(output, { recursive: true });
writeFileSync(resolve(output, "report.json"), `${JSON.stringify({ count: passed.length, passed }, null, 2)}\n`);
