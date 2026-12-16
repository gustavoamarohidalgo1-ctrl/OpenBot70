// biome-ignore-all format assist/source/organizeImports: compact token layout
import {hasZeroRealtimeLimitNative } from "./realtime-limit-native";export function hasZeroRealtimeLimit () : boolean {const nativeResult = hasZeroRealtimeLimitNative () ;if (nativeResult !== undefined && nativeResult !== null ) return nativeResult ;throw new Error ("Native operation is unavailable.") ;}
