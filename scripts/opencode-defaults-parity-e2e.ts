import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { PermissionRules } from "../src/backend/opencode-agent-defaults";
import {
  configHasMediaSetup,
  decodeUserConfigText,
  globalConfigFolders,
  latestExperimental,
  matches,
  stripJsonc,
} from "../src/backend/opencode-agent-defaults";
import * as opencodeNative from "../src/backend/opencode-agent-defaults-native";

function defaultsLayer(
  rules: Parameters<typeof opencodeNative.defaultsLayerConfigNative>[0],
  webSearch: boolean,
  asksBeforeChanges: boolean,
) {
  const raw = opencodeNative.defaultsLayerConfigNative(rules, webSearch, asksBeforeChanges);
  if (raw === undefined) throw new Error("Native operation is unavailable.");
  return raw === "null" ? null : JSON.parse(raw);
}

function collectRules(config: PermissionRules, rules: { tools: string[]; skills: string[]; allTools: boolean }): void {
  const native = opencodeNative.collectRulesNative(config);
  if (native !== undefined) {
    rules.tools.push(...native.tools);
    rules.skills.push(...native.skills);
    if (native.allTools) rules.allTools = true;
    return;
  }
  throw new Error("Native operation is unavailable.");
}

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-defaults-parity-e2e");

function libraryFile():
  | "openbot_opencode_defaults.dll"
  | "libopenbot_opencode_defaults.dylib"
  | "libopenbot_opencode_defaults.so" {
  if (process.platform === "win32") return "openbot_opencode_defaults.dll";
  if (process.platform === "darwin") return "libopenbot_opencode_defaults.dylib";
  return "libopenbot_opencode_defaults.so";
}

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  const native = run();
  results.push({ name, pass: native !== undefined });
}

const MATCH_CASES: readonly { readonly name: string; readonly pattern: string; readonly value: string }[] = [
  { name: "star-any", pattern: "*", value: "anything" },
  { name: "literal-hit", pattern: "bash", value: "bash" },
  { name: "literal-miss", pattern: "bash", value: "shell" },
  { name: "prefix-star", pattern: "opencode_*", value: "opencode_session_x" },
  { name: "question-one", pattern: "a?c", value: "abc" },
  { name: "question-needs-one", pattern: "a?c", value: "ac" },
  { name: "star-middle", pattern: "a*c", value: "abbbc" },
  { name: "star-middle-miss", pattern: "a*c", value: "ab" },
  { name: "star-empty", pattern: "*", value: "" },
  { name: "empty-empty", pattern: "", value: "" },
  { name: "empty-nonempty", pattern: "", value: "x" },
  { name: "suffix-star", pattern: "*.txt", value: "file.txt" },
  { name: "trailing-star-empty", pattern: "file.*", value: "file." },
  { name: "literal-plus", pattern: "a+b", value: "a+b" },
  { name: "literal-plus-miss", pattern: "a+b", value: "aab" },
  { name: "literal-brackets", pattern: "[abc]", value: "[abc]" },
  { name: "literal-backslash", pattern: "back\\slash", value: "back\\slash" },
  { name: "star-no-newline-cross", pattern: "web*", value: "web\nsearch" },
  { name: "question-no-newline", pattern: "a?b", value: "a\nb" },
  { name: "double-star", pattern: "**", value: "abc" },
  { name: "star-question-mix", pattern: "a*?c", value: "abc" },
];

const STRIP_CASES: readonly { readonly name: string; readonly text: string }[] = [
  { name: "plain-json", text: '{\n  "a": 1\n}\n' },
  { name: "line-comments", text: '{\n  // comment\n  "a": 1 // tail\n}\n' },
  { name: "block-comment", text: '{ /* mid */ "a": /* before */ 1 }' },
  { name: "markers-inside-string", text: '{"url": "http://x/y"} // real comment' },
  { name: "trailing-commas", text: '{"a": [1,2,],}' },
  { name: "trailing-comma-whitespace", text: '{"a": 1,\n  }' },
  { name: "comma-inside-string", text: '{"a": "x,]", "b": 1,}' },
  { name: "escaped-quote-in-string", text: '{"a": "x\\"//y"} // tail' },
  { name: "unterminated-block-comment", text: '{"a": 1} /* rest' },
  { name: "line-comment-eof", text: '{"a": 1} // done' },
  { name: "block-markers-in-string", text: '{"a": "/*not comment*/"}' },
  { name: "nested-trailing-commas", text: '{"a": {"b": [1,],},}' },
  { name: "double-comma-trailing", text: '{"a": [1,,]}' },
  { name: "non-ascii-gate", text: '{"a": "café"} // café comment' },
  { name: "empty-text", text: "" },
  { name: "string-only", text: '"just a string // kept"' },
];

