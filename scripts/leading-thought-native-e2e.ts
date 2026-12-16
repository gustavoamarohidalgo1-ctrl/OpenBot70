import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type LeadingThoughtSplit, LeadingThoughtSplitter, splitLeadingThought } from "../src/backend/leading-thought";
import { feedNative, type LeadingThoughtNativeState, releaseNative } from "../src/backend/leading-thought-native";
import { splitLeadingThoughtNative } from "../src/backend/leading-thought-split-native";

const outDir = join(import.meta.dir, "..", ".openbot-build", "leading-thought-native-e2e");
mkdirSync(outDir, { recursive: true });

interface CaseResult {
  readonly name: string;
  readonly pass: boolean;
  readonly nativeUsed: boolean;
}

const results: CaseResult[] = [];

interface SequenceStep {
  readonly thought: string;
  readonly answer: string;
  readonly hidden: string;
}

interface SequenceResult {
  readonly steps: SequenceStep[];
  readonly released: string;
  readonly hiddenAfterRelease: string;
}

function runSequence(chunks: readonly string[]): SequenceResult {
  const splitter = new LeadingThoughtSplitter();
  const steps: SequenceStep[] = [];
  for (const chunk of chunks) {
    const split = splitter.feed(chunk);
    steps.push({ thought: split.thought, answer: split.answer, hidden: splitter.hidden });
  }
  const released = splitter.release();
  return { steps, released, hiddenAfterRelease: splitter.hidden };
}

function runNativeSequence(chunks: readonly string[]): SequenceResult | undefined {
  let state: LeadingThoughtNativeState = { state: "lead", held: "", moved: "", close: "", searchFrom: 0 };
  const steps: SequenceStep[] = [];
  for (const chunk of chunks) {
    const result = feedNative(state, chunk);
    if (!result) return undefined;
    const { thought, answer, ...next } = result;
    state = next;
    steps.push({ thought, answer, hidden: state.moved + state.held });
  }
  const release = releaseNative(state);
  if (!release) return undefined;
  return { steps, released: release.released, hiddenAfterRelease: release.moved + release.held };
}

function checkSequence(name: string, chunks: readonly string[], expected: SequenceResult): void {
  const native = runNativeSequence(chunks);
  const nativeUsed = native !== undefined;
  const pass = nativeUsed && isDeepStrictEqual(runSequence(chunks), expected) && isDeepStrictEqual(native, expected);
  results.push({ name, pass, nativeUsed });
}

