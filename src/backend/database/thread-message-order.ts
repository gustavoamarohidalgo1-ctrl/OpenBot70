// biome-ignore-all format assist/source/organizeImports: compact token layout
import type{MessageOrderInputs}from"./thread-message-order-types";export type{MessageOrderInputs}from"./thread-message-order-types";import type{DatabaseSync}from"node:sqlite";import type{ConversationMessage}from"@openbot/contracts/ipc";import type{NativeRecord}from"../native-protocol";import{databaseRow,optionalStringColumn,readColumns,requiredStringColumn}from"./database-rows";import{readSql}from"./read-query";import{cachedStatement}from"./statement-cache";import type{ChangedOrderEntry}from"./thread-message-order-native";import*as nativeOps from"./thread-message-order-native";const p=`CASE
      WHEN author = 'user' THEN 0
      WHEN author = 'assistant' THEN CASE WHEN item_type IN ('commentary', 'plan') THEN 1 ELSE 3 END
      WHEN json_extract(message_json, '$.exchange.direction') = 'incoming' THEN 0
      ELSE 2
    END`;const q="json_extract(message_json, '$.steered') IS 1";function r(a:string):string{const b=nativeOps.refreshOrderSqlNative(a);return b??`WITH ranked AS (
  SELECT message_id, created_at, ordinal, NULLIF(turn_id, '') AS turn, ${p} AS role_rank,
    ${q} AS steered, item_type = 'question_prompt' AS question
  FROM projection_thread_messages WHERE thread_id = $thread ${a}
), steers AS (
  SELECT *, role_rank = 0 AND created_at > CASE WHEN steered THEN MIN(created_at) OVER (PARTITION BY turn)
    ELSE MIN(CASE WHEN question THEN created_at END) OVER (PARTITION BY turn) END AS late_steer
  FROM ranked
), keyed AS (
  SELECT message_id,
    CASE WHEN turn IS NULL THEN created_at ELSE MIN(created_at) OVER turn_by_time END AS group_start,
    CASE WHEN turn IS NULL THEN ordinal ELSE FIRST_VALUE(ordinal) OVER turn_by_time END AS group_first,
    CASE WHEN turn IS NULL THEN 'message:' || message_id ELSE 'turn:' || turn END AS group_id,
    CASE WHEN turn IS NULL THEN 0
      WHEN SUM(role_rank = 0) OVER turn_by_time >= 2 OR SUM(late_steer) OVER turn_by_time >= 1 THEN 4
      ELSE role_rank END AS turn_rank
  FROM steers
  WINDOW turn_by_time AS (PARTITION BY turn ORDER BY created_at, ordinal)
)
UPDATE projection_thread_messages AS message
SET group_start = keyed.group_start, group_first = keyed.group_first,
  group_id = keyed.group_id, turn_rank = keyed.turn_rank
FROM keyed
WHERE message.thread_id = $thread AND message.message_id = keyed.message_id
  AND (message.group_start, message.group_first, message.group_id, message.turn_rank)
    IS NOT (keyed.group_start, keyed.group_first, keyed.group_id, keyed.turn_rank)`;}export function refreshThreadOrder(a:DatabaseSync,b:string):void{a.prepare(r("")).run({thread:b});}export function readOrderInputs(c:DatabaseSync,d:string,e:readonly string[]):Map<string,MessageOrderInputs>{const f=cachedStatement(c,readSql("threadMessageOrder.readOrderInputs",p,q));const g:{messageId:string;turn:string|null;inputs:string;keyed:number;}[]=[];for(const b of new Set(e)){const a=databaseRow(f.get(d,b));if(!a)continue;g.push({messageId:b,...readColumns(a,"columns.readOrderInputs")});}const h=nativeOps.readOrderInputsNative(g);if(h)try{const a:[string,MessageOrderInputs][]=JSON.parse(h);return new Map(a);}catch{}throw new Error("Native operation is unavailable.");}export function refreshChangedOrder(c:DatabaseSync,d:string,e:ReadonlyMap<string,MessageOrderInputs>,f:readonly string[]):void{const g=readOrderInputs(c,d,f);const h:ChangedOrderEntry[]=[];for(const a of new Set(f))h.push({messageId:a,previous:e.get(a)??null,current:g.get(a)??null});const i=[];for(const a of h){if(typeof a.messageId!=="string")throw new Error("Native operation is unavailable.");if(!nativeOps.summaryValid(a.previous)||!nativeOps.summaryValid(a.current))throw new Error("Native operation is unavailable.");i.push(a);}const j=nativeOps.callNative.api.changedOrder(i);let k:string[];let l:string[];if(j!==undefined){k=j.turns;l=j.singles;}else throw new Error("Native operation is unavailable.");if(k.length>0){const b=cachedStatement(c,r("AND turn_id = $key"));for(const a of k)b.run({thread:d,key:a});}if(l.length>0){const b=cachedStatement(c,r("AND message_id = $key"));for(const a of l)b.run({thread:d,key:a});}}const s=readSql("threadMessageOrder.newestStoredTime");export function keepNewMessagesAfterStored(f:DatabaseSync,g:string,h:readonly ConversationMessage[]):void{const i=databaseRow(cachedStatement(f,s).get({thread:g}));const j=Date.parse((i&&optionalStringColumn(i,"created_at"))??"");if(!(j>Date.now()))return;const k=cachedStatement(f,readSql("threadMessageOrder.keepNewMessagesAfterStored"));const l:Array<{message:ConversationMessage;createdAt:number;}>=[];const m:Array<NativeRecord<"KeepNewMessagesAfterStoredStoredEntries",[ConversationMessage]>>=[];const n:Array<{index:number;createdAtMs:number;}>=[];for(const[d,e]of h.entries()){const b=databaseRow(k.get(g,e.id));if(b){const a=requiredStringColumn(b,"created_at");m.push({index:d,storedAt:a,storedAtMs:Date.parse(a),messageMs:Date.parse(e.createdAt),message:e});continue;}const c=Date.parse(e.createdAt);if(Number.isFinite(c)){l.push({message:e,createdAt:c});n.push({index:d,createdAtMs:c});}}const o=nativeOps.newMessageTimesNative(j,m,n);if(o!==undefined){const d=o.stored.every(a=>a.index<h.length)&&o.assignments.every(a=>a.index>=0&&a.index<h.length);if(d){const c=new Map(m.map(a=>[a.index,a.message]));for(const b of o.stored){const a=c.get(b.index);if(a)a.createdAt=b.createdAt;}for(const b of o.assignments){const a=h[b.index];if(a)a.createdAt=new Date(b.epochMs).toISOString();}return;}}throw new Error("Native operation is unavailable.");}
