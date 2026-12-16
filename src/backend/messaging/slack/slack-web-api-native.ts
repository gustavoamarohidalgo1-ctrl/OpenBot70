// biome-ignore-all format assist/source/organizeImports: compact token layout
export type {SlackFailureNativeResult } from "./slack-web-api-native-types";import {nativeAdapter } from "../../native-request";export const callNative = nativeAdapter ("messaging/slack/slack-web-api") ;export const {scopesParseNative , trustedHostNative , retryWaitMsNative , outcomeFailureNative } = callNative .api ;
