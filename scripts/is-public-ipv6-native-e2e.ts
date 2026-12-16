import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isPublicIpv6Native } from "../src/backend/network-address-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "is-public-ipv6-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];
function check(name: string, pass: boolean, native: unknown): void {
  results.push({ name, pass, nativeUsed: native !== undefined });
}
check("public", isPublicIpv6Native("2606:4700:4700::1111") === true, isPublicIpv6Native("2606:4700:4700::1111"));
check("loopback", isPublicIpv6Native("::1") === false, isPublicIpv6Native("::1"));
check("unique-local", isPublicIpv6Native("fd00::1") === false, isPublicIpv6Native("fd00::1"));
check("mapped-public", isPublicIpv6Native("::ffff:8.8.8.8") === true, isPublicIpv6Native("::ffff:8.8.8.8"));
check("mapped-private", isPublicIpv6Native("::ffff:192.168.0.1") === false, isPublicIpv6Native("::ffff:192.168.0.1"));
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
  throw new Error(`${report.failed} is public ipv6 case(s) differ. See ${join(outDir, "report.json")}`);
}
