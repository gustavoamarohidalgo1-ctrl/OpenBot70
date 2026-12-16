// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {CompactionHold , ContextCompactionOptions , ContextCompactionReport , ContextCompactionTrigger , ContextUsageAtTurnEnd , RefusalHold , ThreadContextBudget , } from "./context-compaction-types";

export type {ContextCompactionOptions , ContextCompactionReport , ContextCompactionTrigger , ContextUsageAtTurnEnd , } from "./context-compaction-types";

import {randomUUID } from "node:crypto";
import {INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type * as n0 from "@openbot/contracts/ipc";
import {type DynamicRecord , isDynamicRecord } from "@openbot/contracts/runtime-values";
import {AGENT_LIST_LIMIT_WITHOUT_LARGE_LISTS } from "@openbot/contracts/team-protocol/large-agent-lists-v1";
import {sourceText } from "@openbot/i18n/source";
import {createOpenBotLogger } from "@openbot/logging";
import {Effect , Schema } from "effect";
import type {AgentClient } from "../agent-client";
import type {AgentStore } from "../agent-store";
import {causeHelpers } from "../effect-boundary";
import {nativeDocument , requireNative } from "../native-request";
import {decodeRecordResponse , getRecord } from "../protocol";
import {bridgeValue } from "../rust-backend";
import {finiteNumberOrNull } from "./account-usage";
import {CacheExpiryCompaction } from "./cache-expiry-compaction";
import * as nativeOps from "./context-compaction-native";
import type {FailureContext } from "./failure-signal";
import type {ProviderPort } from "./provider-runtime";

const logger = createOpenBotLogger ("context-compaction") ;
export const CONTEXT_COMPACTION_THRESHOLD = 0.8;
const unknownBudget = () : ThreadContextBudget => requireNative (nativeOps .unknownBudgetNative () ) ;
const advance = (budget: ThreadContextBudget, change: Parameters<typeof nativeOps.updateCompactionBudget>[1]) =>
  nativeOps.updateCompactionBudget(budget, change, CONTEXT_COMPACTION_THRESHOLD);
const CONTEXT_COMPACTION_TIMEOUT_MS = 120_000;
const CONTEXT_COMPACTION_RUN_FACTOR = 10;
const CONTEXT_COMPACTION_RETRY_FACTOR = 5;
export const USAGE_CHANGE_DELAY_MS = 250;
export const compactsOnRequest = (mode : AgentClient ["contextCompaction"] ) : boolean => requireNative (nativeOps .operations .compactsOnRequestModeNative (mode ) ) ;
const compactsInSession = (client : AgentClient ) : boolean => requireNative (nativeOps .operations .compactsInSessionNative (client .contextCompaction , client .compactsOnDemand === true ) , ) ;
const compactsWhenAsked = (client : AgentClient , reason : n0 .AgentContextCompactionReason |undefined ) : boolean => requireNative (nativeOps .operations .compactsWhenAskedNative .from (client .contextCompaction , client .compactsOnDemand === true , reason !== undefined , ) , ) ;
const UNKNOWN_CONTEXT = {usage : null , compaction : null } as const ;
const releaseContextCompaction = new FinalizationRegistry <number >((instance ) => {try {bridgeValue ({op : "contextCompaction.drop", instance } ) ;} catch {return ;} } ) ;
function bridgeContextCompaction <T >(op : string , payload : DynamicRecord ) : T {return requireNative (nativeDocument <T >("json", JSON .stringify (bridgeValue ({op , ...payload } ) ) ) ) ;} function createContextCompactionState (owner : ContextCompaction ) : number {const created = bridgeValue ({op : "contextCompaction.create"} ) ;if (!isDynamicRecord (created ) || typeof created .instance !== "number") throw new Error ("Native operation is unavailable.") ;releaseContextCompaction .register (owner , created .instance ) ;return created .instance ;}
export class ContextCompaction {
  readonly #state = createContextCompactionState (this ) ;
  readonly #store: AgentStore ;
  readonly #providers: ProviderPort ;
  readonly #emitError: (code : string , error : unknown , agentId ?: string , context ?: FailureContext ) => void ;
  readonly #scheduleDrain: (agentId : string ) => void ;
  readonly #rotateSession: ContextCompactionOptions ["rotateSession"] ;
  readonly #loadSession: ContextCompactionOptions ["loadSession"] ;
  readonly #rotatesSession: ContextCompactionOptions ["rotatesSession"] ;
  readonly #compactionMode: (agent : n0 .AgentSummary ) => AgentClient ["contextCompaction"] ;
  readonly #isStopping: () => boolean ;
  readonly #compactionSize: (provider : AgentClient ["provider"] ) => number |null ;
  readonly #budgets = new Map <string , ThreadContextBudget >() ;
  readonly #compacting = new Map <string , CompactionHold >() ;
  readonly #refusals = new Map <string , RefusalHold >() ;
  readonly #timeoutMs: number ;
  readonly #runTimeoutMs: number ;
  readonly #retryTimeoutMs: number ;
  readonly #graceMs: number ;
  readonly #display = new Map <string , Omit <n0 .AgentContextState , "agentId"|"threadId">>() ;
  readonly #usageWhileCompacting = new Map <string , NonNullable <n0 .AgentContextState ["usage"] >>() ;
  readonly #changed: () => void ;
  readonly #compacted: (threadId : string ) => void ;
  readonly #reported: (threadId : string , report : ContextCompactionReport ) => void ;
  readonly #triggers = new Map <string , {trigger : ContextCompactionTrigger ;
startedAt : number |null } >() ;
  readonly #pendingReports = new Map <string , ContextCompactionReport >() ;
  readonly #timers = new Map <string , NodeJS .Timeout >() ;
  readonly #reasons = new Map <string , n0 .AgentContextCompactionReason >() ;
  readonly #cacheExpiry: CacheExpiryCompaction ;
  #awaitingPostHas(threadId : string ) : boolean {return bridgeContextCompaction <boolean >("contextCompaction.awaitingPostHas", {instance : this .#state, threadId } ) ;} #awaitingPostAdd(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.awaitingPostAdd", {instance : this .#state, threadId } ) ;} #awaitingPostDelete(threadId : string ) : boolean {return bridgeContextCompaction <boolean >("contextCompaction.awaitingPostDelete", {instance : this .#state, threadId } ) ;} #awaitingPostClear() : void {bridgeContextCompaction ("contextCompaction.awaitingPostClear", {instance : this .#state} ) ;} #estimatingHas(threadId : string ) : boolean {return bridgeContextCompaction <boolean >("contextCompaction.estimatingHas", {instance : this .#state, threadId } ) ;} #estimatingAdd(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.estimatingAdd", {instance : this .#state, threadId } ) ;} #estimatingDelete(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.estimatingDelete", {instance : this .#state, threadId } ) ;} #estimatingClear() : void {bridgeContextCompaction ("contextCompaction.estimatingClear", {instance : this .#state} ) ;} #duration(threadId : string ) : number |undefined {return bridgeContextCompaction <number |null >("contextCompaction.durationGet", {instance : this .#state, threadId } ) ?? undefined ;} #setDuration(threadId : string , value : number ) : void {bridgeContextCompaction ("contextCompaction.durationSet", {instance : this .#state, threadId , value } ) ;} #deleteDuration(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.durationDelete", {instance : this .#state, threadId } ) ;} #clearDurations() : void {bridgeContextCompaction ("contextCompaction.durationClear", {instance : this .#state} ) ;} #deadline(threadId : string ) : number |undefined {return bridgeContextCompaction <number |null >("contextCompaction.deadlineGet", {instance : this .#state, threadId } ) ?? undefined ;} #setDeadline(threadId : string , value : number ) : void {bridgeContextCompaction ("contextCompaction.deadlineSet", {instance : this .#state, threadId , value } ) ;} #deleteDeadline(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.deadlineDelete", {instance : this .#state, threadId } ) ;} #clearDeadlines() : void {bridgeContextCompaction ("contextCompaction.deadlineClear", {instance : this .#state} ) ;} #retriedHas(threadId : string ) : boolean {return bridgeContextCompaction <boolean >("contextCompaction.retriedHas", {instance : this .#state, threadId } ) ;} #addRetried(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.retriedAdd", {instance : this .#state, threadId } ) ;} #deleteRetried(threadId : string ) : void {bridgeContextCompaction ("contextCompaction.retriedDelete", {instance : this .#state, threadId } ) ;} #clearRetried() : void {bridgeContextCompaction ("contextCompaction.retriedClear", {instance : this .#state} ) ;} #usageTimer: NodeJS .Timeout |null = null ;
  constructor (options : ContextCompactionOptions ) {this .#changed = options .changed ?? (() => {} ) ;this .#compacted = options .compacted ?? (() => {} ) ;this .#reported = options .reported ?? (() => {} ) ;this .#timeoutMs = options .timeoutMs ?? CONTEXT_COMPACTION_TIMEOUT_MS ;this .#runTimeoutMs = this .#timeoutMs * CONTEXT_COMPACTION_RUN_FACTOR ;this .#retryTimeoutMs = this .#timeoutMs * CONTEXT_COMPACTION_RETRY_FACTOR ;this .#graceMs = Math .ceil (this .#timeoutMs / 4) ;this .#store = options .store ;this .#compactionSize = options .compactionSize ?? (() => null ) ;this .#providers = options .providers ;this .#emitError = options .emitError ;this .#scheduleDrain = options .scheduleDrain ;this .#rotateSession = options .rotateSession ;this .#loadSession = options .loadSession ;this .#rotatesSession = options .rotatesSession ;this .#compactionMode = options .runningCompactionMode ?? (() => undefined ) ;this .#isStopping = options .isStopping ;this .#cacheExpiry = new CacheExpiryCompaction ({usedTokens : (threadId ) => this .#display .get (threadId ) ?.usage ?.usedTokens ?? null , start : (agentId , threadId ) => options .compactBeforeCacheExpiry ?.(agentId , threadId ) , delayMs : options .cacheExpiryDelayMs , enabled : options .cacheExpiryEnabled , } ) ;} get runTimeoutMs () : number {return this .#runTimeoutMs;} snapshot () : n0 .AgentContextState [] {return this .#store .list () .flatMap ((agent ) => {const session = agent .threadId ?this .#store .database .activeProviderSession (agent .threadId , agent .provider ) : null ;if (!session || !agent .threadId ) return [] ;const display = this .#display .get (session .externalSessionId ) ?? (this .#compactsMainChatOnRequest(agent , session .externalSessionId ) ?UNKNOWN_CONTEXT : null ) ;return display ?[{agentId : agent .id , threadId : agent .threadId , ...display } ] : [] ;} ) ;} threadSnapshot (threads : Array <{id : string ;threadId : string } >) : n0 .AgentContextState [] {const agents = new Map (this .#store .list () .map ((agent ) => [agent .id , agent ] ) ) ;const displayEmpty = this .#display .size === 0;const rows = threads .map (({id : agentId , threadId } ) => {const agent = agents .get (agentId ) ;const offersCompaction = agent !== undefined && this .#compactsTaskOnRequest(agent ) ;const session = agent ?this .#store .database .activeProviderSession (threadId , agent .provider ) : null ;const display = session ?(this .#display .get (session .externalSessionId ) ?? (offersCompaction ?UNKNOWN_CONTEXT : null ) ) : null ;const flags = {agentFound : agent !== undefined , offersCompaction , displayFound : display !== null ,
handoffUsage : agent !== undefined && display ?.usage !== undefined && this .#providers .clientForAgent (agent ) ?.contextCompaction === "handoff", } ;return {agentId , threadId , display , flags } ;} ) ;const plan = nativeOps .operations .threadSnapshotFilterNative ({displayEmpty , entries : rows .map (({flags } ) => flags ) , } ) ;const include = Array .isArray (plan ?.include ) ?plan .include : undefined ;const handoff = Array .isArray (plan ?.handoffUsage ) ?plan .handoffUsage : undefined ;return rows .flatMap (({agentId , threadId , display , flags } , index ) => {if (!display || (include && include [index ] !== true ) ) return [] ;const hideThreshold = handoff ?handoff [index ] === true : flags .handoffUsage ;const usage = display .usage && hideThreshold ?{...display .usage , autoCompactAt : null } : display .usage ;return [{agentId , threadId , usage , compaction : display .compaction } ] ;} ) .slice (0, Math .max (agents .size , AGENT_LIST_LIMIT_WITHOUT_LARGE_LISTS ) * INPUT_LIMITS .agentTasks ) ;} #compactsMainChatOnRequest(agent : n0 .AgentSummary , externalThreadId : string ) : boolean {const mode = this .#compactionMode(agent ) ;return compactsOnRequest (mode ) && (mode !== "handoff" || this .#rotatesSession(agent .id , externalThreadId ) ) ;} #compactsTaskOnRequest(agent : n0 .AgentSummary ) : boolean {const mode = this .#compactionMode(agent ) ;return compactsOnRequest (mode ) && mode !== "handoff";} observeUsage (threadId : string , usedTokens : number , windowTokens : number , nativeManaged : boolean , autoCompactAt : number |null , estimated = false , categories ?: n0 .AgentContextCategoryUsage [] , ) : void {if (!Number .isFinite (usedTokens ) || usedTokens <0 || !Number .isFinite (windowTokens ) || windowTokens <= 0) return ;const display = this .#display .get (threadId ) ?? {usage : null , compaction : null } ;const previous = display .usage ;display .usage = {usedTokens , windowTokens , nativeManaged , autoCompactAt , estimated , ...(categories ?{categories } : {} ) , } ;if (display .compaction ?.status === "running") this .#usageWhileCompacting .set (threadId , display .usage ) ;const after = display .compaction ?.status === "completed" && this .#awaitingPostDelete(threadId ) ;if (after && display .compaction ) display .compaction .afterTokens = usedTokens ;if (after ) this .#sendPendingReport(threadId , usedTokens ) ;this .#display .set (threadId , display ) ;if (after || JSON .stringify (previous ) !== JSON .stringify (display .usage ) ) this .#scheduleUsageChange() ;} #scheduleUsageChange() : void {if (this .#isStopping() ) return ;this .#usageTimer ??=setTimeout (() => {this .#usageTimer = null ;this .#changed() ;} , USAGE_CHANGE_DELAY_MS ) ;} #emitChanged() : void {if (this .#usageTimer) clearTimeout (this .#usageTimer) ;this .#usageTimer = null ;this .#changed() ;} observeCompaction (threadId : string , status : "running"|"completed"|"failed", tokenComparison : "context"|"none" = "context", ) : void {const display = this .#display .get (threadId ) ?? {usage : null , compaction : null } ;if (status === "running" && display .compaction ?.status === "running") return ;if (status !== "completed") this .#usageWhileCompacting .delete (threadId ) ;const previous = status === "running"?display .compaction ?.status === "running"?display .compaction : null : display .compaction ;const startedAt = previous ?previous .startedAt : Date .now () ;if ((status === "running" || previous ?.status !== "running") && !this .#triggers .has (threadId ) ) this .#triggers .set (threadId , {trigger : "provider", startedAt : status === "running"?Date .now () : null } ) ;const expectedMs = this .#duration(threadId ) ;const reason = previous ?previous .reason : this .#reasons .get (threadId ) ;const compaction : NonNullable <typeof display .compaction > = {id : previous ?previous .id : randomUUID () , startedAt , status , ...(expectedMs === undefined ?{} : {expectedMs } ) , ...(reason === undefined ?{} : {reason } ) , ...(previous ?? {} ) , } ;compaction .status = status ;display .compaction = compaction ;const before = previous ?previous .beforeTokens : display .usage ?.usedTokens ;if (tokenComparison === "none") {delete compaction .beforeTokens ;delete compaction .afterTokens ;} else if (before !== undefined ) compaction .beforeTokens = before ;this .#awaitingPostDelete(threadId ) ;if (tokenComparison === "context" && status === "running") this .#estimatingAdd(threadId ) ;else this .#estimatingDelete(threadId ) ;if (tokenComparison === "context" && status === "completed" && compaction .afterTokens === undefined ) this .#awaitingPostAdd(threadId ) ;if (status === "completed" && previous ?.status === "running") this .#setDuration(threadId , Math .max (1, Date .now () - startedAt ) ) ;if (status !== "running") this .#finishReport(threadId , compaction , display .usage ?.windowTokens ?? null ) ;this .#display .set (threadId , display ) ;this .#emitChanged() ;if (status === "completed") this .#compacted(threadId ) ;} contextUsage (threadId : string ) : ContextUsageAtTurnEnd |null {const usage = this .#display .get (threadId ) ?.usage ;return usage && !usage .estimated ?{contextTokens : usage .usedTokens , contextWindowTokens : usage .windowTokens } : null ;} #finishReport(threadId : string , compaction : NonNullable <n0 .AgentContextState ["compaction"] >, windowTokens : number |null , ) : void {const started = this .#triggers .get (threadId ) ;this .#triggers .delete (threadId ) ;if (!started || compaction .status === "running") return ;this .#sendPendingReport(threadId , null ) ;const report : ContextCompactionReport = {trigger : started .trigger , status : compaction .status , beforeTokens : compaction .beforeTokens ?? null , afterTokens : compaction .afterTokens ?? null , windowTokens , durationMs : started .startedAt === null ?null : Math .max (0, Date .now () - started .startedAt ) , } ;if (this .#awaitingPostHas(threadId ) ) this .#pendingReports .set (threadId , report ) ;
else this .#reported(threadId , report ) ;} #sendPendingReport(threadId : string , afterTokens : number |null ) : void {const report = this .#pendingReports .get (threadId ) ;if (!report ) return ;this .#pendingReports .delete (threadId ) ;this .#reported(threadId , afterTokens === null ?report : {...report , afterTokens } ) ;} abandonCompaction (threadId : string ) : void {if (this .#display .get (threadId ) ?.compaction ?.status === "running") this .observeCompaction (threadId , "failed") ;} beginTurn (threadId : string ) : void {this .#sendPendingReport(threadId , null ) ;this .#awaitingPostDelete(threadId ) ;this .#cacheExpiry .cancel (threadId ) ;} threadIdle (agentId : string , threadId : string , client : AgentClient ) : void {if (!compactsInSession (client ) || this .#compacting .has (threadId ) ) return ;this .#cacheExpiry .idle (agentId , threadId , client .promptCacheTtlMs ?.(threadId ) ?? null ) ;} requested (threadId : string ) : boolean {return this .#compacting .has (threadId ) ;} mayDrain (agentId : string ) : boolean {return this .heldThreads (agentId ) .length === 0;} heldThreads (agentId : string ) : string [] {const held = new Set <string >() ;for (const [threadId , compaction ] of this .#compacting) if (compaction .agentId === agentId ) held .add (threadId ) ;for (const [threadId , hold ] of this .#refusals) if (hold .agentId === agentId ) held .add (threadId ) ;return [...held ] ;} autoCompactAt (provider : AgentClient ["provider"] , contextWindow : number ) : number {const size = this .#compactionSize(provider ) ;return requireNative (nativeOps .autoCompactShareNative ({size , contextWindow , threshold : CONTEXT_COMPACTION_THRESHOLD } ) , ) ;}
  updateBudget(threadId: string, params: unknown, agentId?: string, provider?: AgentClient["provider"]): void {
    const usage = getRecord(params, "tokenUsage");
    const last = getRecord(usage, "last");
    const usedTokens = finiteNumberOrNull(last?.totalTokens);
    const contextWindow = finiteNumberOrNull(usage?.modelContextWindow);
    if (usedTokens === null || usedTokens < 0 || contextWindow === null || contextWindow <= 0) return;
    if (this.#estimatingHas(threadId)) return;
    const budget = this.#budgets.get(threadId) ?? unknownBudget();
    const result = advance(budget, {
      kind: "usage",
      usedTokens,
      contextWindow,
      size: provider ? this.#compactionSize(provider) : null,
      awaitingPost: budget.awaitingUsage || this.#awaitingPostHas(threadId),
    });
    this.#budgets.set(threadId, budget);
    if (result.percent !== null) {
      logger.warn("A compaction left the session almost full.", {
        usedPercent: result.percent,
        contextWindow,
        compactionWindow: budget.compactionWindow,
        ineffectiveCompactions: budget.ineffectiveCompactions,
      });
      if (result.notify)
        this.#emitError(
          "context_compaction_ineffective",
          sourceText("error.backend.contextCompactionIneffective", { percent: String(result.percent) }),
          agentId,
        );
    }
  }
  retrying(threadId: string): boolean {
    const budget = this.#budgets.get(threadId);
    return budget !== undefined && advance(budget, { kind: "retry" }).allowed;
  }
  expectInput(threadId: string, characters: number): void {
    const budget = this.#budgets.get(threadId);
    if (!budget) return;
    const { percent, estimatedPercent } = advance(budget, { kind: "input", characters });
    if (estimatedPercent !== null)
      logger.info("The next input fills the session, so it compacts first.", {
        usedPercent: percent,
        estimatedPercent,
        compactionWindow: budget.compactionWindow,
      });
  }
  repeatsCompaction(threadId: string): boolean {
    const budget = this.#budgets.get(threadId);
    if (!budget) return false;
    const result = advance(budget, { kind: "repeat" });
    if (result.percent !== null)
      logger.warn("The provider compacted again with no growth since the last compaction.", {
        usedPercent: result.percent,
        repeatedCompactions: budget.repeatedCompactions,
      });
    return result.allowed;
  }
  usedPercent (threadId : string ) : number |null {const budget = this .#budgets .get (threadId ) ;return budget && budget .contextWindow >1 ?Math .round ((budget .usedTokens / budget .contextWindow ) * 100) : null ;}
  #countFailure(threadId: string, agentId: string): void {
    const budget = this.#budgets.get(threadId);
    if (!budget) return;
    const { notify } = advance(budget, { kind: "failure" });
    logger.warn("A compaction failed.", { failedCompactions: budget.failedCompactions });
    if (notify)
      this.#emitError("context_compaction_stopped", sourceText("error.backend.contextCompactionStopped"), agentId);
  }
  contextInputCharacters (threadId : string ) : number {const budget = this .#budgets .get (threadId ) ;return budget && budget .contextWindow >1 ?Math .min (120_000, Math .floor (budget .contextWindow * 2) ) : 120_000;}
  reserve(
    agentId: string,
    threadId: string,
    manual = false,
    turnId: string | null = null,
    reason?: n0.AgentContextCompactionReason,
  ): boolean {
    const agent = this.#store.list().find((candidate) => candidate.id === agentId);
    const client = agent ? this.#providers.clientForAgent(agent) : null;
    if (!agent || !client || !compactsWhenAsked(client, reason)) return false;
    if (client.contextCompaction === "handoff" && !this.#rotatesSession(agentId, threadId)) return false;
    const budget = this.#budgets.get(threadId) ?? (manual ? unknownBudget() : undefined);
    if (!budget || this.#compacting.has(threadId) || !advance(budget, { kind: "reserve", manual }).allowed)
      return false;
    this.#budgets.set(threadId, budget);
    this.#compacting.set(threadId, { agentId, client: null, turnId });
    if (reason) this.#reasons.set(threadId, reason);
    this.#triggers.set(threadId, {
      trigger: reason === "cacheExpiry" ? "cache_expiry" : manual ? "manual" : "size_limit",
      startedAt: Date.now(),
    });
    this.observeCompaction(threadId, "running");
    return true;
  }
  dropReservation (agentId : string , threadId : string , turnId : string ) : void {const compaction = this .#compacting .get (threadId ) ;if (compaction ?.turnId === turnId && compaction .agentId === agentId ) this .#abandon(agentId , threadId ) ;} readonly request = Effect .fn ("ContextCompaction.request") (function * (this : ContextCompaction , agentId : string , threadId : string , ) {const reservation = this .#compacting .get (threadId ) ;if (reservation ) reservation .turnId = null ;const budget = this .#budgets .get (threadId ) ;const agent = this .#store .list () .find ((candidate ) => candidate .id === agentId ) ;const client = agent ?this .#providers .clientForAgent (agent ) : null ;if (budget ?.phase !== "requested" || !agent || !client || !compactsWhenAsked (client , this .#reasons .get (threadId ) ) || !this .#providers .isReady () ) {if (budget ?.phase === "requested") this .observeCompaction (threadId , "failed") ;this .#release(agentId , threadId ) ;return ;} if (client .contextCompaction === "handoff") {yield * this .#rotate(agentId , threadId , client ) ;return ;} const hold : CompactionHold = {agentId , client , turnId : null } ;this .#compacting .set (threadId , hold ) ;const runsInRequest = client .contextCompaction === "request";yield * this .#loadSession(agentId , client , threadId ) .pipe (Effect .flatMap ((loaded ) => {if (this .#compacting .get (threadId ) !== hold || this .#budgets .get (threadId ) !== budget ) return Effect .succeed (false ) ;if (!loaded ) {advance(budget, { kind: "rememberUsage" });this .observeCompaction (threadId , "failed") ;this .#release(agentId , threadId ) ;this .#scheduleDrain(agentId ) ;return Effect .succeed (false ) ;} this .#armDeadline(agentId , threadId , client ,
runsInRequest ?this .#runTimeoutMs: this .#timeoutMs) ;return client .request ("thread/compact/start", runsInRequest ?{threadId , cwd : agent .workspacePath } : {threadId } , decodeRecordResponse , runsInRequest ?this .#runTimeoutMs: undefined , ) .pipe (Effect .as (true ) ) ;} ) , ) .pipe (toContextCompactionFailed ) .pipe (Effect .tap ((started ) => Effect .sync (() => {if (started && client .contextCompaction === "request" && budget .phase === "requested") {this .markCompacted (threadId ) ;this .finish (agentId , threadId , "completed") ;this .#replayUsageWhileCompacting(threadId ) ;} } ) , ) , Effect .catch ((failure ) => Effect .sync (() => {if (budget .phase === "running" || budget .phase === "stopping") return ;const current = this .#compacting .get (threadId ) ;if (current && current !== hold ) return ;advance(budget, { kind: "rememberUsage" });this .#emitError("context_compaction_failed", failure .cause , agentId ) ;if (budget .phase === "requested") this .#countFailure(threadId , agentId ) ;this .observeCompaction (threadId , "failed") ;this .#release(agentId , threadId ) ;this .#scheduleDrain(agentId ) ;} ) , ) , Effect .onInterrupt (() => Effect .sync (() => {this .observeCompaction (threadId , "failed") ;this .#release(agentId , threadId ) ;this .#scheduleDrain(agentId ) ;} ) , ) , ) ;} ) ;
  #replayUsageWhileCompacting(threadId : string ) : void {const usage = this .#usageWhileCompacting .get (threadId ) ;this .#usageWhileCompacting .delete (threadId ) ;if (!usage ) return ;this .observeUsage (threadId , usage .usedTokens , usage .windowTokens , usage .nativeManaged , usage .autoCompactAt , usage .estimated , usage .categories , ) ;}
  claimTurn(agentId: string, threadId: string, turnId: string): boolean {
    const budget = this.#budgets.get(threadId);
    const hold = this.#compacting.get(threadId);
    if (!budget || hold?.agentId !== agentId || !advance(budget, { kind: "claim", turnId }).allowed) return false;
    if (hold.client) this.#armDeadline(agentId, threadId, hold.client, this.#runTimeoutMs);
    return true;
  }
  isCompactionTurn (threadId : string , turnId : string ) : boolean {return this .#budgets .get (threadId ) ?.compactionTurnId === turnId ;} providerRetried (agentId : string , threadId : string , turnId : string ) : boolean {const hold = this .#compacting .get (threadId ) ;const state = {isCompactionTurn : this .isCompactionTurn (threadId , turnId ) , budgetPhase : this .#budgets .get (threadId ) ?.phase ?? null , holdAgentMatches : hold ?.agentId === agentId , holdClientPresent : Boolean (hold ?.client ) , alreadyRetried : this .#retriedHas(threadId ) , } ;const plan = nativeOps .operations .providerRetriedDecisionNative (state ) ;if (plan ?plan .code === "notCompactionTurn": !state .isCompactionTurn ) return false ;if (!hold ?.client || (plan ?plan .code === "alreadyRetrying": state .budgetPhase !== "running" || !state .holdAgentMatches || state .alreadyRetried ) ) return true ;this .#addRetried(threadId ) ;const deadline = this .#deadline(threadId ) ;if (deadline === undefined || deadline - Date .now () >this .#retryTimeoutMs) this .#armDeadline(agentId , threadId , hold .client , this .#retryTimeoutMs) ;this .#emitError("context_compaction_retrying", sourceText ("error.backend.contextCompactionRetrying") , agentId , {provider : hold .client .provider , turnId , severity : "warning", } ) ;return true ;}
  markCompacted(threadId: string): void {
    const budget = this.#budgets.get(threadId);
    if (budget) advance(budget, { kind: "markCompacted" });
  }
  finish(agentId: string, threadId: string, status: string): void {
    const budget = this.#budgets.get(threadId);
    const completed = status === "completed";
    if (budget && advance(budget, { kind: "finish", completed }).notify) {
      logger.warn("A compaction turn did not complete.", { status });
      this.#emitError("context_compaction_failed", sourceText("error.backend.contextCompactionFailed"), agentId);
      this.#countFailure(threadId, agentId);
    }
    this.observeCompaction(threadId, completed ? "completed" : "failed");
    this.#release(agentId, threadId);
    this.#scheduleDrain(agentId);
  }
  forgetThread (threadId : string ) : void {this .#budgets .delete (threadId ) ;const displayed = this .#display .delete (threadId ) ;this .#deleteDuration(threadId ) ;this .#awaitingPostDelete(threadId ) ;this .#usageWhileCompacting .delete (threadId ) ;this .#estimatingDelete(threadId ) ;this .#deleteRetried(threadId ) ;this .#cacheExpiry .cancel (threadId ) ;if (displayed ) this .#emitChanged() ;this .#clearTimer(threadId ) ;} endThread (threadId : string ) : void {const compaction = this .#compacting .get (threadId ) ;this .#compacting .delete (threadId ) ;this .forgetThread (threadId ) ;this .#endRefusal(threadId ) ;if (compaction ) this .#scheduleDrain(compaction .agentId ) ;} forgetAgent (agentId : string ) : void {this .#cacheExpiry .forgetAgent (agentId ) ;for (const [threadId , compaction ] of this .#compacting) if (compaction .agentId === agentId ) this .#compacting .delete (threadId ) ;for (const [threadId , hold ] of this .#refusals) if (hold .agentId === agentId ) this .#endRefusal(threadId , false ) ;} holdForRefusal (agentId : string , threadId : string , client : AgentClient ) : void {this .#endRefusal(threadId , false ) ;const timer = setTimeout (() => this .#endRefusal(threadId ) , this .#graceMs) ;timer .unref ?.() ;this .#refusals .set (threadId , {agentId , client , timer } ) ;} threadTurnEnded (threadId : string ) : void {this .#endRefusal(threadId ) ;} clientEnded (client : AgentClient ) : void {for (const [threadId , compaction ] of this .#compacting) {if (compaction .client !== client ) continue ;this .observeCompaction (threadId , "failed") ;
this .#release(compaction .agentId , threadId ) ;this .#scheduleDrain(compaction .agentId ) ;} for (const [threadId , hold ] of this .#refusals) if (hold .client === client ) this .#endRefusal(threadId ) ;} dispose () : void {this .#cacheExpiry .dispose () ;this .#reasons .clear () ;this .#triggers .clear () ;this .#pendingReports .clear () ;const nativeDispose = nativeOps .operations .disposeTimerNative ({timerPresent : Boolean (this .#usageTimer) } ) ;if (this .#usageTimer && (!nativeDispose || nativeDispose .clearTimer === true ) ) clearTimeout (this .#usageTimer) ;this .#usageTimer = null ;for (const timer of this .#timers .values () ) clearTimeout (timer ) ;this .#timers .clear () ;this .#clearDeadlines() ;this .#clearRetried() ;this .#compacting .clear () ;for (const hold of this .#refusals .values () ) clearTimeout (hold .timer ) ;this .#refusals .clear () ;this .#budgets .clear () ;this .#display .clear () ;this .#clearDurations() ;this .#awaitingPostClear() ;this .#usageWhileCompacting .clear () ;this .#estimatingClear() ;} #stop(agentId : string , threadId : string , client : AgentClient , turnId : string ) : void {const budget = this .#budgets .get (threadId ) ;if (!budget ) return ;const timer = setTimeout (() => this .#abandon(agentId , threadId ) , this .#graceMs) ;timer .unref ?.() ;this .#timers .set (threadId , timer ) ;Effect .runFork (client .request ("turn/interrupt", {threadId , turnId } , decodeRecordResponse ) .pipe (Effect .catch (() => Effect .sync (() => {const current = this .#budgets .get (threadId ) === budget ;if (current && budget .phase === "stopping" && budget .compactionTurnId === turnId ) this .#abandon(agentId , threadId ) ;} ) , ) , ) , ) ;} readonly #rotate = Effect .fn ("ContextCompaction.rotate") (function * (this : ContextCompaction , agentId : string , threadId : string , client : AgentClient , ) {const compaction = this .#display .get (threadId ) ?.compaction ;const compactedTokens = this .#budgets .get (threadId ) ?.usedTokens ?? null ;const next = yield * this .#rotateSession(agentId , client , threadId ) .pipe (Effect .catch ((failure ) => Effect .sync (() => {this .#emitError("context_compaction_failed", failure .cause , agentId ) ;this .#countFailure(threadId , agentId ) ;return undefined ;} ) , ) , ) ;if (next && compaction ) {const beforeTokens = compaction .beforeTokens ?? compactedTokens ?? undefined ;const windowTokens = this .#display .get (threadId ) ?.usage ?.windowTokens ?? null ;this .#finishReport(threadId , {...compaction , status : "completed", ...(beforeTokens === undefined ?{} : {beforeTokens } ) } , windowTokens , ) ;const {id , startedAt , expectedMs } = compaction ;this .#display .set (next , {usage : null , compaction : {id , startedAt , status : "completed", ...(expectedMs === undefined ?{} : {expectedMs } ) } , } ) ;}
    if (next) {
      const nextBudget = { ...(this.#budgets.get(threadId) ?? unknownBudget()) };
      advance(nextBudget, { kind: "handoff", compactedTokens });
      this.#budgets.set(next, nextBudget);
    }
    const budget = this .#budgets .get (threadId ) ;if (budget ) {advance(budget, { kind: "rememberUsage" });this .observeCompaction (threadId , "failed") ;} this .#release(agentId , threadId ) ;this .#emitChanged() ;this .#scheduleDrain(agentId ) ;} ) ;
  #armDeadline(agentId: string, threadId: string, client: AgentClient, ms: number): void {
    this.#clearTimer(threadId);
    const timer = setTimeout(() => {
      this.#emitError("context_compaction_timeout", sourceText("error.backend.contextCompactionTimedOut"), agentId);
      this.#countFailure(threadId, agentId);
      const budget = this.#budgets.get(threadId);
      if (budget && advance(budget, { kind: "timeout" }).allowed && budget.compactionTurnId)
        this.#stop(agentId, threadId, client, budget.compactionTurnId);
      else this.#abandon(agentId, threadId);
    }, ms);
    timer.unref?.();
    this.#timers.set(threadId, timer);
    this.#setDeadline(threadId, Date.now() + ms);
  }
  #abandon(agentId : string , threadId : string ) : void {this .observeCompaction (threadId , "failed") ;this .#release(agentId , threadId ) ;this .#scheduleDrain(agentId ) ;} #endRefusal(threadId : string , drain = true ) : void {const hold = this .#refusals .get (threadId ) ;if (!hold ) return ;clearTimeout (hold .timer ) ;this .#refusals .delete (threadId ) ;if (drain ) this .#scheduleDrain(hold .agentId ) ;}
  #release(agentId: string, threadId: string): void {
    this.#clearTimer(threadId);
    this.#deleteRetried(threadId);
    this.#reasons.delete(threadId);
    const budget = this.#budgets.get(threadId);
    if (budget) advance(budget, { kind: "release" });
    if (this.#compacting.get(threadId)?.agentId === agentId) this.#compacting.delete(threadId);
  }
  #clearTimer(threadId : string ) : void {const timer = this .#timers .get (threadId ) ;if (timer ) clearTimeout (timer ) ;this .#timers .delete (threadId ) ;this .#deleteDeadline(threadId ) ;}
}
class ContextCompactionFailed extends Schema .TaggedError <ContextCompactionFailed >() ("ContextCompactionFailed", {cause : Schema .Defect () , } ) {} const {rewrap : toContextCompactionFailed } = causeHelpers (ContextCompactionFailed ) ;
