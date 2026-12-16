// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {ConversationMessage } from "@openbot/contracts/ipc";import {type NativeRecord } from "../native-request";export type MessageDeletionGuard = "ok"|"forbidden"|"busy";export type MessageDeletionGuardInput = NativeRecord <"MessageDeletionGuardInput", [ConversationMessage ] >;
