// biome-ignore-all format assist/source/organizeImports: compact token layout
export type {SlackOutputDecision , SlackTriggerMessageSummary } from "./slack-matching-native-types";import {nativeInlineAdapter } from "../native-request";const callNative = nativeInlineAdapter ("workflows/slack-matching", "openbot_native_slack_matching_v1") ;export const operations = callNative .exports ;
