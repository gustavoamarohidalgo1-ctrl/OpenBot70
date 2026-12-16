import assert from "node:assert/strict";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect, Result } from "effect";
import type { MessagingAdapterError } from "../src/backend/messaging/messaging-types";
import { resolveSlackBinary } from "../src/backend/messaging/slack/slack-native";
import { SlackApiError, SlackWebApi } from "../src/backend/messaging/slack/slack-web-api";

const OUT = resolve(import.meta.dirname, "../.openbot-build/slack-transfer-parity-e2e");
const REPORT = join(OUT, "report.json");
const FILE_BYTES = new TextEncoder().encode("hello slack file");

const counters = new Map<string, number>();
let lastUploadBody: number[] = [];
let lastUploadContentType = "";

function bump(key: string): number {
  const next = (counters.get(key) ?? 0) + 1;
  counters.set(key, next);
  return next;
}

interface Outcome {
  readonly tag: "ok" | "api" | "other";
  readonly message: string;
  readonly hits: number;
  readonly exists: boolean;
  readonly content: string;
  readonly mode: number;
  readonly uploadBody: number[];
  readonly uploadContentType: string;
}

async function fileState(path: string): Promise<{ exists: boolean; content: string; mode: number }> {
  try {
    const info = await stat(path);
    const bytes = await readFile(path);
    return { exists: true, content: bytes.toString("utf8"), mode: info.mode & 0o777 };
  } catch {
    return { exists: false, content: "", mode: 0 };
  }
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  assert.ok(resolveSlackBinary(), "openbot-slack binary not found. Run cargo build for the crate first.");
  let serverPort = 0;
  const server = Bun.serve({
    port: 0,
    async fetch(request): Promise<Response> {
      const url = new URL(request.url);
      const path = url.pathname;
      bump(path);
      const origin = `http://127.0.0.1:${serverPort}`;
      switch (path) {
        case "/file-ok":
          return new Response(FILE_BYTES);
        case "/redir-relative":
          return new Response(null, { status: 302, headers: { location: "/file-ok" } });
        case "/redir-absolute":
          return new Response(null, { status: 302, headers: { location: `${origin}/file-ok` } });
        case "/redir-loop":
          return new Response(null, { status: 302, headers: { location: "/redir-loop" } });
        case "/big-header":
          return new Response("0123456789A");
        case "/big-stream": {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("01234"));
              controller.enqueue(new TextEncoder().encode("56789A"));
              controller.close();
            },
          });
          return new Response(stream);
        }
        case "/missing":
          return new Response("nope", { status: 404 });
        case "/upload-ok": {
          const body = new Uint8Array(await request.arrayBuffer());
          lastUploadBody = [...body];
          lastUploadContentType = request.headers.get("content-type") ?? "";
          return new Response("ok");
        }
        case "/upload-500":
          return new Response("broken", { status: 500 });
        default:
          return new Response("unknown", { status: 404 });
      }
    },
  });
  const boundPort = server.port;
  assert.ok(boundPort, "fake server has no port");
  serverPort = boundPort;
  const origin = `http://127.0.0.1:${boundPort}`;
  const cases: string[] = [];

  const runMode = async (
    mode: "native" | "typescript",
    pathKey: string,
    make: (api: SlackWebApi, destination: string) => Effect.Effect<void, MessagingAdapterError>,
  ): Promise<Outcome> => {
    if (mode === "typescript") process.env.OPENBOT_SLACK_DISABLED = "1";
    else delete process.env.OPENBOT_SLACK_DISABLED;
    counters.set(pathKey, 0);
    lastUploadBody = [];
    lastUploadContentType = "";
    const destination = join(tmpdir(), `openbot-slack-transfer-${mode}-${pathKey.replace(/\//g, "_")}.bin`);
    await rm(destination, { force: true });
    const api = new SlackWebApi({ token: "x-test-token", origin });
    const result = await Effect.runPromise(Effect.result(make(api, destination)));
    const state = await fileState(destination);
    await rm(destination, { force: true });
    const hits = counters.get(pathKey) ?? 0;
    if (Result.isSuccess(result)) {
      return {
        tag: "ok",
        message: "",
        hits,
        ...state,
        uploadBody: lastUploadBody,
        uploadContentType: lastUploadContentType,
      };
    }
    const cause = result.failure.cause;
    const tag = cause instanceof SlackApiError ? "api" : "other";
    const message = cause instanceof Error ? cause.message : String(cause);
    return { tag, message, hits, ...state, uploadBody: lastUploadBody, uploadContentType: lastUploadContentType };
  };

  const compare = async (
    label: string,
    pathKey: string,
    make: (api: SlackWebApi, destination: string) => Effect.Effect<void, MessagingAdapterError>,
    extra?: (native: Outcome) => void,
  ): Promise<void> => {
    const native = await runMode("native", pathKey, make);
    const typescript = await runMode("typescript", pathKey, make);
    assert.deepEqual(
      { tag: native.tag, message: native.message, hits: native.hits, exists: native.exists, content: native.content },
      {
        tag: typescript.tag,
        message: typescript.message,
        hits: typescript.hits,
        exists: typescript.exists,
        content: typescript.content,
      },
      `${label} differs between native and TypeScript`,
    );
    assert.deepEqual(native.uploadBody, typescript.uploadBody, `${label} upload body differs`);
    assert.equal(native.uploadContentType, typescript.uploadContentType, `${label} upload content type differs`);
    if (extra) extra(native);
    cases.push(label);
  };

  const download = (url: string, maxBytes: number) => (api: SlackWebApi, destination: string) =>
    api.download(url, destination, maxBytes);
  const upload = (url: string, bytes: Uint8Array) => (api: SlackWebApi) => api.uploadBytes(url, bytes, "text/plain");

  try {
    await compare("download-ok", "/file-ok", download(`${origin}/file-ok`, 100), (native) => {
      assert.equal(native.tag, "ok");
      assert.equal(native.content, "hello slack file");
      assert.equal(native.mode, 0o600);
    });
    await compare("download-redir-relative", "/redir-relative", download(`${origin}/redir-relative`, 100), (native) => {
      assert.equal(native.content, "hello slack file");
    });
    await compare("download-redir-absolute", "/redir-absolute", download(`${origin}/redir-absolute`, 100), (native) => {
      assert.equal(native.content, "hello slack file");
    });
    await compare("download-redir-loop", "/redir-loop", download(`${origin}/redir-loop`, 100), (native) => {
      assert.equal(native.message, "Slack files.download failed: redirect");
      assert.equal(native.hits, 4);
      assert.equal(native.exists, false);
    });
    await compare("download-too-large-header", "/big-header", download(`${origin}/big-header`, 5), (native) => {
      assert.equal(native.message, "Slack files.download failed: too_large");
      assert.equal(native.exists, false);
    });
    await compare("download-too-large-stream", "/big-stream", download(`${origin}/big-stream`, 5), (native) => {
      assert.equal(native.message, "Slack files.download failed: too_large");
      assert.equal(native.exists, false);
    });
    await compare("download-missing", "/missing", download(`${origin}/missing`, 100), (native) => {
      assert.equal(native.message, "Slack files.download failed: http_404");
      assert.equal(native.exists, false);
    });
    await compare("download-untrusted", "/file-ok", download("http://127.0.0.1:9/file-ok", 100), (native) => {
      assert.equal(native.message, "Slack files.download failed: untrusted_file_url");
      assert.equal(native.hits, 0);
    });
    const uploadBytes = new Uint8Array([104, 105, 0, 1, 255, 10]);
    await compare("upload-ok", "/upload-ok", upload(`${origin}/upload-ok`, uploadBytes), (native) => {
      assert.equal(native.tag, "ok");
      assert.deepEqual(native.uploadBody, [...uploadBytes]);
      assert.equal(native.uploadContentType, "text/plain");
    });
    await compare("upload-500", "/upload-500", upload(`${origin}/upload-500`, uploadBytes), (native) => {
      assert.equal(native.message, "Slack files.upload failed: http_500");
    });
    await compare("upload-untrusted", "/upload-ok", upload("http://127.0.0.1:9/upload-ok", uploadBytes), (native) => {
      assert.equal(native.message, "Slack files.upload failed: untrusted_upload_url");
      assert.equal(native.hits, 0);
    });

    const report = { ok: true, cases, scenariosEqual: true };
    await writeFile(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } finally {
    delete process.env.OPENBOT_SLACK_DISABLED;
    server.stop(true);
  }
}

main().catch(async (cause) => {
  const report = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  await mkdir(OUT, { recursive: true }).catch(() => undefined);
  await writeFile(REPORT, `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);
  process.stderr.write(`${JSON.stringify(report)}\n`);
  process.exit(1);
});
