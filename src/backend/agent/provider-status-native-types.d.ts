// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {AgentProviderState } from "@openbot/contracts/ipc";import {type NativeRecord } from "../native-request";export type ProviderFailureStatusInput = NativeRecord <"ProviderFailureStatusInput">;export type ProviderFailureStatusResult = NativeRecord <"ProviderFailureStatusResult", [AgentProviderState ] >;
