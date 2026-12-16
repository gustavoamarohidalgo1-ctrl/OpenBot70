// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeInlineAdapter } from "../native-request";const callNative = nativeInlineAdapter ("crm/crm-proposed-change", "openbot_native_crm_proposed_change_v1") ;export const operations = callNative .exports ;export const decodeCrmView = callNative .decode ;
