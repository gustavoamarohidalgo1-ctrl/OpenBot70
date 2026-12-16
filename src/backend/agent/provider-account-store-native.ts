// biome-ignore-all format assist/source/organizeImports: compact token layout
import type {
  AccountProviderNative,
  ProviderAccountPoolNative,
  ProviderAccountsFileNative,
} from "./provider-account-store-native-types";
export type {
  AccountProviderNative,
  ProviderAccountFileNativeAccount,
  ProviderAccountPoolNative,
  ProviderAccountsFileNative,
} from "./provider-account-store-native-types";
import { AGENT_PROVIDERS } from "@openbot/contracts/agent-providers";
import { MAX_PROVIDER_ACCOUNTS, PROVIDER_ACCOUNT_LABEL_MAX_LENGTH } from "@openbot/contracts/ipc";
import { finiteNumbers } from "../native-guards";
import { nativeDocument, nativeLibrary } from "../native-request";

const ACCOUNT_PROVIDERS: readonly AccountProviderNative[] = AGENT_PROVIDERS.filter(
  (provider): provider is AccountProviderNative => provider !== "acp",
);
const POOL_STRATEGY_MAX_LENGTH = 64;
const callNative = nativeLibrary("agent/provider-account-store");

export function decodeProviderAccountsFileNative(value: unknown): ProviderAccountsFileNative | undefined {
  if (!finiteNumbers(value)) return undefined;
  const result = callNative({
    op: "decodeFile",
    value,
    providers: ACCOUNT_PROVIDERS,
    labelMax: PROVIDER_ACCOUNT_LABEL_MAX_LENGTH,
    poolMax: MAX_PROVIDER_ACCOUNTS,
    strategyMax: POOL_STRATEGY_MAX_LENGTH,
  });
  if (!result) return undefined;
  return nativeDocument<{ file: ProviderAccountsFileNative }>("object", JSON.stringify(result))?.file;
}

export function withoutPoolAccountNative(
  pools: Readonly<Record<string, ProviderAccountPoolNative>>,
  accountId: string,
): Readonly<Record<string, ProviderAccountPoolNative>> | undefined {
  const result = callNative({ op: "withoutPoolAccount", pools, accountId });
  if (!result) return undefined;
  return nativeDocument<{ pools: Readonly<Record<string, ProviderAccountPoolNative>> }>(
    "object",
    JSON.stringify(result),
  )?.pools;
}
