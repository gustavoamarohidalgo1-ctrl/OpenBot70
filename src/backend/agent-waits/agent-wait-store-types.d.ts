// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {NativeRecord } from "../native-protocol";import type {OpenBotDatabase } from "../openbot-database";export interface AgentWaitStoreOptions {database : OpenBotDatabase ;createId ?: () => string ;now ?: () => Date ;} export type OpenAgentWaitInput = NativeRecord <"OpenAgentWaitInput">;
