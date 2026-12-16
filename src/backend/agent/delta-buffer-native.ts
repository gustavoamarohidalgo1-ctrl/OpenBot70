// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {createNativeRequest } from "../native-request";export const {storageFailureDecisionNative } = createNativeRequest ("openbot_delta_buffer", "utf8_fixed", () => resolve (__dirname , "../../native/target/release") , ) .operations ("agent/delta-buffer") ;
