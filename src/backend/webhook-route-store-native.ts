// biome-ignore-all format assist/source/organizeImports: compact token layout
export type {WebhookRouteNativeRoute } from "./webhook-route-store-native-types";import {nativeAdapter } from "./native-request";const callNative = nativeAdapter ("webhook-route-store") ;export const {hasWebhookReceiptNative , webhookRouteNative } = callNative .exports ;
