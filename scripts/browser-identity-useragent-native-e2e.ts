import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BrowserHintSystem,
  browserClientHints,
  browserHighEntropyClientHints,
  browserRequestUserAgent,
  sessionBrowserUserAgent,
} from "../src/backend/browser-identity";
import {
  browserClientHintsNative,
  browserHighEntropyClientHintsNative,
  sessionBrowserUserAgentNative,
} from "../src/backend/browser-identity-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "browser-identity-useragent-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  process.env.OPENBOT_BROWSER_IDENTITY_DISABLED = "1";
  const expected = run();
  delete process.env.OPENBOT_BROWSER_IDENTITY_DISABLED;
  const native = run();
  process.env.OPENBOT_BROWSER_IDENTITY_DISABLED = "1";
  const fallback = run();
  delete process.env.OPENBOT_BROWSER_IDENTITY_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const sessionCases: readonly string[] = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36 Electron/34.0.0",
  "Mozilla/5.0 Chrome/136.123.456.27 Safari/537.36",
  "A OpenBot/1.0 B Electron/2.0 C",
  "Electron/9.9",
  "A  Electron/1.0",
  "(X11; Linux aarch64) Chrome/120.1.2",
  "Chrome/abc",
  "Chrome/12.",
  "Chrome/12.34.56 (X11; Linux foo;bar)",
  "no-change agent",
  "",
  "X\tElectron/1.0\nY OpenBot/2.0",
  "(X11; Linux x86_64; rv:1.0)",
];
for (const [index, userAgent] of sessionCases.entries()) {
  compare(`session-ua-${index}`, () => sessionBrowserUserAgent(userAgent));
}

const requestCases: Array<{ readonly url: string; readonly userAgent: string; readonly electronVersion: string }> = [
  {
    url: "https://accounts.google.com/signin",
    userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36 Electron/34.0.0",
    electronVersion: "34.0.0",
  },
  {
    url: "https://example.com/page",
    userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36",
    electronVersion: "34.0.0",
  },
  {
    url: "not a url",
    userAgent: "Mozilla/5.0 Chrome/136.0.0.0",
    electronVersion: "34.0.0",
  },
  {
    url: "https://accounts.google.com./signin",
    userAgent: "Mozilla/5.0 Chrome/136.0.0.0",
    electronVersion: "35.1.2",
  },
  {
    url: "https://accounts.google.com/signin",
    userAgent: "Mozilla/5.0 Safari/537.36",
    electronVersion: "34.0.0",
  },
];
for (const [index, entry] of requestCases.entries()) {
  compare(`request-ua-${index}`, () => browserRequestUserAgent(entry.url, entry.userAgent, entry.electronVersion));
}

const GREASE_CHARACTERS_ORACLE = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"] as const;
const GREASE_VERSIONS_ORACLE = ["8", "99", "24"] as const;

function brandOracle(chromeVersion: string, full: boolean): string {
  const majorVersion = Number.parseInt(chromeVersion, 10);
  const greaseVersion = GREASE_VERSIONS_ORACLE[majorVersion % GREASE_VERSIONS_ORACLE.length];
  const grease = `"Not${GREASE_CHARACTERS_ORACLE[majorVersion % GREASE_CHARACTERS_ORACLE.length]}A${
    GREASE_CHARACTERS_ORACLE[(majorVersion + 1) % GREASE_CHARACTERS_ORACLE.length]
  }Brand";v="${full ? `${greaseVersion}.0.0.0` : greaseVersion}"`;
  const chromium = `"Chromium";v="${full ? chromeVersion : majorVersion}"`;
  return majorVersion % 2 === 0 ? `${grease}, ${chromium}` : `${chromium}, ${grease}`;
}

function clientHintsOracle(chromeVersion: string, platform: string): Record<string, string> {
  const platformName = platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux";
  return {
    "Sec-CH-UA": brandOracle(chromeVersion, false),
    "Sec-CH-UA-Mobile": "?0",
    "Sec-CH-UA-Platform": `"${platformName}"`,
  };
}

