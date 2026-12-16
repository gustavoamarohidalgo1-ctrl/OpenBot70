// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {nativeAdapter } from "../native-request";const callNative = nativeAdapter ("workflows/higgsfield-values", () => resolve (__dirname , "../../native/target/release") , ) ;export const operations = callNative .exports ;
