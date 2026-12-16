// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {RoutineFlowLink } from "@openbot/contracts/ipc";export type RoutineFlowConnectProblem = "same-agent"|"into-owner"|"not-on-path"|"duplicate"|"cycle";export type FlowEdge = Pick <RoutineFlowLink , "fromAgentId"|"toAgentId">;
