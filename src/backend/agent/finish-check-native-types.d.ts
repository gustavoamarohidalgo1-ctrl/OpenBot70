// biome-ignore-all format assist/source/organizeImports: compact token layout
import {type NativeRecord } from "../native-request";export type ChatLineInput = NativeRecord <"ChatLineInput">;export type StepInput = NativeRecord <"StepInput">;export type FinishCheckPromptInput = NativeRecord <"FinishCheckPromptInput", [ChatLineInput , StepInput ] >;
