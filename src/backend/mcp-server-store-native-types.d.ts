// biome-ignore-all format assist/source/organizeImports: compact token layout
import {type McpKeyValue , type McpServerConfig } from "@openbot/contracts/ipc";import {type NativeRecord } from "./native-request";export type DecodedList = NativeRecord <"DecodedList", [McpKeyValue ] >;export type McpServerReadNative = NativeRecord <"McpServerReadNative", [McpServerConfig ] >;