const hintsCases: Array<{ readonly chromeVersion: string; readonly platform: NodeJS.Platform }> = [
  { chromeVersion: "136.0.0.0", platform: "darwin" },
  { chromeVersion: "135.2.3", platform: "win32" },
  { chromeVersion: "120", platform: "linux" },
  { chromeVersion: "abc", platform: "darwin" },
  { chromeVersion: "", platform: "freebsd" },
  { chromeVersion: "  140.0", platform: "win32" },
  { chromeVersion: "-5.1", platform: "linux" },
];
delete process.env.OPENBOT_BROWSER_IDENTITY_DISABLED;
for (const [index, entry] of hintsCases.entries()) {
  const native = browserClientHintsNative(entry.chromeVersion, entry.platform);
  results.push({
    name: `client-hints-${index}`,
    pass:
      native !== undefined &&
      JSON.stringify(native) === JSON.stringify(clientHintsOracle(entry.chromeVersion, entry.platform)),
  });
  compare(`client-hints-wired-${index}`, () => browserClientHints(entry.chromeVersion, entry.platform));
}

function highEntropyOracle(system: BrowserHintSystem): Record<string, string> {
  const hints: Record<string, string> = {
    "Sec-CH-UA-Full-Version-List": brandOracle(system.chromeVersion, true),
    "Sec-CH-UA-Full-Version": `"${system.chromeVersion}"`,
    "Sec-CH-UA-Model": '""',
    "Sec-CH-UA-WoW64": "?0",
    "Sec-CH-UA-Form-Factors": '"Desktop"',
  };
  const arch = system.arch === "arm64" ? "arm" : system.arch === "x64" ? "x86" : undefined;
  if (arch) {
    hints["Sec-CH-UA-Arch"] = `"${arch}"`;
    hints["Sec-CH-UA-Bitness"] = '"64"';
  }
  const numbers = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/u.exec(system.systemVersion);
  if (system.platform === "linux") hints["Sec-CH-UA-Platform-Version"] = '""';
  else if (numbers && system.platform === "darwin") {
    hints["Sec-CH-UA-Platform-Version"] = `"${numbers[1]}.${numbers[2] ?? 0}.${numbers[3] ?? 0}"`;
  }
  return hints;
}

const highEntropyCases: BrowserHintSystem[] = [
  { chromeVersion: "136.0.0.0", platform: "darwin", arch: "arm64", systemVersion: "14.2.1" },
  { chromeVersion: "135.0.0.0", platform: "darwin", arch: "x64", systemVersion: "14" },
  { chromeVersion: "136.0.0.0", platform: "darwin", arch: "ia32", systemVersion: "14.09.01" },
  { chromeVersion: "136.0.0.0", platform: "linux", arch: "x64", systemVersion: "6.8.0" },
  { chromeVersion: "136.0.0.0", platform: "win32", arch: "x64", systemVersion: "10.0.19045" },
  { chromeVersion: "abc", platform: "darwin", arch: "arm64", systemVersion: "abc" },
  { chromeVersion: "136.0.0.0", platform: "darwin", arch: "arm64", systemVersion: "15." },
];
for (const [index, entry] of highEntropyCases.entries()) {
  const native = browserHighEntropyClientHintsNative(entry);
  results.push({
    name: `high-entropy-${index}`,
    pass: native !== undefined && JSON.stringify(native) === JSON.stringify(highEntropyOracle(entry)),
  });
  compare(`high-entropy-wired-${index}`, () => browserHighEntropyClientHints(entry));
}

results.push({
  name: "direct-session",
  pass: sessionBrowserUserAgentNative("A Chrome/120.1.2 Electron/9.9") === "A Chrome/120.0.0.0",
});
process.env.OPENBOT_BROWSER_IDENTITY_DISABLED = "1";
results.push({
  name: "direct-disabled-undefined",
  pass:
    sessionBrowserUserAgentNative("A Chrome/120.1.2") === undefined &&
    browserClientHintsNative("136", "darwin") === undefined &&
    browserHighEntropyClientHintsNative({
      chromeVersion: "136.0.0.0",
      platform: "darwin",
      arch: "arm64",
      systemVersion: "14.2.1",
    }) === undefined,
});
delete process.env.OPENBOT_BROWSER_IDENTITY_DISABLED;

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} browser-identity case(s) differ. See ${join(outDir, "report.json")}`);
}