checkSequence("plain-answer", ["Hello world", " more text"], {
  steps: [
    { thought: "", answer: "Hello world", hidden: "" },
    { thought: "", answer: " more text", hidden: "" },
  ],
  released: "",
  hiddenAfterRelease: "",
});
checkSequence("think-single-chunk", ["<think>reasoning here</think>Final answer"], {
  steps: [{ thought: "reasoning here", answer: "Final answer", hidden: "<think>reasoning here</think>" }],
  released: "",
  hiddenAfterRelease: "<think>reasoning here</think>",
});
checkSequence("think-split-chunks", ["<th", "ink>secret", " still secret</th", "ink>Answer now"], {
  steps: [
    { thought: "", answer: "", hidden: "<th" },
    { thought: "", answer: "", hidden: "<think>secret" },
    { thought: "", answer: "", hidden: "<think>secret still secret</th" },
    { thought: "secret still secret", answer: "Answer now", hidden: "<think>secret still secret</think>" },
  ],
  released: "",
  hiddenAfterRelease: "<think>secret still secret</think>",
});
checkSequence("leading-whitespace-tag", ["  \n<think>x</think>Hi"], {
  steps: [{ thought: "x", answer: "Hi", hidden: "  \n<think>x</think>" }],
  released: "",
  hiddenAfterRelease: "  \n<think>x</think>",
});
checkSequence("unclosed-then-release", ["<think>never closed", " more"], {
  steps: [
    { thought: "", answer: "", hidden: "<think>never closed" },
    { thought: "", answer: "", hidden: "<think>never closed more" },
  ],
  released: "<think>never closed more",
  hiddenAfterRelease: "",
});
checkSequence("thinking-long-tag", ["<thinking>abc</thinking>done"], {
  steps: [{ thought: "abc", answer: "done", hidden: "<thinking>abc</thinking>" }],
  released: "",
  hiddenAfterRelease: "<thinking>abc</thinking>",
});
checkSequence("partial-tag-held", ["<thi"], {
  steps: [{ thought: "", answer: "", hidden: "<thi" }],
  released: "<thi",
  hiddenAfterRelease: "",
});
checkSequence("empty-chunks", ["", "x"], {
  steps: [
    { thought: "", answer: "", hidden: "" },
    { thought: "", answer: "x", hidden: "" },
  ],
  released: "",
  hiddenAfterRelease: "",
});
checkSequence("empty-after-open", ["<think>", "", "abc</think>  ", "  result \t"], {
  steps: [
    { thought: "", answer: "", hidden: "<think>" },
    { thought: "", answer: "", hidden: "<think>" },
    { thought: "abc", answer: "", hidden: "<think>abc</think>  " },
    { thought: "", answer: "result \t", hidden: "<think>abc</think>    " },
  ],
  released: "",
  hiddenAfterRelease: "<think>abc</think>    ",
});
checkSequence("answer-state-passthrough", ["<think>x</think>Ans", " continued"], {
  steps: [
    { thought: "x", answer: "Ans", hidden: "<think>x</think>" },
    { thought: "", answer: " continued", hidden: "<think>x</think>" },
  ],
  released: "",
  hiddenAfterRelease: "<think>x</think>",
});
checkSequence("close-split-inside", ["<think>abc</", "think>Def"], {
  steps: [
    { thought: "", answer: "", hidden: "<think>abc</" },
    { thought: "abc", answer: "Def", hidden: "<think>abc</think>" },
  ],
  released: "",
  hiddenAfterRelease: "<think>abc</think>",
});
checkSequence("braces-inside-think", ["<think>if (a{b}c) [x]</think>Ok"], {
  steps: [{ thought: "if (a{b}c) [x]", answer: "Ok", hidden: "<think>if (a{b}c) [x]</think>" }],
  released: "",
  hiddenAfterRelease: "<think>if (a{b}c) [x]</think>",
});
checkSequence("unicode", ["<think>café 😀</think>Réponse"], {
  steps: [{ thought: "café 😀", answer: "Réponse", hidden: "<think>café 😀</think>" }],
  released: "",
  hiddenAfterRelease: "<think>café 😀</think>",
});
checkSequence("unicode-split-chunks", ["<think>caf", "é 😀abcdef", "é</th", "ink>  Ré", "ponse 😀  \n"], {
  steps: [
    { thought: "", answer: "", hidden: "<think>caf" },
    { thought: "", answer: "", hidden: "<think>café 😀abcdef" },
    { thought: "", answer: "", hidden: "<think>café 😀abcdefé</th" },
    { thought: "café 😀abcdefé", answer: "Ré", hidden: "<think>café 😀abcdefé</think>  " },
    { thought: "", answer: "ponse 😀  \n", hidden: "<think>café 😀abcdefé</think>  " },
  ],
  released: "",
  hiddenAfterRelease: "<think>café 😀abcdefé</think>  ",
});
checkSequence("release-unicode-incomplete", ["<think>café", " 😀</thi"], {
  steps: [
    { thought: "", answer: "", hidden: "<think>café" },
    { thought: "", answer: "", hidden: "<think>café 😀</thi" },
  ],
  released: "<think>café 😀</thi",
  hiddenAfterRelease: "",
});
checkSequence("release-incomplete", ["<think>abc"], {
  steps: [{ thought: "", answer: "", hidden: "<think>abc" }],
  released: "<think>abc",
  hiddenAfterRelease: "",
});

function checkSplit(name: string, text: string, expected: LeadingThoughtSplit | null): void {
  const native = splitLeadingThoughtNative(text);
  const nativeUsed = native !== undefined;
  const pass =
    nativeUsed && isDeepStrictEqual(splitLeadingThought(text), expected) && isDeepStrictEqual(native, expected);
  results.push({ name, pass, nativeUsed });
}

checkSplit("split-whole-think", "<think>hi</think>answer", { thought: "hi", answer: "answer" });
checkSplit("split-plain", "plain answer", null);
checkSplit("split-spaced", "  <think>hi</think>  spaced answer", { thought: "hi", answer: "spaced answer" });
checkSplit("split-empty", "", null);
checkSplit("split-partial-only", "<thi", null);
checkSplit("split-unicode", "  <thinking> café 😀 </thinking>  Réponse 😀  \n", {
  thought: "café 😀",
  answer: "Réponse 😀  \n",
});
checkSplit("split-unclosed-unicode", "<think>café 😀</thi", null);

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
  throw new Error(`${report.failed} leading thought case(s) differ. See ${join(outDir, "report.json")}`);
}
