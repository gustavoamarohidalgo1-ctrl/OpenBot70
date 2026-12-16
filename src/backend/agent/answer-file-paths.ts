// biome-ignore-all format assist/source/organizeImports: compact token layout
import {requireNative } from "../native-request";import {answerFilePathsNative } from "./answer-file-paths-native";export const answerFilePaths = (text : string ) : string [] => requireNative (answerFilePathsNative (text ) ) ;
