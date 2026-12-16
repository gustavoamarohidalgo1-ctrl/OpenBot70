// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeAdapter } from "../native-request";const callNative = nativeAdapter ("database/database-check-worker") ;export const operations = callNative .exports ;export const {isDamagedCodeNative , redactDatabasePathNative , checkResultNative } = callNative .exports ;
