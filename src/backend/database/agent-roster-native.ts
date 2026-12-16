// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {createNativeRequest } from "../native-request";export const {rosterReplaceDecisionNative } = createNativeRequest ("openbot_agent_roster", "utf8_fixed", () => resolve (__dirname , "../../native/target/release") , ) .operations ("database/agent-roster") ;
