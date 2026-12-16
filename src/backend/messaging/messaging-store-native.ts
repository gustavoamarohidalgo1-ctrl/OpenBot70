// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeInlineAdapter } from "../native-request";export const callNative = nativeInlineAdapter ("messaging/messaging-store", "openbot_native_messaging_store_v1") ;export const {messagingLinkNative , messagingPingNative , messagingRoleNative } = callNative .api ;
