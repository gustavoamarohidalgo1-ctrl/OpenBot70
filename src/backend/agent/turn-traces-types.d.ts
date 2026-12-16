// biome-ignore-all format assist/source/organizeImports: compact token layout
import * as n0 from "@openbot/contracts/ipc";import type {NativeRecord } from "../native-protocol";export type ToolOutcome = NativeRecord <"ToolOutcome">;export interface RunningTrace {startedAt : string ;steps : Map <string , n0 .ConversationTraceStep >;outcomes : Map <string , ToolOutcome >;}
