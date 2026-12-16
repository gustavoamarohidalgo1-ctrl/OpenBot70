// biome-ignore-all format assist/source/organizeImports: compact token layout
import type{SteerNoteKind}from"./queue-controls-native-types";export type{SteerNoteKind}from"./queue-controls-native-types";import type{QueueDelivery}from"@openbot/contracts/ipc";import{isBoolean,isOneOf}from"@openbot/contracts/runtime-values";import type{QueueEditRequest}from"@openbot/contracts/team-protocol/queue-edit-v1";import type{AgentProvider}from"../agent-client";import{stringArray}from"../native-guards";import{attemptNative,nativeAdapter}from"../native-request";const requestNative=nativeAdapter("agent/queue-controls");export const steerNoteKindNative=(provider:AgentProvider,sender:QueueDelivery["sender"],text:string):SteerNoteKind|undefined=>attemptNative(()=>{if(process.env.OPENBOT_QUEUE_CONTROLS_DISABLED==="1")return undefined;const result=requestNative.api.steerNoteKind(provider,sender.kind,text.startsWith("/"));if(!result)return undefined;const kind=result.kind;return kind==="none"||kind==="user"||kind==="teammate"?kind:undefined;});export function editPlanNative(action:QueueEditRequest["action"],finished:"save"|"cancel"|undefined){const result=requestNative({op:"editPlan",action,finished:finished??null});if(!result||!isBoolean(result.discardDrafts))return undefined;const{outcome,discardDrafts}=result;if(!isOneOf(["apply","replay","verifySave","finished","saved","cancelled"]as const,outcome))return undefined;return{outcome,discardDrafts};}export function laneOrderNative(queue:readonly string[],lane:readonly string[],requested:readonly string[],editing:readonly string[]):string[]|null|undefined{const result=requestNative({op:"laneOrder",queue,lane,requested,editing});if(!result)return undefined;if(result.order===null)return null;return stringArray(result.order);}type SteerPlan={fallback:"steer-failed"|"provider-unsupported";}|{fallback:null;wait:"ifAskingUser"|"always"|"never";note:SteerNoteKind;framedAsUser:boolean;};export function steerPlanNative(input:{provider:AgentProvider;senderKind:QueueDelivery["sender"]["kind"];slash:boolean;busyModeSteer:boolean;routineTurn:boolean;supported:boolean;}):SteerPlan|undefined{const result=requestNative({op:"steerPlan",...input});if(!result)return undefined;const{fallback,wait,note,framedAsUser}=result;if(fallback==="steer-failed"||fallback==="provider-unsupported")return{fallback};if(fallback!==null||!isOneOf(["ifAskingUser","always","never"]as const,wait)||!isOneOf(["none","user","teammate"]as const,note)||!isBoolean(framedAsUser))return undefined;return{fallback,wait,note,framedAsUser};}
export function steerRouteNative(input: {
  activeTurnId: string | null;
  expectedTurnId: string;
  hasTaskThread: boolean;
  hasRoutineSession: boolean;
  activeSessionIsRoutine: boolean | null;
}) {
  const route = requestNative({ op: "steerRoute", ...input })?.route;
  return isOneOf(["turnChanged", "routine", "task", "agent"] as const, route) ? route : undefined;
}

export function steerDeliveryNative(
  agentId: string,
  channelAssignment: boolean,
  delivery: Pick<QueueDelivery, "recipientAgentId" | "status"> | undefined,
) {
  const outcome = requestNative({
    op: "steerDelivery",
    agentId,
    channelAssignment,
    recipientAgentId: delivery?.recipientAgentId ?? null,
    status: delivery?.status ?? null,
  })?.outcome;
  return isOneOf(["channel", "queued", "unavailable"] as const, outcome) ? outcome : undefined;
}
