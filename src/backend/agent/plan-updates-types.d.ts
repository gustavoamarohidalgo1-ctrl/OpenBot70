// biome-ignore-all format assist/source/organizeImports: compact token layout
import {type ConversationPlanStepStatus } from "@openbot/contracts/ipc";import type {NativeRecord } from "../native-protocol";export type PlanUpdateStep = NativeRecord <"PlanUpdateStep", [ConversationPlanStepStatus ] >;