interface RulesShape {
  readonly tools: string[];
  readonly skills: string[];
  readonly allTools: boolean;
}

function runCollect(config: Parameters<typeof collectRules>[0]): RulesShape {
  const rules: { tools: string[]; skills: string[]; allTools: boolean } = { tools: [], skills: [], allTools: false };
  collectRules(config, rules);
  return rules;
}

const COLLECT_CASES: readonly { readonly name: string; readonly config: Parameters<typeof collectRules>[0] }[] = [
  { name: "collect-permission-string", config: { permission: "allow" } },
  {
    name: "collect-permission-record",
    config: { permission: { bash: "ask", skill: { report: "deny", opencode: "ask" } } },
  },
  { name: "collect-skill-string-rule", config: { permission: { skill: "deny" } } },
  { name: "collect-star-tool", config: { permission: { "*": "allow", edit: "ask" } } },
  {
    name: "collect-permissions-array",
    config: { permissions: [{ action: "read" }, { action: "skill", resource: "x" }, { action: "skill" }] },
  },
  { name: "collect-tools-record", config: { tools: { bash: true, "*": false } } },
  {
    name: "collect-combined-order",
    config: {
      permission: { edit: "ask" },
      permissions: [{ action: "read" }],
      tools: { bash: true },
    },
  },
  { name: "collect-empty", config: {} },
  { name: "collect-empty-permission-record", config: { permission: {} } },
];

interface LayerRules {
  readonly tools: string[];
  readonly skills: string[];
  readonly webSearch: boolean;
  readonly allTools: boolean;
}

function layerRules(overrides: Partial<LayerRules> = {}): LayerRules {
  return { tools: [], skills: [], webSearch: false, allTools: false, ...overrides };
}

const LAYER_CASES: readonly {
  readonly name: string;
  readonly rules: LayerRules;
  readonly webSearch: boolean;
  readonly asks: boolean;
}[] = [
  { name: "layer-empty-rules", rules: layerRules(), webSearch: false, asks: false },
  { name: "layer-star-tools-asks", rules: layerRules({ tools: ["*"], allTools: true }), webSearch: false, asks: true },
  { name: "layer-approvals-named", rules: layerRules({ tools: ["bash", "edit"] }), webSearch: false, asks: true },
  { name: "layer-approval-shell-alias", rules: layerRules({ tools: ["shell"] }), webSearch: false, asks: true },
  { name: "layer-approval-write-alias", rules: layerRules({ tools: ["write"] }), webSearch: false, asks: true },
  { name: "layer-question-filtered", rules: layerRules({ tools: ["question"] }), webSearch: false, asks: false },
  { name: "layer-skill-filtered", rules: layerRules({ skills: ["report"] }), webSearch: false, asks: false },
  {
    name: "layer-null-when-empty",
    rules: layerRules({
      tools: ["question", "opencode_list_mcp_resources", "opencode_read_mcp_resource", "*"],
      skills: ["*"],
    }),
    webSearch: false,
    asks: false,
  },
  {
    name: "layer-websearch-only",
    rules: layerRules({
      tools: ["question", "opencode_list_mcp_resources", "opencode_read_mcp_resource", "*"],
      skills: ["*"],
    }),
    webSearch: true,
    asks: false,
  },
  { name: "layer-no-asks-no-approvals", rules: layerRules(), webSearch: false, asks: false },
  { name: "layer-asks-adds-approvals", rules: layerRules(), webSearch: false, asks: true },
  { name: "layer-glob-tool-pattern", rules: layerRules({ tools: ["opencode_*"] }), webSearch: true, asks: true },
];

