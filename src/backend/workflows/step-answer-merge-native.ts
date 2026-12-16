// biome-ignore-all format assist/source/organizeImports: compact token layout
import {resolve } from "node:path";import {createAsciiRequest } from "../native-ascii-request";export const {stepAnswerMergeNative } = createAsciiRequest ("openbot_step_answer_merge", () => resolve (__dirname , "../../native/target/release") , ) .operations ("workflows/step-answer-merge") ;
