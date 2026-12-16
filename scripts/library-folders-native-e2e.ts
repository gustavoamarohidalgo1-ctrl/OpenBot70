import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIBRARY_FOLDER_LIMITS, type LibraryFolder } from "@openbot/contracts/ipc";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { LibraryFoldersStore } from "../src/backend/library-folders-store";
import {
  callNative,
  folderPathNamesNative,
  type LibraryPlacementEntry,
  libraryGoneAgentsNative,
  libraryGoneFolderIdsNative,
  libraryKeptFilterNative,
  listFoldersNative,
  pathTextNative,
  refusalReasonNative,
} from "../src/backend/library-folders-store-native";

function libraryKeptPlacementsNative(entries: readonly LibraryPlacementEntry[], goneFolderIds: readonly string[]) {
  return callNative.select("strings", { op: "keptPlacements", entries, goneFolderIds }, "fileIds");
}

function ownFolderNative(own: readonly LibraryFolder[], path: string): LibraryFolder | undefined {
  const segments = folderPathNamesNative(path);
  if (!segments) return undefined;
  const result = callNative.api.ownFolder(
    segments.map((name) => name.toLocaleLowerCase()),
    own.map((folder) => ({
      id: folder.id,
      parentId: folder.parentId ?? null,
      nameLowered: folder.name.toLocaleLowerCase(),
    })),
  );
  return result === undefined ? undefined : own[result];
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "library-folders-native-e2e");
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

record(
  "gone-folders:present",
  JSON.stringify(
    libraryGoneFolderIdsNative(
      [
        { id: "f1", agentId: "agent-a" },
        { id: "f2", agentId: "agent-b" },
        { id: "f3", agentId: "agent-a" },
      ],
      "agent-a",
    ),
  ) === '["f1","f3"]',
  true,
);
record(
  "gone-folders:absent",
  JSON.stringify(libraryGoneFolderIdsNative([{ id: "f1", agentId: "agent-a" }], "zz")) === "[]",
  true,
);
record(
  "kept-placements:surviving",
  JSON.stringify(
    libraryKeptPlacementsNative(
      [
        { fileId: "file-1", folderId: "f1" },
        { fileId: "file-2", folderId: "f2" },
        { fileId: "file-3", folderId: "f-missing" },
      ],
      ["f1"],
    ),
  ) === '["file-2","file-3"]',
  true,
);
record("kept-placements:empty", JSON.stringify(libraryKeptPlacementsNative([], ["f1"])) === "[]", true);

{
  const calls: string[] = [];
  const native = libraryKeptFilterNative(["file-1", "file-2", "file-3"], (fileId) => {
    calls.push(fileId);
    return fileId !== "file-2";
  });
  record(
    "kept-filter:mixed",
    native !== undefined &&
      JSON.stringify(native) === "[0,2]" &&
      JSON.stringify(calls) === JSON.stringify(["file-1", "file-2", "file-3"]),
    native !== undefined,
  );
}

{
  const calls: string[] = [];
  const native = libraryGoneAgentsNative(["agent-a", "agent-b", "agent-a", "agent-c"], (agentId) => {
    calls.push(agentId);
    return agentId === "agent-a";
  });
  record(
    "gone-agents:first-seen",
    native !== undefined &&
      JSON.stringify(native) === JSON.stringify(["agent-b", "agent-c"]) &&
      JSON.stringify(calls) === JSON.stringify(["agent-a", "agent-b", "agent-c"]),
    native !== undefined,
  );
}

record("kept-filter:nonascii-fallback", libraryKeptFilterNative(["café"], () => true) === undefined, false);
record("gone-agents:nonascii-fallback", libraryGoneAgentsNative(["café"], () => true) === undefined, false);

process.env.OPENBOT_LIBRARY_FOLDERS_DISABLED = "1";
record("disabled-env:filter-fallback", libraryKeptFilterNative(["file-1"], () => true) === undefined, false);
record(
  "disabled-env:gone-fallback",
  libraryGoneFolderIdsNative([{ id: "f1", agentId: "agent-a" }], "agent-a") === undefined,
  false,
);
delete process.env.OPENBOT_LIBRARY_FOLDERS_DISABLED;

