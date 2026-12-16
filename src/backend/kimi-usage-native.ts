// biome-ignore-all format assist/source/organizeImports: compact token layout
import type { DecodedKimiToken, KimiUsageRequest, ManagedKimiProvider } from "./kimi-usage-native-types";
export type { DecodedKimiToken, ManagedKimiProvider } from "./kimi-usage-native-types";
import { nativeDocument, nativeStringFilter } from "./native-request";
import type { AccountRateLimitsReadResult } from "./protocol";

const callKimiUsage = nativeStringFilter("openbot_native_kimi_usage_v1");
const disabled = (): boolean => process.env.OPENBOT_KIMI_USAGE_DISABLED === "1";

function callNative<T>(request: KimiUsageRequest): T | undefined {
  if (disabled()) return undefined;
  return nativeDocument<T>("object", callKimiUsage(JSON.stringify(request)));
}

export function managedProviderNative(config: string): ManagedKimiProvider | undefined {
  return callNative<ManagedKimiProvider>({ op: "managedProvider", config });
}

export function apiUrlNative(baseUrl: string): string | null | undefined {
  return callNative<{ apiUrl: string | null }>({ op: "apiUrl", baseUrl })?.apiUrl;
}

export function kimiRateLimitsNative(value: unknown): AccountRateLimitsReadResult | undefined {
  return callNative<{ result: AccountRateLimitsReadResult }>({ op: "rateLimits", value })?.result;
}

export function decodeKimiTokenNative(text: string): DecodedKimiToken | null | undefined {
  return callNative<{ token: DecodedKimiToken | null }>({ op: "decodeToken", text })?.token;
}

export function kimiHomeDirectoryNative(
  python: boolean,
  shareDir: string | undefined,
  codeHome: string | undefined,
  home: string,
): string | undefined {
  if (process.platform === "win32") return undefined;
  return callNative<{ homeDir: string }>({
    op: "homeDirectory",
    shareDir: shareDir ?? null,
    codeHome: codeHome ?? null,
    home,
    python,
  })?.homeDir;
}

export function joinPathNative(base: string, parts: readonly string[]): string | undefined {
  return callNative<{ path: string }>({ op: "joinPath", base, parts })?.path;
}

export function credentialNameNative(key: string): string | null | undefined {
  return callNative<{ name: string | null }>({ op: "credentialName", key })?.name;
}

export function kimiTokenHashNative(signIn: { accessToken: string; refreshToken: string | null }): string | undefined {
  return callNative<{ value: string }>({
    op: "tokenHash",
    accessToken: signIn.accessToken,
    refreshToken: signIn.refreshToken,
  })?.value;
}
