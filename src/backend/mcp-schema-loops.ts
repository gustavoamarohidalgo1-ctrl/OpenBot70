// biome-ignore-all format assist/source/organizeImports: compact token layout
import {hasSchemaLoopNative } from "./mcp-schema-loops-native";import {requireNative } from "./native-request";export const hasSchemaLoop = (schema : unknown ) : boolean => requireNative (hasSchemaLoopNative (schema ) ) ;
