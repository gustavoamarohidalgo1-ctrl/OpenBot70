import { type NativeRecord, nativeInlineAdapter } from "../native-request";
export const callNative = nativeInlineAdapter(
  "database/conversation-writer-keys",
  "openbot_native_conversation_writer_keys_v1",
);
export const operations = callNative.exports;
export const supersedeStreamedNative = (fields: NativeRecord<"SupersedeStreamedInput">) =>
  callNative.api.supersedeStreamed(
    fields.previousSequence !== null ? { sequence: fields.previousSequence } : null,
    fields.previousSequence,
    fields.previousCommandId,
  );
