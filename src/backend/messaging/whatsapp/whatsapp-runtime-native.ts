// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {createNativeRequest } from "../../native-request";export const {runtimeOpenGuardNative } = createNativeRequest ("openbot_whatsapp_session", "utf8_fixed", () => resolve (__dirname , "../../native/target/release") , ) .operations ("messaging/whatsapp/whatsapp-runtime") ;
