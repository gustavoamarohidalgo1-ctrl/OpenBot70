// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {nativeAdapter } from "../../native-request";export const operations = nativeAdapter ("messaging/telegram/telegram-render", () => resolve (__dirname , "../../../native/target/release") , ) .exports ;