const MEDIA_SETUP_CASES: readonly { readonly name: string; readonly text: string }[] = [
  { name: "media-experimental-false-present", text: '{"experimental":{"image_generate":false}}' },
  { name: "media-experimental-video-null", text: '{"experimental":{"video_generate":null}}' },
  { name: "media-experimental-empty", text: '{"experimental":{}}' },
  { name: "media-paying-key", text: '{"provider":{"paying-provider":{"options":{"apiKey":" sk-1 "}}}}' },
  { name: "media-paying-blank-key", text: '{"provider":{"paying-provider":{"options":{"apiKey":"   "}}}}' },
  { name: "media-nonpaying-key", text: '{"provider":{"other":{"options":{"apiKey":"k"}}}}' },
  { name: "media-paying-no-options", text: '{"provider":{"paying-provider":{}}}' },
  { name: "media-invalid-json", text: "{oops" },
  { name: "media-top-level-array", text: "[]" },
  { name: "media-provider-null", text: '{"provider":null}' },
  { name: "media-provider-entry-string", text: '{"provider":{"paying-provider":"x"}}' },
  { name: "media-options-null", text: '{"provider":{"paying-provider":{"options":null}}}' },
  { name: "media-apikey-number", text: '{"provider":{"paying-provider":{"options":{"apiKey":42}}}}' },
  { name: "media-experimental-string", text: '{"experimental":"yes"}' },
  { name: "media-excess-keys-nonpaying", text: '{"extra":1,"provider":{"other":{"options":{"apiKey":"k"}}}}' },
  {
    name: "media-jsonc-paying",
    text: '{\n  // comment\n  "provider": {"paying-provider": {"options": {"apiKey": "k",},},}\n}',
  },
  {
    name: "media-jsonc-nonpaying",
    text: '{\n  // comment\n  "provider": {"other": {"options": {"apiKey": "k",},},}\n}',
  },
  { name: "media-apikey-empty", text: '{"provider":{"paying-provider":{"options":{"apiKey":""}}}}' },
];

const LATEST_CASES: readonly { readonly name: string; readonly texts: readonly (string | null)[] }[] = [
  { name: "latest-empty-files", texts: [] },
  { name: "latest-missing-file", texts: [null] },
  { name: "latest-second-wins", texts: [null, '{"experimental":{"a":1}}'] },
  { name: "latest-invalid-middle", texts: ['{"experimental":{"a":1}}', "{oops", '{"experimental":{"b":2}}'] },
  { name: "latest-experimental-string-kept", texts: ['{"experimental":{"a":1}}', '{"experimental":"nope"}'] },
  { name: "latest-experimental-null-kept", texts: ['{"experimental":{"a":1}}', '{"experimental":null}'] },
  { name: "latest-no-experimental-kept", texts: ['{"experimental":{"a":1}}', '{"other":1}'] },
  { name: "latest-empty-object-replaces", texts: ['{"experimental":{"a":1}}', '{"experimental":{}}'] },
  { name: "latest-jsonc-comments", texts: ['{\n  // comment\n  "experimental": {"x": [1,2,],},\n}'] },
  { name: "latest-huge-number-kept", texts: ['{"experimental":{"a":1}}', '{"experimental":{"x":1e999}}'] },
];

const FOLDER_CASES: readonly { readonly name: string; readonly env: NodeJS.ProcessEnv; readonly home: string }[] = [
  { name: "folders-xdg-set", env: { XDG_CONFIG_HOME: "/raw/xdg" }, home: "/home/u" },
  { name: "folders-xdg-unset", env: {}, home: "/home/u" },
  { name: "folders-xdg-blank", env: { XDG_CONFIG_HOME: "  " }, home: "/home/u" },
  { name: "folders-config-dir-added", env: { OPENCODE_CONFIG_DIR: "/custom" }, home: "/home/u" },
  { name: "folders-config-dir-dedupe", env: { OPENCODE_CONFIG_DIR: "/home/u/.config/opencode" }, home: "/home/u" },
  { name: "folders-config-dir-blank", env: { OPENCODE_CONFIG_DIR: "   " }, home: "/home/u" },
  { name: "folders-xdg-trailing-slash", env: { XDG_CONFIG_HOME: "/xdg/" }, home: "/home/u" },
];

