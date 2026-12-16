// biome-ignore-all format assist/source/organizeImports: compact token layout
export type {WalkMediaImageNative} from "./workflow-walk-text-native-types";
import {nativeInlineAdapter} from "../native-request";
const callNative = nativeInlineAdapter("workflows/workflow-walk-text", "openbot_native_workflow_walk_text_v1");
export const operations = callNative.exports;
export const projectAnswersNative = (reader: string, sources: readonly object[], inputs?: readonly string[]) =>
  callNative.select("text", { op: "projectAnswers", reader, sources, inputs }, "value");
