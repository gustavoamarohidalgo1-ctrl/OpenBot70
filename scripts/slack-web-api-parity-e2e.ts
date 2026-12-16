import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Result } from "effect";
import { type MessagingAdapterError, MessagingConnectionError } from "../src/backend/messaging/messaging-types";
import { resolveSlackBinary } from "../src/backend/messaging/slack/slack-native";
import { SlackApiError, SlackWebApi } from "../src/backend/messaging/slack/slack-web-api";

const OUT = resolve(import.meta.dirname, "../.openbot-build/slack-web-api-parity-e2e");
const REPORT = join(OUT, "report.json");

interface RecordedCall {
  method: string;
  params: DynamicRecord;
}

const counters = new Map<string, number>();

function bump(key: string): number {
  const next = (counters.get(key) ?? 0) + 1;
  counters.set(key, next);
  return next;
}

let activeCase = "";
let lastBody: DynamicRecord = {};

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  assert.ok(resolveSlackBinary(), "openbot-slack binary not found. Run cargo build for the crate first.");
  const calls: RecordedCall[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const method = url.pathname.replace(/^\/api\//u, "");
      const text = await request.text();
      const params = Object.fromEntries(new URLSearchParams(text));
      lastBody = params;
      calls.push({ method, params });
      const json = (body: DynamicRecord, status = 200, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
      const hit = bump(activeCase);
      switch (activeCase) {
        case "scopes":
          return json({ ok: true, team_id: "T1", user_id: "UBOT", bot_id: "B1" }, 200, {
            "x-oauth-scopes": "chat:write, users:read",
          });
        case "auth-error":
          return json({ ok: false, error: "invalid_auth" });
        case "api-error":
          return json({ ok: false, error: "channel_not_found" });
        case "no-error-field":
          return json({ ok: false });
        case "bad-json":
          return new Response("not json", { status: 500, headers: { "content-type": "text/plain" } });
        case "limit-once":
          if (hit === 1) return json({ ok: false, error: "ratelimited" }, 429, { "retry-after": "1" });
          return json({ ok: true, ts: "9.9" });
        case "limit-slow":
          if (hit === 1) return json({ ok: false, error: "ratelimited" }, 429, { "retry-after": "6" });
          return json({ ok: true, ts: "9.9" });
        case "limit-always":
          return json({ ok: false, error: "ratelimited" }, 429, { "retry-after": "1" });
        case "identify-ok":
          if (method === "auth.test")
            return json({ ok: true, team_id: "T1", team: "Team One", user_id: "UBOT", bot_id: "B1" }, 200, {
              "x-oauth-scopes": "chat:write",
            });
          return json({ ok: true, bot: { app_id: "A1" } });
        case "identify-no-team":
          if (method === "auth.test")
            return json({ ok: true, team_id: "T1", user_id: "UBOT", bot_id: "B1" }, 200, {
              "x-oauth-scopes": "chat:write, users:read",
            });
          return json({ ok: true, bot: { app_id: "A1" } });
        case "identify-not-a-bot":
          return json({ ok: true, team_id: "T1", user_id: "UBOT" });
        case "identify-auth-error":
          return json({ ok: false, error: "invalid_auth" });
        case "identify-bots-info-error":
          if (method === "auth.test")
            return json({ ok: true, team_id: "T1", team: "Team One", user_id: "UBOT", bot_id: "B1" });
          return json({ ok: false, error: "internal_error" });
        case "identify-rate-limited":
          if (method === "auth.test" && hit === 1)
            return json({ ok: false, error: "ratelimited" }, 429, { "retry-after": "1" });
          if (method === "auth.test")
            return json({ ok: true, team_id: "T1", team: "Team One", user_id: "UBOT", bot_id: "B1" }, 200, {
              "x-oauth-scopes": "chat:write",
            });
          return json({ ok: true, bot: { app_id: "A1" } });
        default:
          return json({ ok: true, ts: "9.9" });
      }
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  const cases: string[] = [];

  interface RunOutcome {
    readonly value: unknown;
    readonly errorName: string;
    readonly errorMessage: string;
    readonly hits: number;
    readonly notices: number;
    readonly body: DynamicRecord;
  }

  const runMode = async (
    mode: "native" | "typescript",
    make: (api: SlackWebApi) => Effect.Effect<unknown, MessagingAdapterError>,
  ): Promise<RunOutcome> => {
    if (mode === "typescript") process.env.OPENBOT_SLACK_DISABLED = "1";
    else delete process.env.OPENBOT_SLACK_DISABLED;
    counters.set(activeCase, 0);
    const notices: string[] = [];
    const api = new SlackWebApi({
      token: "x-test-token",
      origin,
      rateLimited: (retryAt) => notices.push(retryAt),
    });
    calls.length = 0;
    const started = Date.now();
    const result = await Effect.runPromise(Effect.result(make(api)));
    const elapsed = Date.now() - started;
    void elapsed;
    const hits = counters.get(activeCase) ?? 0;
    const body = lastBody;
    if (Result.isSuccess(result)) {
      return { value: result.success, errorName: "", errorMessage: "", hits, notices: notices.length, body };
    }
    const cause = result.failure.cause;
    const errorName =
      cause instanceof MessagingConnectionError ? "connection" : cause instanceof SlackApiError ? "api" : "other";
    const errorMessage = cause instanceof Error ? cause.message : String(cause);
    return { value: null, errorName, errorMessage, hits, notices: notices.length, body };
  };

  const compare = async (
    label: string,
    make: (api: SlackWebApi) => Effect.Effect<unknown, MessagingAdapterError>,
    extra?: (native: RunOutcome, typescript: RunOutcome) => void,
  ): Promise<void> => {
    activeCase = label;
    const native = await runMode("native", make);
    const typescript = await runMode("typescript", make);
    assert.deepEqual(
      {
        value: native.value,
        errorName: native.errorName,
        errorMessage: native.errorMessage,
        hits: native.hits,
        notices: native.notices,
      },
      {
        value: typescript.value,
        errorName: typescript.errorName,
        errorMessage: typescript.errorMessage,
        hits: typescript.hits,
        notices: typescript.notices,
      },
      `${label} differs between native and TypeScript`,
    );
    assert.deepEqual(native.body, typescript.body, `${label} encoded params differ`);
    if (extra) extra(native, typescript);
    cases.push(label);
  };

  try {
    await compare("scopes", (api) => api.authTest());
    await compare("echo", (api) =>
      api.call("chat.postMessage", {
        case: "echo",
        channel: "C1",
        thread_ts: "1.0",
        limit: 5,
        flag: true,
        skipme: null,
        blocks: [{ type: "section", text: { type: "mrkdwn", text: "hi" } }],
      }),
    );
    await compare("auth-error", (api) => api.call("auth.test", { case: "auth-error" }));
    await compare("api-error", (api) => api.call("conversations.info", { case: "api-error", channel: "C1" }));
    await compare("no-error-field", (api) => api.call("chat.update", { case: "no-error-field" }));
    await compare("bad-json", (api) => api.call("chat.update", { case: "bad-json" }));
    await compare(
      "limit-once",
      (api) => api.call("chat.postMessage", { case: "limit-once" }),
      (native) => {
        assert.equal(native.hits, 2);
        assert.equal(native.notices, 0);
      },
    );
    await compare(
      "limit-slow",
      (api) => api.call("chat.postMessage", { case: "limit-slow" }),
      (native) => {
        assert.equal(native.hits, 2);
        assert.equal(native.notices, 1);
      },
    );
    await compare("limit-always", (api) =>
      api.call("chat.postMessage", { case: "limit-always" }, { rateLimitRetries: 0 }),
    );
    await compare("identify-ok", (api) => api.identify(["chat:write", "users:read"]));
    await compare("identify-no-team", (api) => api.identify(["chat:write", "users:read"]));
    await compare("identify-not-a-bot", (api) => api.identify(["chat:write"]));
    await compare("identify-auth-error", (api) => api.identify(["chat:write"]));
    await compare("identify-bots-info-error", (api) => api.identify(["chat:write"]));
    await compare(
      "identify-rate-limited",
      (api) => api.identify(["chat:write"]),
      (native) => {
        assert.equal(native.hits, 3);
        assert.equal(native.notices, 0);
      },
    );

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