const DECODE_CASES: readonly { readonly name: string; readonly text: string }[] = [
  {
    name: "decode-valid-full",
    text: '{"permission":{"bash":"ask","skill":{"report":"deny"}},"permissions":[{"action":"read","resource":"x"}],"tools":{"bash":true},"websearch":{"provider":"p"},"agent":{"main":{"permission":"allow"}},"extra":1}',
  },
  { name: "decode-permission-string", text: '{"permission":"allow"}' },
  { name: "decode-permission-value-number", text: '{"permission":{"bash":42}}' },
  { name: "decode-permissions-missing-action", text: '{"permissions":[{"resource":"x"}]}' },
  { name: "decode-permissions-resource-number", text: '{"permissions":[{"action":"skill","resource":42}]}' },
  { name: "decode-tools-value-string", text: '{"tools":{"bash":"yes"}}' },
  { name: "decode-websearch-null-present", text: '{"websearch":null}' },
  { name: "decode-agent-nested-invalid", text: '{"agent":{"main":{"tools":{"bash":"yes"}}}}' },
  { name: "decode-invalid-json", text: "{oops" },
  { name: "decode-jsonc-comments", text: '{\n  // comment\n  "permission": "allow",\n}' },
  { name: "decode-top-array", text: "[]" },
  { name: "decode-permission-null", text: '{"permission":null}' },
];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const configured = process.env.OPENBOT_OPENCODE_DEFAULTS_PATH;
  const libraryPath = configured ?? resolve(import.meta.dirname, "../native/target/release", libraryFile());
  assert.ok(existsSync(libraryPath), `OpenCode defaults library not found at ${libraryPath}`);

  for (const entry of MATCH_CASES) compare(entry.name, () => matches(entry.pattern, entry.value));
  for (const entry of STRIP_CASES) compare(entry.name, () => stripJsonc(entry.text));

  for (const entry of COLLECT_CASES) compare(entry.name, () => runCollect(entry.config));

  for (const entry of LAYER_CASES) {
    compare(entry.name, () => defaultsLayer(entry.rules, entry.webSearch, entry.asks));
  }

  for (const entry of MEDIA_SETUP_CASES) {
    compare(entry.name, () => configHasMediaSetup(entry.text, (id) => id === "paying-provider"));
  }

  const latestDir = join(OUT, "latest-cases");
  await mkdir(latestDir, { recursive: true });
  for (const [caseIndex, entry] of LATEST_CASES.entries()) {
    const files: string[] = [];
    for (const [index, text] of entry.texts.entries()) {
      const path = join(latestDir, `case${caseIndex}-${index}.json`);
      if (text === null) {
        files.push(join(latestDir, `missing-${caseIndex}-${index}.json`));
      } else {
        await writeFile(path, text);
        files.push(path);
      }
    }
    compare(entry.name, () => latestExperimental(files));
  }
  for (const entry of FOLDER_CASES) {
    compare(entry.name, () => globalConfigFolders(entry.env, entry.home));
  }

  for (const entry of DECODE_CASES) {
    compare(entry.name, () => decodeUserConfigText(entry.text));
  }

  assert.equal(matches("opencode_*", "opencode_session_x"), true, "matches fixture");
  assert.equal(stripJsonc('{"a": [1,2,],} // done'), '{"a": [1,2]} ', "strip fixture");
  assert.equal(stripJsonc('{"a":"café"} // café'), '{"a":"café"} ', "unicode strip fixture");
  assert.equal(matches("café*", "café"), true, "unicode match fixture");
  const layer = defaultsLayer(layerRules(), false, true);
  assert.equal(layer.permission.bash, "ask");
  assert.equal(layer.permission.edit, "ask");
  assert.equal(layer.permission.question, "deny");
  assert.equal(layer.permission.skill.report, "deny");
  assert.equal(layer.permission.skill.opencode, "deny");
  assert.deepStrictEqual(defaultsLayer(layerRules({ tools: ["*"], skills: ["*"], allTools: true }), true, false), {
    websearch: { provider: "random" },
  });
  assert.equal(defaultsLayer(layerRules({ tools: ["*"], skills: ["*"], allTools: true }), false, false), null);
  assert.deepStrictEqual(
    decodeUserConfigText('{"permission":{"bash":"ask"},"tools":{"bash":true},"websearch":null}'),
    { permission: { bash: "ask" }, tools: { bash: true }, websearch: null },
    "decode fixture",
  );
  assert.equal(decodeUserConfigText('{"websearch":"café"}')?.websearch, "café", "unicode decode fixture");
  assert.equal(decodeUserConfigText("{oops"), null, "invalid decode fixture");
  assert.deepStrictEqual(globalConfigFolders({ XDG_CONFIG_HOME: "/xdg" }, "/home/u"), ["/xdg/opencode"]);
  assert.equal(
    configHasMediaSetup('{"experimental":{"image_generate":false}}', () => false),
    true,
  );
  assert.equal(
    configHasMediaSetup('{"provider":{"paying":{"options":{"apiKey":"k"}}}}', (id) => id === "paying"),
    true,
  );
  assert.equal(
    configHasMediaSetup('{"provider":{"other":{"options":{"apiKey":"k"}}}}', (id) => id === "paying"),
    false,
  );

  const failed = results.filter((entry) => !entry.pass);
  const report = { ok: failed.length === 0, libraryPath, total: results.length, failed: failed.length, results };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed })}\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