{
  const directory = await mkdtemp(join(tmpdir(), "openbot-library-folders-"));
  const store = new LibraryFoldersStore(join(directory, "openbot-library-folders-v1.json"));
  await runCauseEffect(store.initialize());
  const context = {
    agentIds: new Set(["agent-a", "agent-b"]),
    fileAgent: (fileId: string) => (fileId.startsWith("file-b") ? "agent-b" : "agent-a"),
  };
  const placed = await runCauseEffect(
    store.placeInPath("agent-a", ["Projects", "Active"], ["file-1", "file-2"], context),
  );
  record(
    "wired:place-creates-path",
    placed.path.length === 2 &&
      placed.path[0]?.name === "Projects" &&
      placed.path[1]?.name === "Active" &&
      placed.created === true,
    true,
  );
  await runCauseEffect(store.placeInPath("agent-b", ["Other"], ["file-b1"], context));
  const afterRemove = await runCauseEffect(store.removeAgent("agent-a"));
  record(
    "wired:remove-agent-cleans",
    afterRemove.folders.length === 1 &&
      afterRemove.folders[0]?.agentId === "agent-b" &&
      Object.keys(afterRemove.placement).length === 1 &&
      afterRemove.placement["file-b1"] !== undefined,
    true,
  );
  await runCauseEffect(store.reconcileAgents(new Set(["agent-b"])));
  await runCauseEffect(store.placeInPath("agent-b", ["Keep"], ["file-b2"], context));
  await runCauseEffect(store.removeFiles(["file-b1"]));
  const afterFiles = store.getSnapshot();
  record(
    "wired:remove-files-updates-placement",
    afterFiles.placement["file-b1"] === undefined && afterFiles.placement["file-b2"] !== undefined,
    true,
  );
  await runCauseEffect(store.reconcileFiles(new Set(["file-b2"])));
  const afterReconcile = store.getSnapshot();
  record(
    "wired:reconcile-files-keeps-listed",
    Object.keys(afterReconcile.placement).length === 1 && afterReconcile.placement["file-b2"] !== undefined,
    true,
  );
}

process.env.OPENBOT_LIBRARY_FOLDERS_DISABLED = "1";

{
  const directory = await mkdtemp(join(tmpdir(), "openbot-library-folders-disabled-"));
  const store = new LibraryFoldersStore(join(directory, "openbot-library-folders-v1.json"));
  await runCauseEffect(store.initialize());
  const context = {
    agentIds: new Set(["agent-a"]),
    fileAgent: () => "agent-a",
  };
  const placed = await runCauseEffect(store.placeInPath("agent-a", ["Docs"], ["file-1"], context));
  const afterRemove = await runCauseEffect(store.removeAgent("agent-a"));
  record(
    "wired:disabled-env-fallback",
    placed.path.length === 1 && afterRemove.folders.length === 0 && Object.keys(afterRemove.placement).length === 0,
    false,
  );
}
delete process.env.OPENBOT_LIBRARY_FOLDERS_DISABLED;

record(
  "path-names-basic",
  JSON.stringify(folderPathNamesNative("Reports/2026")) === '["Reports","2026"]' &&
    JSON.stringify(folderPathNamesNative("  Reports / 2026 ")) === '["Reports","2026"]' &&
    folderPathNamesNative("") === undefined &&
    folderPathNamesNative(Array.from({ length: LIBRARY_FOLDER_LIMITS.levels + 1 }, () => "x").join("/")) ===
      undefined &&
    folderPathNamesNative("x".repeat(LIBRARY_FOLDER_LIMITS.name + 1)) === undefined,
  true,
);
const ownFolders: LibraryFolder[] = [
  { id: "f1", agentId: "agent-1", name: "Docs" },
  { id: "f2", agentId: "agent-1", name: "2026", parentId: "f1" },
  { id: "f3", agentId: "agent-1", name: "Misc" },
];
record(
  "own-folder-find",
  ownFolderNative(ownFolders, "docs/2026")?.id === "f2" &&
    ownFolderNative(ownFolders, "Misc")?.id === "f3" &&
    ownFolderNative(ownFolders, "Nope") === undefined &&
    ownFolderNative(ownFolders, "Docs/Nope") === undefined,
  true,
);
record(
  "path-text-and-refusal",
  pathTextNative(["Docs", "2026"]) === "Docs/2026" &&
    pathTextNative([]) === "" &&
    refusalReasonNative(new Error("boom")) === "boom" &&
    refusalReasonNative(Object.assign(new Error("boom"), { code: "E1" })) ===
      "OpenBot could not save the Library folders." &&
    refusalReasonNative("junk") === "OpenBot could not save the Library folders.",
  true,
);
record(
  "list-folders-basic",
  JSON.stringify(
    listFoldersNative({
      agentId: "agent-1",
      own: ownFolders,
      listed: [
        { folder: { id: "f1", agentId: "agent-1", name: "Docs" }, path: "Docs" },
        { folder: { id: "f2", agentId: "agent-1", name: "2026", parentId: "f1" }, path: "Docs/2026" },
      ],
      topIndex: -1,
      storedFiles: [
        { id: "file1", name: "a.txt", path: "/x/a.txt" },
        { id: "file2", name: "b.txt", path: "/x/b.txt" },
        { id: "file1", name: "dup.txt", path: "/x/dup.txt" },
      ],
      placement: { file1: "f2" },
      fileAgents: new Map([
        ["file2", "agent-1"],
        ["file1", "agent-2"],
      ]),
      fileWorkflows: new Map(),
      limit: 200,
    }),
  ) ===
    JSON.stringify({
      folders: [
        { path: "Docs", fileCount: 0, files: [] },
        {
          path: "Docs/2026",
          fileCount: 1,
          files: [{ id: "file1", name: "a.txt", path: "/x/a.txt" }],
        },
      ],
      unfiled: { fileCount: 1, files: [{ id: "file2", name: "b.txt", path: "/x/b.txt" }] },
      truncated: false,
    }),
  true,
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
  throw new Error(`${report.failed} library folders case(s) differ. See ${join(outDir, "report.json")}`);
}
