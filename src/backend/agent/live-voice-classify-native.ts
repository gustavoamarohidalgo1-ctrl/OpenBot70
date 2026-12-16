// biome-ignore-all format assist/source/organizeImports: compact token layout
import type{DynamicRecord}from"@openbot/contracts/runtime-values";import{resolve}from"node:path";import{nativeLibrary}from"../native-request";const callNative=nativeLibrary("agent/live-voice-classify",()=>resolve(__dirname,"../../native/target/release"));type D=DynamicRecord;const textOf=(request:unknown)=>callNative.select("text",request);const boolOf=(request:unknown)=>callNative.select("boolean",request);const recordOf=(request:unknown)=>callNative.select("record",request);const as=<T>(value:D|undefined):T|undefined=>value===undefined?undefined:JSON.parse(JSON.stringify(value));const planOf=<T>(op:string,fields:D)=>as<T>(recordOf({op,...fields}));
type ReqAction={kind:"respondError";error:{code:number;message:string}}|{kind:"emptyText";result:D}|{kind:"proceed";request:string};
type UserLine={action:"none"}|{action:"append";startNew:boolean;text:string}|{action:"finish";complete:boolean;incrementUserLines:boolean};
interface Transcript{kind:"transcript";role:"user"|"assistant";final:boolean;text:string|null;emit:boolean;userSpoke:boolean;heard:{role:"user"|"assistant";text:string}|null;shiftHeard:boolean;userLine:UserLine}
type Notification={kind:"ignore"}|{kind:"sdp";sdp:string|null}|{kind:"error";message:string|null}|{kind:"closed";reason:string|null}|Transcript;
interface SendPlan{taken:boolean;partial:{role:"user";text:string}|null;said:string;sent:string;shown:string;words:readonly string[];repeated:boolean;queuedNotice:string}
interface SettledPlan{respond:boolean;responseSuccess:boolean;responseText:string;saySpeech:boolean}
interface NarrationPlan{eligible:boolean;show:boolean;key:string|null}
interface RelaySetup{thread:D;codeMode:D}
interface SpeechPlan{verbatim:boolean;speech:string;prompt:string}
interface FailureText{logReason:string;reason:string}
type ReasonKey="error.voice.live.disconnected"|"error.voice.live.chooseAccount"|"error.voice.live.signIn"|"error.voice.live.unavailable"|"error.voice.live.refused"|"error.voice.live.connectionLost";
type ReasonPlan={key:ReasonKey;logMessage:string|null;logKind:"refused"|"connectionLost"|null;failure:false}|{key:"error.voice.live.failed";logMessage:null;logKind:null;failure:true};
type PlainKey="error.voice.live.chooseAccount"|"error.voice.live.signIn"|"error.voice.live.unavailable"|"error.voice.live.refused";
interface PlainPlan{key:PlainKey|null;logMessage:string|null}
export const operations={
speechVerbatimNative(byteLen:number,limit:number){return boolOf({op:"speechVerbatim",byteLen,limit});},
voiceConnectionLostNative(message:string){return boolOf({op:"connectionLost",message});},
voiceReasonKindNative(message:string,otherAccounts:boolean){return textOf({op:"reasonKind",message,otherAccounts});},
voicePlainKindNative(message:string,otherAccounts:boolean){return textOf({op:"plainKind",message,otherAccounts});},
requestWordsNative(text:string){return textOf({op:"requestWords",text});},
liveNotificationNative(fields:D){return textOf({op:"liveNotification",...fields});},
liveRequestNative(fields:D){return textOf({op:"liveRequest",...fields});},
relayRequestNative(text:string){return textOf({op:"relayRequest",text});},
liveRequestActionNative(fields:D){return planOf<ReqAction>("liveRequestAction",fields);},
liveNotificationActionNative(fields:D){return planOf<Notification>("liveNotificationAction",fields);},
prepareSendNative(fields:D){return planOf<SendPlan>("prepareSend",fields);},
repeatedAskNative(fields:D){return boolOf({op:"repeatedAsk",...fields});},
answerSettledNative(fields:D){return planOf<SettledPlan>("answerSettled",fields);},
narrationMessageNative(fields:D){return planOf<NarrationPlan>("narrationMessage",fields);},
relaySetupNative(){return as<RelaySetup>(recordOf({op:"relaySetup"}));},
realtimeStartParamsNative(fields:D){return recordOf({op:"realtimeStartParams",...fields});},
speechTextNative(text:string){return textOf({op:"speechText",text});},
speechPlanNative(text:string){return planOf<SpeechPlan>("speechPlan",{text});},
summaryPromptNative(answer:string){return textOf({op:"summaryPrompt",answer});},
summaryFallbackNative(text:string){return textOf({op:"summaryFallback",text});},
toolResultNative(success:boolean,text:string){return recordOf({op:"toolResult",success,text});},
voiceNameNormalizeNative(name:string){return textOf({op:"voiceNameNormalize",name});},
voiceNameClipNative(name:string){return textOf({op:"voiceNameClip",name});},
startFailureTextNative(fullReason:string){return planOf<FailureText>("startFailureText",{fullReason});},
reasonActionNative(message:string|null,otherAccounts:boolean){return planOf<ReasonPlan>("reasonAction",{message,otherAccounts});},
plainActionNative(message:string,otherAccounts:boolean){return planOf<PlainPlan>("plainAction",{message,otherAccounts});},
};
