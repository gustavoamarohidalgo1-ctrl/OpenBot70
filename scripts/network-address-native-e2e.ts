import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isPublicAddress } from "../src/backend/network-address";
import { isPublicAddressNative } from "../src/backend/network-address-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "network-address-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

interface Case {
  readonly name: string;
  readonly address: string;
  readonly nativeExpected: boolean;
}

const cases: Case[] = [
  { name: "v4-public", address: "8.8.8.8", nativeExpected: true },
  { name: "v4-zero", address: "0.0.0.0", nativeExpected: true },
  { name: "v4-private-10", address: "10.0.0.1", nativeExpected: true },
  { name: "v4-loopback", address: "127.0.0.1", nativeExpected: true },
  { name: "v4-cgnat-low-edge", address: "100.63.0.1", nativeExpected: true },
  { name: "v4-cgnat-first", address: "100.64.0.1", nativeExpected: true },
  { name: "v4-cgnat-last", address: "100.127.0.1", nativeExpected: true },
  { name: "v4-cgnat-high-edge", address: "100.128.0.1", nativeExpected: true },
  { name: "v4-link-local", address: "169.254.1.1", nativeExpected: true },
  { name: "v4-172-below", address: "172.15.0.1", nativeExpected: true },
  { name: "v4-172-first", address: "172.16.0.1", nativeExpected: true },
  { name: "v4-172-last", address: "172.31.0.1", nativeExpected: true },
  { name: "v4-172-above", address: "172.32.0.1", nativeExpected: true },
  { name: "v4-private-192", address: "192.168.1.1", nativeExpected: true },
  { name: "v4-multicast", address: "224.0.0.1", nativeExpected: true },
  { name: "v4-broadcast", address: "255.255.255.255", nativeExpected: true },
  { name: "v4-just-below-multicast", address: "223.255.255.1", nativeExpected: true },
  { name: "v6-loopback", address: "::1", nativeExpected: true },
  { name: "v6-unspecified", address: "::", nativeExpected: true },
  { name: "v6-link-local", address: "fe80::1", nativeExpected: true },
  { name: "v6-link-local-edge", address: "febf::1", nativeExpected: true },
  { name: "v6-unique-local-fc", address: "fc00::1", nativeExpected: true },
  { name: "v6-unique-local-fd", address: "fd12:3456::1", nativeExpected: true },
  { name: "v6-multicast", address: "ff02::1", nativeExpected: true },
  { name: "v6-public", address: "2001:4860:4860::8888", nativeExpected: true },
  { name: "v6-documentation", address: "2001:DB8::1", nativeExpected: true },
  { name: "v6-mapped-public", address: "::ffff:8.8.8.8", nativeExpected: true },
  { name: "v6-mapped-private", address: "::ffff:10.0.0.1", nativeExpected: true },
  { name: "v6-nat64-public", address: "64:ff9b::8.8.8.8", nativeExpected: true },
  { name: "v6-nat64-local", address: "64:ff9b:1::1", nativeExpected: true },
  { name: "v6-nat64-nonzero-embedded", address: "64:ff9b::1:808:808", nativeExpected: true },
  { name: "v6-6to4-public", address: "2002:808:808::1", nativeExpected: true },
  { name: "v6-6to4-private", address: "2002:a00:1::1", nativeExpected: true },
  { name: "v6-short-zero", address: "0:0:0:0:0:0:0:1", nativeExpected: true },
  { name: "brackets-v6", address: "[::1]", nativeExpected: true },
  { name: "brackets-v4", address: "[8.8.8.8]", nativeExpected: true },
  { name: "zone-gated", address: "fe80::1%eth0", nativeExpected: false },
  { name: "invalid-octet", address: "999.1.1.1", nativeExpected: false },
  { name: "leading-zero-v4", address: "01.2.3.4", nativeExpected: false },
  { name: "short-v4", address: "1.2.3", nativeExpected: false },
  { name: "hostname", address: "example.com", nativeExpected: false },
  { name: "empty", address: "", nativeExpected: false },
  { name: "non-ascii", address: "café.example", nativeExpected: false },
];

const results: CaseResult[] = [];
for (const entry of cases) {
  process.env.OPENBOT_NETWORK_ADDRESS_DISABLED = "1";
  const expected = isPublicAddress(entry.address);
  delete process.env.OPENBOT_NETWORK_ADDRESS_DISABLED;
  const native = isPublicAddressNative(entry.address);
  const wired = isPublicAddress(entry.address);
  process.env.OPENBOT_NETWORK_ADDRESS_DISABLED = "1";
  const fallback = isPublicAddress(entry.address);
  delete process.env.OPENBOT_NETWORK_ADDRESS_DISABLED;
  const pass =
    wired === expected && fallback === expected && (entry.nativeExpected ? native === expected : native === undefined);
  results.push({ name: entry.name, pass, nativeUsed: native !== undefined });
}

const failed = results.filter((entry) => !entry.pass);
const report = {
  total: results.length,
  failed: failed.length,
  nativeUsed: results.filter((entry) => entry.nativeUsed).length,
  cases: results,
};
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(
  `${JSON.stringify({ total: report.total, failed: report.failed, nativeUsed: report.nativeUsed }, null, 2)}\n`,
);
if (report.failed > 0) {
  throw new Error(`${report.failed} network address case(s) differ. See ${join(outDir, "report.json")}`);
}
