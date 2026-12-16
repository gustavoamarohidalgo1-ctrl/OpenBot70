// biome-ignore-all format assist/source/organizeImports: compact token layout
export type {CreditUploadPickNative } from "./credit-media-native-types";import {nativeInlineAdapter } from "../native-request";const callNative = nativeInlineAdapter ("workflows/credit-media", "openbot_native_credit_media_v1") ;export const operations = callNative .exports ;
