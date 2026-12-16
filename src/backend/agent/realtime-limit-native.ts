// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeLibrary } from "../native-request";const callNative = nativeLibrary ("agent/realtime-limit") ;export function hasZeroRealtimeLimitNative () : boolean |undefined {if (process .platform !== "linux") return undefined ;return callNative .select ("boolean", {op : "hasZeroRealtimeLimit"} ) ;}
