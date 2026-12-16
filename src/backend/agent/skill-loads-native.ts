// biome-ignore-all format assist/source/organizeImports: compact token layout
import type { SkillLoad } from "./skill-loads";
import type { NativeRecord } from "../native-protocol";
import { attemptNative, nativeDocument, nativeStringFilter } from "../native-request";
import type { SkillLoadsRequest } from "./skill-loads-native-types";

const callSkillLoads = nativeStringFilter("openbot_native_skill_loads_v1");
const disabled = (): boolean => process.env.OPENBOT_SKILL_LOADS_DISABLED === "1";

function callNative<T>(request: SkillLoadsRequest): T | undefined {
  if (disabled()) return undefined;
  return nativeDocument<T>("object", callSkillLoads(JSON.stringify(request)));
}

export function skillLoadsNativeCall(item: unknown, filePaths: readonly unknown[]): SkillLoad[] | null {
  try {
    return callNative<{ loads: SkillLoad[] }>({ op: "skillLoads", item, filePaths })?.loads ?? null;
  } catch {
    return null;
  }
}

export function shownFileCommandsNativeCall(line: string): string[] | null {
  try {
    return callNative<{ commands: string[] }>({ op: "shownFileCommands", line })?.commands ?? null;
  } catch {
    return null;
  }
}

export const skillFileCandidatesNative = (fields: NativeRecord<"SkillFileCandidatesInput">): string | undefined =>
  attemptNative(() => {
    const result = callNative<{ value: string }>({
      op: "skillFileCandidates",
      load: fields.load,
      joinedIsAbsolute: fields.joinedIsAbsolute,
      base: fields.base,
      workspace: fields.workspace,
      folders: [...fields.folders],
      homeSkillRoot: fields.homeSkillRoot,
      homedir: fields.homedir,
    });
    return result?.value;
  });
