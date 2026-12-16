// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {createNativeRequest } from "../native-request";export const {warmArmGuardNative , warmStopIdleNative } = createNativeRequest ("openbot_warm_generations", "utf8_fixed", () => resolve (__dirname , "../../native/target/release") , ) .operations ("agent/warm-generations") ;
