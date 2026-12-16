import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sidebarFolderAncestors, sidebarFolderHeight, sidebarFolderTreeOrder } from "@openbot/contracts/ipc";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { isAscii } from "../src/backend/native-guards";
import { nativeLibrary } from "../src/backend/native-request";
import type { SidebarParentEntry } from "../src/backend/sidebar-folder-tree-native";
import { sidebarFolderTreeOrderNative } from "../src/backend/sidebar-folder-tree-native";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";

const callNative = nativeLibrary("sidebar-folder-tree");
function allAscii(entries: readonly SidebarParentEntry[]): boolean {
  return entries.every((entry) => isAscii(entry.child) && isAscii(entry.parent));
}
function parentEntries(parents: ReadonlyMap<string, string>): SidebarParentEntry[] {
  return [...parents].map(([child, parent]) => ({ child, parent }));
}
function sidebarFolderPathNative(
  names: readonly { readonly id: string; readonly name: string }[],
  parents: ReadonlyMap<string, string>,
  sectionId: string,
): string[] | undefined {
  if (typeof sectionId !== "string" || !isAscii(sectionId)) return undefined;
  if (
    !Array.isArray(names) ||
    !names.every((entry) => typeof entry.id === "string" && typeof entry.name === "string")
  ) {
    return undefined;
  }
  if (!names.every((entry) => isAscii(entry.id) && isAscii(entry.name))) return undefined;
  const entries = parentEntries(parents);
  if (!allAscii(entries)) return undefined;
  return callNative.select("strings", { op: "folderPath", parents: entries, names, sectionId }, "path");
}
function sidebarFolderHeightNative(parents: ReadonlyMap<string, string>, sectionId: string): number | undefined {
  if (typeof sectionId !== "string" || !isAscii(sectionId)) return undefined;
  const entries = parentEntries(parents);
  if (!allAscii(entries)) return undefined;
  return callNative.decode("sidebarFolderHeightNative", { op: "height", parents: entries, sectionId });
}
function sidebarFolderAncestorsNative(parents: ReadonlyMap<string, string>, sectionId: string): string[] | undefined {
  if (typeof sectionId !== "string" || !isAscii(sectionId)) return undefined;
  const entries = parentEntries(parents);
  if (!allAscii(entries)) return undefined;
  return callNative.select("strings", { op: "ancestors", parents: entries, sectionId }, "chain");
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "sidebar-folder-tree-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

function parentsOf(entries: readonly (readonly [string, string])[]): Map<string, string> {
  return new Map(entries);
}

const chainParents = parentsOf([
  ["child", "parent"],
  ["parent", "root"],
]);

record(
  "ancestors:chain",
  JSON.stringify(sidebarFolderAncestorsNative(chainParents, "child")) === '["root","parent"]',
  true,
);
record("ancestors:flat", JSON.stringify(sidebarFolderAncestorsNative(parentsOf([]), "root")) === "[]", true);
record(
  "ancestors:cycle-stops",
  JSON.stringify(
    sidebarFolderAncestorsNative(
      parentsOf([
        ["a", "b"],
        ["b", "a"],
      ]),
      "a",
    ),
  ) === '["a","b"]',
  true,
);
record("height:chain", sidebarFolderHeightNative(chainParents, "root") === 2, true);
record("height:leaf", sidebarFolderHeightNative(chainParents, "child") === 0, true);
record(
  "height:branching",
  sidebarFolderHeightNative(
    parentsOf([
      ["c1", "root"],
      ["c2", "root"],
      ["g1", "c1"],
    ]),
    "root",
  ) === 2,
  true,
);
record(
  "height:cycle-safe",
  sidebarFolderHeightNative(
    parentsOf([
      ["a", "b"],
      ["b", "a"],
    ]),
    "a",
  ) === 1,
  true,
);

record(
  "order:flat",
  JSON.stringify(sidebarFolderTreeOrderNative(["a", "b", "c"], parentsOf([]))) === '["a","b","c"]',
  true,
);
record(
  "order:nested-siblings",
  JSON.stringify(
    sidebarFolderTreeOrderNative(
      ["root", "child1", "other", "child2", "grand"],
      parentsOf([
        ["child1", "root"],
        ["child2", "root"],
        ["grand", "child1"],
      ]),
    ),
  ) === '["root","child1","grand","child2","other"]',
  true,
);
record(
  "order:missing-parent-as-root",
  JSON.stringify(sidebarFolderTreeOrderNative(["child", "root"], parentsOf([["child", "gone"]]))) ===
    '["child","root"]',
  true,
);
record(
  "order:cycle-leftovers",
  JSON.stringify(
    sidebarFolderTreeOrderNative(
      ["a", "b", "c"],
      parentsOf([
        ["a", "b"],
        ["b", "a"],
      ]),
    ),
  ) === '["c","a","b"]',
  true,
);
record(
  "order:duplicate-ids-once",
  JSON.stringify(sidebarFolderTreeOrderNative(["a", "a", "b"], parentsOf([]))) === '["a","b"]',
  true,
);

record(
  "path:nested-names",
  JSON.stringify(
    sidebarFolderPathNative(
      [
        { id: "root", name: "Root" },
        { id: "parent", name: "Parent" },
        { id: "child", name: "Child" },
      ],
      chainParents,
      "child",
    ),
  ) === '["Root","Parent","Child"]',
  true,
);
record(
  "path:unknown-ancestor-skipped",
  JSON.stringify(sidebarFolderPathNative([{ id: "child", name: "Child" }], chainParents, "child")) === '["Child"]',
  true,
);
record("path:unknown-self", JSON.stringify(sidebarFolderPathNative([], chainParents, "ghost")) === "[]", true);

record(
  "ancestors-nonascii-fallback",
  sidebarFolderAncestorsNative(parentsOf([["café", "root"]]), "café") === undefined,
  false,
);
record("order-nonascii-fallback", sidebarFolderTreeOrderNative(["café"], parentsOf([])) === undefined, false);

{
  const oracleAncestors = sidebarFolderAncestors(chainParents, "child");
  const oracleOrder = sidebarFolderTreeOrder(["root", "parent", "child"], chainParents);
  const oracleHeight = sidebarFolderHeight(chainParents, "root");
  record(
    "oracle:matches-contracts",
    JSON.stringify(sidebarFolderAncestorsNative(chainParents, "child")) === JSON.stringify(oracleAncestors) &&
      JSON.stringify(sidebarFolderTreeOrderNative(["root", "parent", "child"], chainParents)) ===
        JSON.stringify(oracleOrder) &&
      sidebarFolderHeightNative(chainParents, "root") === oracleHeight,
    true,
  );
}

process.env.OPENBOT_SIDEBAR_FOLDER_TREE_DISABLED = "1";
record("disabled-env:ancestors-fallback", sidebarFolderAncestorsNative(chainParents, "child") === undefined, false);
record("disabled-env:order-fallback", sidebarFolderTreeOrderNative(["a"], parentsOf([])) === undefined, false);
delete process.env.OPENBOT_SIDEBAR_FOLDER_TREE_DISABLED;

{
  const directory = await mkdtemp(join(tmpdir(), "openbot-sidebar-tree-"));
  const store = new SidebarLayoutStore(join(directory, "sidebar-layout.json"));
  await runCauseEffect(store.initialize());
  const agents = new Set(["agent-a"]);
  const top = await runCauseEffect(store.mutate({ type: "create", agentId: "agent-a", name: "Top" }, agents));
  const topId = top.order.find((id) => id !== "people" && id !== "unassigned");
  record("wired:create-top", topId !== undefined, true);
  if (topId) {
    const nested = await runCauseEffect(store.mutate({ type: "create", name: "Nested", parentId: topId }, agents));
    const nestedId = nested.order.find((id) => id !== "people" && id !== "unassigned" && id !== topId);
    record("wired:create-nested", nestedId !== undefined, true);
    const moved = await runCauseEffect(
      store.mutate({ type: "nest", sectionId: nestedId ?? "", parentId: null, beforeSectionId: null }, agents),
    );
    record(
      "wired:nest-to-root",
      moved.sections.find((section) => section.id === nestedId)?.parentId === undefined,
      true,
    );
  }
}

process.env.OPENBOT_SIDEBAR_FOLDER_TREE_DISABLED = "1";

{
  const directory = await mkdtemp(join(tmpdir(), "openbot-sidebar-tree-disabled-"));
  const store = new SidebarLayoutStore(join(directory, "sidebar-layout.json"));
  await runCauseEffect(store.initialize());
  const agents = new Set(["agent-a"]);
  const top = await runCauseEffect(store.mutate({ type: "create", agentId: "agent-a", name: "Top" }, agents));
  const topId = top.order.find((id) => id !== "people" && id !== "unassigned");
  record("wired:disabled-env-fallback", topId !== undefined, false);
}
delete process.env.OPENBOT_SIDEBAR_FOLDER_TREE_DISABLED;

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
  throw new Error(`${report.failed} sidebar folder tree case(s) differ. See ${join(outDir, "report.json")}`);
}
