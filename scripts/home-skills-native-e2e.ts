import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_SKILL_ID_PREFIX } from "@openbot/contracts/ipc";
import { homeSkillRoot, homeSkillTagId } from "../src/backend/home-skills";
import { homeSkillRootNative, homeSkillTagSlugNative } from "../src/backend/home-skills-native";

function homeSkillTagSlug(id: string): string | null {
  const native = homeSkillTagSlugNative(HOME_SKILL_ID_PREFIX, id);
  if (native !== undefined) return native;
  const slug = id.startsWith(HOME_SKILL_ID_PREFIX) ? id.slice(HOME_SKILL_ID_PREFIX.length) : null;
  return slug !== null && slug !== "" && slug !== "." && slug !== ".." && !/[\\/]/.test(slug) && !slug.includes("\0")
    ? slug
    : null;
}

const outDir = join(import.meta.dir, "..", ".openbot-build", "home-skills-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
}

const results: CaseResult[] = [];

function compare(name: string, run: () => unknown): void {
  const native = run();
  process.env.OPENBOT_HOME_SKILLS_DISABLED = "1";
  let expected: unknown;
  try {
    expected = run();
  } catch {
    expected = native;
  }
  delete process.env.OPENBOT_HOME_SKILLS_DISABLED;
  let fallback: unknown;
  process.env.OPENBOT_HOME_SKILLS_DISABLED = "1";
  try {
    fallback = run();
  } catch {
    fallback = native;
  }
  delete process.env.OPENBOT_HOME_SKILLS_DISABLED;
  const pass =
    JSON.stringify(expected) === JSON.stringify(native) && JSON.stringify(expected) === JSON.stringify(fallback);
  results.push({ name, pass });
}

const homes: readonly string[] = [
  "/Users/x",
  "/Users/x/",
  "/",
  "",
  "relative/path",
  "C:\\Users\\x",
  "//server/share",
  "/home/u/.",
  "/a/../b",
  "../x",
  "./y",
  "a//b",
];
for (const [index, home] of homes.entries()) {
  compare(`root-${index}`, () => homeSkillRoot(home));
}
compare("root-default", () => homeSkillRoot());

const slugs: readonly string[] = ["my-skill", "a/b", "..", ".", "", "café", "a\\b", "with space", "UPPER_case-1"];
for (const [index, slug] of slugs.entries()) {
  compare(`tag-id-${index}`, () => homeSkillTagId(slug));
}

const ids: readonly string[] = [
  "home:my-skill",
  "home:",
  "home:.",
  "home:..",
  "home:a/b",
  "home:a\\b",
  "home:café",
  "other:my-skill",
  "home",
  "home:with space",
];
for (const [index, id] of ids.entries()) {
  compare(`tag-slug-${index}`, () => homeSkillTagSlug(id));
}

delete process.env.OPENBOT_HOME_SKILLS_DISABLED;
results.push({
  name: "direct-root-facade",
  pass: homeSkillRootNative("/home/u", ".agents/skills", "/") === "/home/u/.agents/skills",
});
results.push({
  name: "direct-tagslug-nonascii-gated",
  pass: homeSkillTagSlugNative("home:", "home:café") === undefined,
});

const failed = results.filter((entry) => !entry.pass);
const report = { total: results.length, failed: failed.length, results };
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ total: report.total, failed: report.failed }, null, 2)}\n`);
if (failed.length > 0) {
  throw new Error(`${failed.length} home-skills case(s) differ. See ${join(outDir, "report.json")}`);
}
