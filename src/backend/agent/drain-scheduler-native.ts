// biome-ignore-all format assist/source/organizeImports: compact token layout
import { nativeInlineAdapter } from "../native-request";
export const scheduler = nativeInlineAdapter(
  "agent/drain-scheduler",
  "openbot_native_drain_scheduler_v1",
  "OPENBOT_DRAIN_SCHEDULER_DISABLED",
);
export const operations = scheduler.exports;
