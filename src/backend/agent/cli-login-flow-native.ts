// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {createNativeRequest } from "../native-request";export const {submitDecisionNative , cancelDecisionNative } = createNativeRequest ("openbot_cli_login_flow", "utf8_fixed", () => resolve (__dirname , "../../native/target/release") , ) .operations ("agent/cli-login-flow") ;
