// biome-ignore-all format assist/source/organizeImports: compact token layout
import {requireNative } from "../native-request";import {toolCallIdempotencyKeyNative } from "./tool-call-idempotency-native";export const toolCallIdempotencyKey = (params : {threadId : string ;turnId : string ;callId : string } ) : string => requireNative (toolCallIdempotencyKeyNative (params ) ) ;
