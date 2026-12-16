import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { visualPageText } from "../src/backend/agent/visual-page-text";
import { visualPageTextNative } from "../src/backend/agent/visual-page-text-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "visual-page-text-native-e2e");
mkdirSync(outDir, { recursive: true });

interface Results {
  name: string;
  pass: boolean;
  nativeUsed: boolean;
}

const results: Results[] = [];

function record(name: string, pass: boolean, nativeUsed: boolean): void {
  results.push({ name, pass, nativeUsed });
}

interface TextCase {
  readonly name: string;
  readonly html: string;
  readonly nativeExpected: boolean;
}

const cases: TextCase[] = [
  { name: "plain-text", html: "hello world", nativeExpected: true },
  { name: "block-paragraphs", html: "<p>One</p><p>Two</p>", nativeExpected: true },
  { name: "inline-tags", html: "a <b>bold</b> c", nativeExpected: true },
  {
    name: "table-cells",
    html: "<table><tr><td>A</td><td>B</td></tr><tr><th>H1</th><th>H2</th></tr></table>",
    nativeExpected: true,
  },
  { name: "script-hidden", html: "<script>var x = 1;</script>Visible", nativeExpected: true },
  { name: "script-uppercase", html: "<SCRIPT>var x = 1;</SCRIPT>Visible", nativeExpected: true },
  { name: "style-hidden", html: "<style>.a{color:red}</style>Styled", nativeExpected: true },
  { name: "template-hidden", html: "<template><p>inside</p></template>Outside", nativeExpected: true },
  { name: "head-closed", html: "<html><head><title>T</title></head><body>Body</body></html>", nativeExpected: true },
  { name: "head-body-lookahead", html: "<head><title>T</title><body>Body text</body>", nativeExpected: true },
  { name: "comment", html: "a <!-- comment --> b", nativeExpected: true },
  { name: "comment-unterminated", html: "a <!-- never ends", nativeExpected: true },
  { name: "quoted-attr-bracket", html: '<a title="x > y">link</a>', nativeExpected: true },
  { name: "quoted-attr-lt", html: "<a title='a < b'>go</a>", nativeExpected: true },
  { name: "stray-angle", html: "1 < 2 and 3 > 2", nativeExpected: true },
  { name: "doctype", html: "<!DOCTYPE html><p>Hi</p>", nativeExpected: true },
  { name: "named-entities", html: "&amp; &lt; &gt; &quot; &apos; end", nativeExpected: true },
  { name: "numeric-entities", html: "&#65;&#x42;&#x1f600;", nativeExpected: true },
  { name: "unknown-entity", html: "&unknown; &amp text", nativeExpected: true },
  { name: "invalid-numeric-entity", html: "&#0; &#x110000;", nativeExpected: true },
  { name: "surrogate-entity-fallback", html: "&#xD800;", nativeExpected: false },
  { name: "whitespace-collapse", html: "a  b\n\n\tc   d", nativeExpected: true },
  { name: "list-items", html: "<ul><li>one</li><li>two</li></ul>", nativeExpected: true },
  { name: "empty-input", html: "", nativeExpected: true },
  { name: "tags-only", html: "<div></div>", nativeExpected: true },
  { name: "unclosed-tag", html: "<p>open text", nativeExpected: true },
  { name: "unclosed-script", html: "<script>never closed", nativeExpected: true },
  { name: "script-close-spaces", html: "<script>x</script  >after", nativeExpected: true },
  { name: "nonascii-fallback", html: "café text", nativeExpected: false },
];

for (const entry of cases) {
  process.env.OPENBOT_VISUAL_PAGE_TEXT_DISABLED = "1";
  const expected = visualPageText(entry.html);
  delete process.env.OPENBOT_VISUAL_PAGE_TEXT_DISABLED;
  const native = visualPageTextNative(entry.html);
  record(
    entry.name,
    visualPageText(entry.html) === expected && (entry.nativeExpected ? native === expected : native === undefined),
    native !== undefined,
  );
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
  throw new Error(`${report.failed} visual page text case(s) differ. See ${join(outDir, "report.json")}`);
}
