// biome-ignore-all format assist/source/organizeImports: compact token layout
import {type NativeRecord } from "../native-request";export type ArchiveDecisionAction = "done"|"log"|"schedule";export type ArchiveFailureKind = "none"|"success"|"missing"|"inUse"|"other";export type SettlesDecision = NativeRecord <"SettlesDecision">;
