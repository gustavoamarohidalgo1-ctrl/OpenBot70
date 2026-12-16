// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeInlineAdapter } from "../native-request";export const callNative = nativeInlineAdapter ("agent/provider-runtime", "openbot_native_provider_runtime_v1", "OPENBOT_PROVIDER_RUNTIME_DISABLED") ;export const operations = callNative .exports ;
