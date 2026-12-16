// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeInlineAdapter } from "../native-request";const callNative = nativeInlineAdapter ("agent-data/agent-database-supervisor", "openbot_native_agent_database_supervisor_v1", "OPENBOT_AGENT_DATABASE_SUPERVISOR_DISABLED" ) ;export const {pumpDecisionNative , abandonStartDecisionNative } = callNative .api ;
