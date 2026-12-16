// biome-ignore-all format assist/source/organizeImports: compact token layout
import {nativeAdapter } from "./native-request";const callNative = nativeAdapter ("cli-version-compare") ;export const {compareReleasesNative , isVersionNative , olderVersionNative , chooseInstalledNative } = callNative .exports ;
