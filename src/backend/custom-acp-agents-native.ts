// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {DynamicRecord} from "@openbot/contracts/runtime-values";import type {ModelEntry} from "./custom-acp-agents-client-types";import {nativeDocument,nativeInlineAdapter,requireNative} from "./native-request";export const callNative = nativeInlineAdapter ("custom-acp-agents", "openbot_native_custom_acp_agents_v1", "OPENBOT_CUSTOM_ACP_AGENTS_DISABLED", ) ;export const {forChildNative , withWorkspaceOnlyHintNative , routedModelsNative } = callNative .api ;export const disabled = () : boolean => process .env .OPENBOT_CUSTOM_ACP_AGENTS_DISABLED === "1";
const objectOf = <T,>(request: DynamicRecord): T => requireNative(nativeDocument<T>("object", callNative.select("text", request)));
const arrayOf = <T,>(request: DynamicRecord): T[] => requireNative(nativeDocument<T[]>("array", callNative.select("text", request)));
export interface StartPlan {readonly configIndex: number;readonly error: string|null;}
export interface ExecutablePlan {readonly error: string|null;}
export interface SessionRef {readonly childId: number;readonly sessionId: string;}
export interface RequestPlanBase {readonly action: string;}
export type RequestPlan = {readonly action:"local";readonly response: unknown;}|{readonly action:"models";}|{readonly action:"error";readonly message: string;}|{readonly action:"turns";readonly historyId: number;readonly threadId: string;readonly cwd: string|null;}|{readonly action:"childDecode";readonly childId: number;readonly method: string;readonly params: DynamicRecord;}|{readonly action:"childRecord";readonly token: number;readonly childId: number|null;readonly agentId: string;readonly folder: string|null;readonly method: string;readonly params: DynamicRecord;};
export type HistoryStep = {readonly action:"complete"|"stored"|"done";}|{readonly action:"child";readonly agentId: string;readonly folder: string;readonly key: string;readonly startedForImport: boolean;readonly sessionId: string;readonly durableReplay: boolean;};
export const stateCreate = (confined: boolean, hint: string): number => requireNative(callNative.select("number", {op:"stateCreate", confined, hint}));
export const stateDrop = (instance: number): void => {callNative({op:"stateDrop", instance});};
export const stateStart = (instance: number): void => {callNative({op:"stateStart", instance});};
export const stateStop = (instance: number): void => {callNative({op:"stateStop", instance});};
export const stateRunning = (instance: number): boolean => requireNative(callNative.select("boolean", {op:"stateRunning", instance}));
export const childKey = (agentId: string, folder: string|null): string => requireNative(callNative.select("text", {op:"childKey", agentId, folder}));
export const folderOfChildKey = (key: string): string|null => requireNative(callNative.select("nullableText", {op:"folderOfChildKey", key}));
export const redactText = (source: readonly unknown[], text: string): string => requireNative(callNative.select("text", {op:"redactText", source, text}));
export const deniedWrite = (instance: number, message: string): boolean => requireNative(callNative.select("boolean", {op:"deniedWrite", instance, message}));
export const modelAgent = (model: string): string|null|undefined => callNative.select("nullableText", {op:"modelAgent", model});
export const flavorFlag = (instance: number, source: readonly unknown[], kind: string, key: string): boolean => requireNative(callNative.select("boolean", {op:"flavorFlag", instance, source, kind, key}));
export const startPlan = (instance: number, source: readonly unknown[], agentId: string, texts: {readonly missing: string;readonly args: string;}): StartPlan => objectOf<StartPlan>({op:"startPlan", instance, source, agentId, texts});
export const executablePlan = (executable: string, args: readonly string[], platform: string, windowsScript: string): ExecutablePlan => objectOf<ExecutablePlan>({op:"executablePlan", executable, args, platform, windowsScript});
export const registerChild = (instance: number, agentId: string, folder: string|null): number => requireNative(callNative.select("number", {op:"registerChild", instance, agentId, folder}));
export const unregisterChild = (instance: number, childId: number): void => {callNative({op:"unregisterChild", instance, childId});};
export const routeSessionId = (instance: number, childId: number, sessionId: string): string => requireNative(callNative.select("text", {op:"routeSessionId", instance, childId, sessionId}));
export const registerRequest = (instance: number, childId: number, agentId: string, requestId: string|number): string => requireNative(callNative.select("text", {op:"registerRequest", instance, childId, agentId, requestId}));
export const takeRequest = (instance: number, id: string|number): {readonly childId: number;readonly requestId: string|number;}|null => objectOf<{pending: {readonly childId: number;readonly requestId: string|number;}|null}>({op:"takeRequest", instance, id}).pending;
export const requestPlan = (instance: number, fields: {readonly method: string;readonly params: unknown;readonly source: readonly unknown[];readonly missingAgent: string;}): RequestPlan => objectOf<RequestPlan>({op:"requestPlan", instance, ...fields});
export const requestReady = (instance: number, token: number, childId: number): void => {callNative({op:"requestReady", instance, token, childId});};
export const requestAbort = (instance: number, token: number): void => {callNative({op:"requestAbort", instance, token});};
export const requestFinish = (instance: number, token: number, childId: number, response: unknown): DynamicRecord => objectOf<{response: DynamicRecord}>({op:"requestFinish", instance, token, childId, response}).response;
export const childExited = (instance: number, fields: {readonly key: string;readonly childId: number;readonly folderNull: boolean;readonly currentMatches: boolean;readonly samePending: boolean;}): {readonly deleteChild: boolean;readonly exit: boolean} => objectOf<{deleteChild: boolean;exit: boolean}>({op:"childExited", instance, ...fields});
export const releaseFolderChild = (instance: number, key: string, childId: number): void => {callNative({op:"releaseFolderChild", instance, key, childId});};
export const historyBegin = (instance: number, fields: {readonly request: unknown;readonly hasRead: boolean;readonly hasComplete: boolean;readonly hasAppend: boolean;readonly childKeys: readonly string[];}): {readonly readId: number;readonly step: HistoryStep} => objectOf<{readId: number;step: HistoryStep}>({op:"historyBegin", instance, ...fields});
export const historyContinue = (instance: number, readId: number, fields: {readonly complete?: boolean;readonly stopped?: boolean;}): HistoryStep => objectOf<HistoryStep>({op:"historyContinue", instance, readId, ...fields});
export const historyTurnFragment = (instance: number, historyId: number, fragment: unknown): void => {callNative({op:"historyTurnFragment", instance, historyId, fragment});};
export const historyTurnFinish = (instance: number, historyId: number, threadId: string): DynamicRecord => objectOf<DynamicRecord>({op:"historyTurnFinish", instance, historyId, threadId});
export const historyChildReady = (instance: number, childId: number, startedForImport: boolean): void => {callNative({op:"historyChildReady", instance, childId, startedForImport});};
export const historyReaderEnd = (instance: number, childId: number): boolean => requireNative(callNative.select("boolean", {op:"historyReaderEnd", instance, childId}));
export const sessionKeyHas = (instance: number, key: string): boolean => requireNative(callNative.select("boolean", {op:"sessionKeyHas", instance, key}));
export const historyReleaseReady = (instance: number, key: string, childId: number, canRelease: boolean): boolean => requireNative(callNative.select("boolean", {op:"historyReleaseReady", instance, key, childId, canRelease}));
export const sessionGet = (instance: number, threadId: string): SessionRef|null => objectOf<{session: SessionRef|null}>({op:"sessionGet", instance, threadId}).session;
export const sessionChildren = (instance: number): number[] => arrayOf<number>({op:"sessionChildren", instance});
export const modelsClaimLate = (instance: number, agentId: string): {readonly claimed: boolean;readonly models: ModelEntry[]} => objectOf<{claimed: boolean;models: ModelEntry[]}>({op:"modelsClaimLate", instance, agentId});
export const modelsApply = (instance: number, configId: string, configName: string, steersTurns: boolean, data: readonly ModelEntry[]): ModelEntry[] => objectOf<{models: ModelEntry[]}>({op:"modelsApply", instance, configId, configName, steersTurns, data}).models;
export const modelsLast = (instance: number, agentId: string): ModelEntry[] => objectOf<{models: ModelEntry[]}>({op:"modelsLast", instance, agentId}).models;
export const modelsAddLate = (instance: number, agentId: string): void => {callNative({op:"modelsAddLate", instance, agentId});};
