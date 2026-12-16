// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {NativeRecord } from "../native-protocol";import type {MemoryReviewBase } from "./agent-memories";export type ReviewSkill = NativeRecord <"ReviewSkill">;export type SkillReviewInput = NativeRecord <"SkillReviewInput", [ReviewSkill ] >;export type ReviewMemory = MemoryReviewBase ["memories"] [number ] ;
