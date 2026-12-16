// biome-ignore-all format assist/source/organizeImports: compact token layout
import {requireNative } from "../native-request";import {visualPageTextNative } from "./visual-page-text-native";export const visualPageText = (html : string ) : string => requireNative (visualPageTextNative (html ) ) ;
