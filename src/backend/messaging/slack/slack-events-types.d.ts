// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {NativeRecord } from "../../native-protocol";import type {InboundAction , InboundMessage } from "../messaging-types";export type SlackLookupFailure = NativeRecord <"SlackLookupFailure">;export type SlackRouteDecision = NativeRecord <"SlackRouteDecision", [InboundMessage , InboundAction ] >;
