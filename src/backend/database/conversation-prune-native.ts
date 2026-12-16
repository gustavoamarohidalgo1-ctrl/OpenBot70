// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeAdapter } from "../native-request";const callNative = nativeAdapter ("database/conversation-prune") ;export const operations = callNative .exports ;export const {conversationPruneAllNative } = callNative .exports ;
