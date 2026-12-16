// biome-ignore-all format assist/source/organizeImports: compact token layout
import {createNativeRequest } from "./native-request";export type {NativeRecord } from "./native-protocol";export const createAsciiRequest = (stem : `openbot_${string }`, development ?: () => string ) => createNativeRequest (stem , "ascii", development ) ;
