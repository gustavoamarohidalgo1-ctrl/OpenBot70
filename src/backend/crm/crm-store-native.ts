// biome-ignore-all format assist/source/organizeImports: compact token layout
import { resolve } from "node:path";
import type * as n0 from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { createNativeRequest, nativeLibrary } from "../native-request";
import type { CrmCustomerRecord, CrmErrorKey } from "./crm-store-types";
const callNative = nativeLibrary("crm/crm-store", () => resolve(__dirname, "../../native/target/release"));
const callUtf8 = createNativeRequest("openbot_crm_dates", "utf8_fixed", () => resolve(__dirname, "../../native/target/release"));
function customerTextNative(fields: DynamicRecord): DynamicRecord | undefined { return callNative.select("record", { op: "customerText", fields }, "value"); }
function cursorKeyNative(cursor: string): string | unknown[] | undefined { return callNative.select("textOrArray", { op: "cursorKey", cursor }, "value"); }
function decodeDetailsNative(value: DynamicRecord): DynamicRecord | undefined { return callNative.select("record", { op: "decodeDetails", value }, "value"); }
function jsonArrayNative(text: string, key: string): string | unknown[] | undefined { return callNative.select("textOrArray", { op: "jsonArray", text, key }, "value"); }
function knownErrorKeyNative(key: string): boolean | undefined { return callNative.select("boolean", { op: "knownErrorKey", key }, "value"); }
function sourceOwnsNative(input: { kind: string; planSourcePresent: boolean; paymentSourcePresent: boolean; anyPaymentSourcePresent: boolean; linkedChange: boolean }): boolean | undefined { return callNative.select("boolean", { op: "sourceOwns", ...input }, "value"); }
function crmLocalDateNative(year: number, month: number, day: number): string | undefined { if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined; return callNative.select("text", { op: "localDate", year, month, day }, "text"); }
function crmAddMonthsNative(date: string, months: number): string | null | undefined { if (typeof date !== "string" || !Number.isInteger(months)) return undefined; return callNative.select("nullableText", { op: "addMonths", date, months }, "text"); }
export const operations = { customerTextNative, cursorKeyNative, decodeDetailsNative, jsonArrayNative, knownErrorKeyNative, sourceOwnsNative, crmLocalDateNative, crmAddMonthsNative };
export function crmEncodeCursorJsonNative(key: readonly [string, string | number]): string | undefined { if (!Array.isArray(key) || key.length !== 2) return undefined; if (typeof key[0] !== "string") return undefined; if (typeof key[1] !== "string" && typeof key[1] !== "number") return undefined; if (typeof key[1] === "number" && !Number.isFinite(key[1])) return undefined; return callNative.select("text", { op: "encodeCursor", key }, "json"); }
export type CrmCountSqlName = "plansByCustomer" | "paymentsByCustomer" | "openPlanPayments" | "tags" | "statuses";
export const crmCustomerColumnsNative = (): string | undefined => callNative.select("text", { op: "customerColumns" }, "text");
export const crmPaymentSelectNative = (): string | undefined => callNative.select("text", { op: "paymentSelect" }, "text");
export const crmPlanSourceKindNative = (): string | undefined => callNative.select("text", { op: "planSourceKind", alias: "p" }, "text");
export const crmCountSqlNative = (name: CrmCountSqlName): string | undefined => callNative.select("text", { op: "countSql", name }, "text");
export const crmLinkedChangeNative = (customer: CrmCustomerRecord, patch: n0.CrmCustomerPatch): boolean | undefined => callUtf8.select("boolean", { op: "linkedChange", customer, patch }, "value");
export const crmProposalRefusalNative = (agentPending: number, totalPending: number): CrmErrorKey | null | undefined => { const value = callUtf8.select("record", { op: "proposalRefusal", agentPending, totalPending }); return value ? (value.error as CrmErrorKey | null) : undefined; };
export interface CrmPaymentsPageQuery { readonly open: boolean; readonly where: string; readonly order: string; readonly parameters: readonly (string | number)[]; }
export type CrmPaymentsPageResult = CrmPaymentsPageQuery | { readonly error: "error.crm.badCursor" };
export const crmPaymentsPageNative = (state: string, customerId: string | null, after: string | null): CrmPaymentsPageResult | undefined => callUtf8.select("record", { op: "paymentsPage", state, customerId, after }) as CrmPaymentsPageResult | undefined;
export interface CrmActivityPageQuery { readonly where: string; readonly parameters: readonly (string | number)[]; readonly pageSize: number; readonly limit: number; }
export type CrmActivityPageResult = CrmActivityPageQuery | { readonly error: "error.crm.badCursor" };
export const crmActivityPageNative = (customerId: string, after: string | null): CrmActivityPageResult | undefined => callUtf8.select("record", { op: "activityPage", customerId, after }) as CrmActivityPageResult | undefined;
export interface CrmNumberCursor { readonly key: string; readonly number: number; }
export const crmNumberCursorNative = (cursor: string): CrmNumberCursor | "error.crm.badCursor" | undefined => { const value = callUtf8.select("record", { op: "numberCursor", cursor }); if (!value) return undefined; if (value.error === "error.crm.badCursor") return "error.crm.badCursor"; return typeof value.key === "string" && typeof value.number === "number" ? { key: value.key, number: value.number } : undefined; };
export const crmNextPlanDueOnNative = (every: n0.CrmEvery, startsOn: string, endsOn: string | null, lastDueOn: string | null): string | null | undefined => callUtf8.select("nullableText", { op: "nextPlanDueOn", every, startsOn, endsOn, lastDueOn }, "value");
export interface CrmPlanPayment { customerId: string; planId: string | null; label: string; amountMinor: number; dueOn: string; paidAt: string | null; method: n0.CrmMethod | null; }
export type CrmPlanAction = | { kind: "allocateId"; into: string } | { kind: "nextNumber"; name: "customer" | "payment"; into: string } | { kind: "mutation"; name: string; fragments: string[]; args: unknown[]; changesInto?: string } | { kind: "execMutation"; name: string } | { kind: "insertPayment"; payment: CrmPlanPayment; appendNumberTo?: string } | { kind: "record"; customerId: unknown; event: string; details: unknown } | { kind: "log"; customerId: unknown; event: string; details: unknown } | { kind: "nextPlanPayment"; planId: string; paidMethod: n0.CrmMethod | null };
export interface CrmWritePlan { readonly error?: CrmErrorKey; readonly actions: readonly CrmPlanAction[]; readonly vars?: Readonly<Record<string, unknown>>; readonly result?: unknown; }
export const crmPlanNative = (payload: Record<string, unknown>): CrmWritePlan | undefined => { const value = callUtf8.select("record", payload); return value ? (value as unknown as CrmWritePlan) : undefined; };
