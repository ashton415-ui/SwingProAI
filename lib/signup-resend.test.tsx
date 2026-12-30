import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (as the existing render tests).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P16 — requesting a fresh signup confirmation email (lib/signup-resend.ts, app/(auth)/signup/resend-action.ts,
 * components/ResendConfirmation.tsx; shown on the signup completion screen and the unusable-link notice).
 *
 *   A. The real action -> the real server client factory (utils/supabase/server.ts) -> the installed supabase-js / auth-js 2.107.0,
 *      with the HTTP transport answering as Auth (GoTrue) does. Auth's answer to a signup resend is the same empty 200 for an
 *      unknown address, an already confirmed one and one waiting for confirmation. P16-A1: every other answer Auth can give a
 *      well-formed address may exist only because a confirmation e-mail was needed (the send-path refusals, a mail-service
 *      failure, a gateway or transport failure, an exception, another refusal), so each must give the same object as the empty 200;
 *      only the address-independent request limit is "throttled". Distinct answers only for what the app establishes itself: no
 *      usable address ("invalid", Auth not asked) and no Auth client ("unavailable"). Each request: one call to the resend
 *      endpoint with no redirect of its own, no other Auth call (no account created, no session read, published, replaced or
 *      ended), no cookie write, and nothing logged or leaked.
 *   B. The real form component through a hook runtime (state and refs kept across renders, effects committed with their
 *      dependencies and cleanups, updates made inside a running form action held until it settles, as React does), the real action
 *      and the stubbed transport: nothing is sent when the form appears; one request per press; presses while a request is in
 *      flight or during the wait after an answer send nothing; the answers' copy, focus and wait. P16-A1: for ordinary success,
 *      send-path refusals and ambiguous failures the page, the announcement, the focus and the wait are identical.
 *   C. Wiring and source guards: where the form appears, and what the action and form may not do.
 * Nothing reaches a network: the transport is a stub, and the configured Auth URL is a closed loopback port. Synthetic canary
 * values are generated per run. The browser behaviour itself is covered by the P16 and P16-A1 local journeys.
 */

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  i: 0,
  effects: [] as Array<{ slot: number; fn: () => unknown; deps: unknown[] | undefined }>,
  committed: new Map<number, { deps: unknown[] | undefined; cleanup: unknown }>(),
  formPending: false,
  holding: 0,
  held: [] as (() => void)[],
  cookieWrites: [] as string[],
  cookieValues: {} as Record<string, string>,
  onClient: null as null | ((client: unknown) => void),
  failClient: false,
  loseCall: false as false | "throw" | "empty",
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  function useState(init: unknown) {
    const i = hooks.i++;
    if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
    const set = (v: unknown) => {
      const apply = () => { hooks.slots[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(hooks.slots[i]) : v; };
      if (hooks.holding) hooks.held.push(apply); else apply();
    };
    return [hooks.slots[i], set];
  }
  function useRef(init: unknown) {
    const i = hooks.i++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
    return hooks.slots[i];
  }
  function useEffect(fn: () => unknown, deps?: unknown[]) {
    hooks.effects.push({ slot: hooks.i++, fn, deps });
  }
  return { ...actual, default: actual, useState, useRef, useEffect };
});
vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return { ...actual, useFormStatus: () => ({ pending: hooks.formPending, data: null, method: null, action: null }) };
});
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (p: Record<string, unknown>) => createElement("a", { ...p, href: p.href }) };
});
// the request cookie store a Server Action reads and writes through: reads find only what a test planted, writes are recorded
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => (name in hooks.cookieValues ? { name, value: hooks.cookieValues[name] } : undefined),
    getAll: () => Object.entries(hooks.cookieValues).map(([name, value]) => ({ name, value })),
    has: (name: string) => name in hooks.cookieValues,
    set: (name: string) => { hooks.cookieWrites.push(`set:${name}`); },
    delete: (name: string) => { hooks.cookieWrites.push(`delete:${name}`); },
  }),
  headers: () => {
    const jar = Object.entries(hooks.cookieValues);
    return new Headers(jar.length === 0 ? {} : { cookie: jar.map(([name, value]) => `${name}=${value}`).join("; ") });
  },
}));
// the real server client factory, unchanged; each client it builds is shown to the test
vi.mock("@/utils/supabase/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/utils/supabase/server")>();
  return {
    ...real,
    createClient: async () => {
      if (hooks.failClient) throw new Error("client construction failed");
      const client = await real.createClient();
      hooks.onClient?.(client);
      return client;
    },
  };
});
// the real action; with `loseCall` the form's call to it fails ("throw") as a Server Action call does when the browser cannot reach
// the app, or resolves with nothing ("empty") as Next 14.2's client does for an answer that is not the action's own
vi.mock("@/app/(auth)/signup/resend-action", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/(auth)/signup/resend-action")>();
  return {
    ...real,
    resendConfirmationAction: async (formData: FormData) => {
      if (hooks.loseCall === "throw") throw new TypeError("Failed to fetch");
      if (hooks.loseCall === "empty") return undefined;
      return real.resendConfirmationAction(formData);
    },
  };
});

import { resendConfirmationAction } from "@/app/(auth)/signup/resend-action";
import ResendConfirmation from "@/components/ResendConfirmation";
import { RESEND_AUTH_DEADLINE_MS, RESEND_COOLDOWN_MS, RESEND_COPY, interpretResendResult, isEmailAddress, isFrameworkSignal, shownOutcome, startsCooldown, withinDeadline } from "@/lib/signup-resend";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (rel: string) => source(rel).replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

// the copy, written out independently (an oracle, not imported from the source)
const COPY = {
  heading: "Need a new confirmation email?",
  intro: "Enter the email address you signed up with to request a new confirmation link.",
  label: "Email address",
  button: "Resend confirmation email",
  pending: "Requesting a new email…",
  requested:
    "Request received. If this address still needs confirming, look for a new confirmation email in the next few minutes and use the newest one. Nothing yet? Check the address above and your spam folder, then try again. Already confirmed? Sign in instead.",
  throttled: "Too many requests right now. Wait a few minutes, then try again.",
  invalid: "Enter the full email address you signed up with, then try again.",
  unavailable: "We couldn't confirm that your request went through. Try again in a moment, and check your connection if this keeps happening.",
  wait: "You can request another email in about a minute.",
};

// ── synthetic canaries (per run) and Auth-shaped answers ────────────────────────────────────────────────────────
// addresses are assembled at run time, so no address is written out in this file
const at = (local: string, domain: string) => `${local}@${domain}`;
const C = {
  email: at(`golfer-${randomUUID()}`, "example.invalid"),
  accessToken: `p16-access-${randomUUID()}`,
  refreshToken: `p16-refresh-${randomUUID()}`,
  providerText: `p16-provider-text-${randomUUID()}`,
};
const CANARIES = Object.values(C).flatMap((v) => [v, encodeURIComponent(v)]);
const leaked = (text: string) => CANARIES.filter((v) => text.includes(v));
const SUPABASE_URL = "http://127.0.0.1:1"; // a closed loopback port: an unstubbed request could not leave the machine
const RESEND_URL = `${SUPABASE_URL}/auth/v1/resend`;
const VERSIONED = { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" };
const LEGACY = { "content-type": "application/json" };
type Answer = () => Response;
const reply = (status: number, body: unknown, headers: Record<string, string> = VERSIONED): Answer => () =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

// Auth (GoTrue v2.196, internal/api/resend.go) answers a signup resend with the same empty JSON object whether the address is
// unknown, already confirmed, or waiting for confirmation (only then is an e-mail sent). The app must not be able to tell them apart.
const ACCEPTED: Array<[string, Answer]> = [
  ["an unknown address (no account)", reply(200, {})],
  ["an already confirmed address", reply(200, {})],
  ["an address waiting for confirmation (an e-mail is sent)", reply(200, {})],
  ["an accepted answer without the API-version header", reply(200, {}, LEGACY)],
];
// Review round 2 (security F1/F2): refusals Auth can give only on its send path, that is only for an address whose account is waiting
// for confirmation. Each must look exactly like an accepted request, or the answer would say that such an account exists.
const SEND_PATH: Array<[string, Answer]> = [
  ["the per-address minimum interval (429 over_email_send_rate_limit)",
    reply(429, { code: "over_email_send_rate_limit", message: `For security purposes, you can only request this after 37 seconds. ${C.providerText}` })],
  ["the project's e-mail budget (429 over_email_send_rate_limit)", reply(429, { code: "over_email_send_rate_limit", message: `Email rate limit exceeded ${C.email}` })],
  ["a send-path 429 in the pre-2024 body (code in error_code)", reply(429, { code: 429, error_code: "over_email_send_rate_limit", msg: C.providerText }, LEGACY)],
  ["a 429 with no code (its source cannot be told apart)", reply(429, { message: C.providerText })],
  ["a recipient the project's mailer will not serve (400 email_address_not_authorized)", reply(400, { code: "email_address_not_authorized", message: C.providerText })],
  ["the mailer's own address check (400 email_address_invalid; review round 3)", reply(400, { code: "email_address_invalid", message: C.providerText })],
];
// P16-A1 (the publication blocker): failures that can follow Auth's decision to send an e-mail, so they too can happen only for a
// waiting account (a mail outage meets only the addresses Auth tries to e-mail), and answers whose source the app cannot establish.
// In P16 these were "unavailable": a different copy, styling and no wait. Each must now look exactly like an accepted request.
const AMBIGUOUS: Array<[string, Answer]> = [
  ["a mail-service failure while sending (500 unexpected_failure, \"Error sending confirmation email\")",
    reply(500, { code: "unexpected_failure", message: `Error sending confirmation email ${C.email}` })],
  ["a mail-service failure in the pre-2024 body (500, code in error_code)", reply(500, { code: 500, error_code: "unexpected_failure", msg: C.providerText }, LEGACY)],
  ["a bad gateway while sending (502, retryable in the SDK)", reply(502, { message: C.providerText })],
  ["service unavailable (503, retryable in the SDK)", reply(503, { message: C.providerText })],
  ["a gateway timeout (504, text body)", reply(504, `upstream timed out ${C.providerText}`, { "content-type": "text/plain" })],
  ["a format refusal for an address the app accepts (400 validation_failed)", reply(400, { code: "validation_failed", message: `Unable to validate email address: invalid format ${C.email}` })],
  ["another refusal with an unknown code (422)", reply(422, { code: `p16a1-unknown-${randomUUID()}`, message: C.providerText })],
  ["a refusal whose body is not JSON (403, text/html)", reply(403, `<html>${C.providerText}</html>`, { "content-type": "text/html" })],
  ["a 200 whose body is not JSON", reply(200, `<html>${C.providerText}</html>`, { "content-type": "text/html" })],
  ["a transport failure (the request was made but never answered)", () => { throw new TypeError("fetch failed"); }],
  ["an exception inside the SDK after the request (an unreadable transport answer)", (() => null) as unknown as Answer],
];
// a limit that does not depend on the address
const THROTTLED: Array<[string, Answer]> = [
  ["the request rate limit (429 over_request_rate_limit)", reply(429, { code: "over_request_rate_limit", message: C.providerText })],
  ["the request rate limit in the pre-2024 body (code in error_code)", reply(429, { code: 429, error_code: "over_request_rate_limit", msg: C.providerText }, LEGACY)],
];

// ── the boundary: transport stub, per-request clients, console ────────────────────────────────────────────────
type Sent = { url: string; method: string; body: string | null; cookie: boolean; referer?: boolean; authorization?: string | null };
let sent: Sent[] = [];
function serve(answer: Answer | (() => never)) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const h = new Headers(init?.headers);
    sent.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : null, cookie: h.has("cookie"), referer: h.has("referer"),
      authorization: h.get("authorization") });
    return answer();
  });
}
// every public Auth method that would create an account, sign in, read, keep, refresh or end a session, or make another Auth
// request; each call on a real per-request client is recorded
const WATCHED = ["signUp", "setSession", "refreshSession", "signInWithPassword", "signInWithOtp", "signInWithIdToken", "signInAnonymously", "signOut",
  "exchangeCodeForSession", "getSession", "getUser", "updateUser", "resend", "verifyOtp", "reauthenticate", "startAutoRefresh", "resetPasswordForEmail"];
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 10)); };
let authCalls: string[] = [];
let clients: Array<Record<string, unknown>> = [];
function instrument(client: unknown) {
  const auth = (client as { auth: Record<string, unknown> }).auth;
  clients.push(auth);
  for (const name of WATCHED) {
    const original = auth[name];
    if (typeof original !== "function") continue;
    auth[name] = (...args: unknown[]) => { authCalls.push(name); return (original as (...a: unknown[]) => unknown).apply(auth, args); };
  }
}
let logged: Array<{ method: string; args: unknown[] }> = [];
const CONSOLE = ["log", "info", "warn", "error", "debug", "trace"] as const;
const logLeaks = () => leaked(JSON.stringify(logged.map((l) => l.args.map(String))));

beforeEach(() => {
  hooks.slots = [];
  hooks.i = 0;
  hooks.effects = [];
  hooks.committed = new Map();
  hooks.formPending = false;
  hooks.holding = 0;
  hooks.held = [];
  hooks.cookieWrites = [];
  hooks.cookieValues = {};
  hooks.onClient = instrument;
  hooks.failClient = false;
  hooks.loseCall = false;
  sent = [];
  authCalls = [];
  clients = [];
  logged = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "p16-synthetic-anon-key-not-a-secret");
  vi.stubGlobal("fetch", async () => { throw new Error("no transport answer arranged"); });
  for (const m of CONSOLE) vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { logged.push({ method: m, args }); });
  // the component's timers go through window.setTimeout / clearTimeout (whichever clock is current); each is cleared after the test
  (globalThis as Record<string, unknown>).window = {
    setTimeout: (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); windowTimers.push(t); return t; },
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  };
});
const windowTimers: Array<ReturnType<typeof setTimeout>> = [];
afterEach(() => {
  vi.useRealTimers();
  for (const t of windowTimers.splice(0)) clearTimeout(t);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (globalThis as Record<string, unknown>).window;
});

const formData = (email: string | null = C.email) => {
  const fd = new FormData();
  if (email !== null) fd.set("email", email);
  return fd;
};
// what the one request carried (booleans and key names only) and where it went
function sentRecord() {
  return sent.map((s) => {
    const body = (() => { try { return JSON.parse(s.body ?? "null"); } catch { return null; } })();
    const u = new URL(s.url);
    return { url: `${u.origin}${u.pathname}` === RESEND_URL ? "the resend endpoint" : "OTHER", query: Array.from(u.searchParams.keys()), method: s.method,
      bodyKeys: Object.keys(body ?? {}).sort(), email: body?.email === C.email, type: body?.type ?? null, cookie: s.cookie, referer: s.referer ?? false };
  });
}
// no redirect of its own (no redirect_to query), no Referer and no cookie: Auth uses the Site URL, as for the signup itself
const ONE_RESEND = [{ url: "the resend endpoint", query: [], method: "POST", bodyKeys: ["email", "gotrue_meta_security", "type"], email: true, type: "signup", cookie: false, referer: false }];

// ── A. the real action through the installed SDK ─────────────────────────────────────────────────────────────────
describe("A. the action through the installed SDK (auth-js 2.107.0), HTTP transport stubbed", () => {
  it.each(ACCEPTED)("[behavior] %s: requested; one resend request with no redirect of its own; no other Auth call, no cookie, nothing logged or leaked", async (_, answer) => {
    serve(answer);
    const result = await resendConfirmationAction(formData());
    await flush();
    const json = JSON.stringify(result);
    expect({ json, leaked: leaked(json), sent: sentRecord(), authCalls, cookieWrites: hooks.cookieWrites, logged: logged.length, clients: clients.length })
      .toEqual({ json: '{"outcome":"requested"}', leaked: [], sent: ONE_RESEND, authCalls: ["resend"], cookieWrites: [], logged: 0, clients: 1 });
    // the per-request client keeps nothing beyond this request
    expect({ persistSession: clients[0].persistSession, autoRefreshToken: clients[0].autoRefreshToken }).toEqual({ persistSession: false, autoRefreshToken: false });
  });

  it.each(SEND_PATH)("[behavior] review round 2: %s is answered exactly like an accepted request (only a waiting account reaches it)", async (_, answer) => {
    serve(answer);
    const result = await resendConfirmationAction(formData());
    await flush();
    const json = JSON.stringify(result);
    expect({ json, leaked: leaked(json), sent: sentRecord(), authCalls, cookieWrites: hooks.cookieWrites, logged: logged.length })
      .toEqual({ json: '{"outcome":"requested"}', leaked: [], sent: ONE_RESEND, authCalls: ["resend"], cookieWrites: [], logged: 0 });
  });

  it.each(AMBIGUOUS)("[behavior] P16-A1: %s is answered exactly like an accepted request; never the provider's text", async (_, answer) => {
    serve(answer);
    const result = await resendConfirmationAction(formData());
    await flush();
    const json = JSON.stringify(result);
    expect({ json, leaked: leaked(json), sent: sentRecord(), authCalls, cookieWrites: hooks.cookieWrites })
      .toEqual({ json: '{"outcome":"requested"}', leaked: [], sent: ONE_RESEND, authCalls: ["resend"], cookieWrites: [] });
    // only the installed SDK's own transport log may appear, and it never carries the address or the provider's text
    expect(logLeaks()).toEqual([]);
  });

  it("[behavior] P16-A1: ordinary success, every send-path refusal and every ambiguous failure return the same object, byte for byte", async () => {
    const out: string[] = [];
    for (const [, answer] of [...ACCEPTED, ...SEND_PATH, ...AMBIGUOUS]) {
      serve(answer);
      const result = await resendConfirmationAction(formData());
      expect(Object.keys(result)).toEqual(["outcome"]);
      out.push(JSON.stringify(result));
    }
    await flush();
    expect(out).toHaveLength(ACCEPTED.length + SEND_PATH.length + AMBIGUOUS.length);
    expect(new Set(out)).toEqual(new Set(['{"outcome":"requested"}']));
    expect(sent).toHaveLength(out.length);
  });

  it.each(THROTTLED)("[behavior] %s (does not depend on the address): throttled; never the provider's text or wait time", async (_, answer) => {
    serve(answer);
    const result = await resendConfirmationAction(formData());
    await flush();
    const json = JSON.stringify(result);
    expect({ json, leaked: leaked(json), sent: sentRecord(), authCalls, cookieWrites: hooks.cookieWrites, logged: logged.length })
      .toEqual({ json: '{"outcome":"throttled"}', leaked: [], sent: ONE_RESEND, authCalls: ["resend"], cookieWrites: [], logged: 0 });
  });

  it("[behavior] the server client cannot be built (the app's own failure, before Auth is asked): unavailable, and nothing is sent", async () => {
    hooks.failClient = true;
    serve(ACCEPTED[0][1]);
    expect(JSON.stringify(await resendConfirmationAction(formData()))).toBe('{"outcome":"unavailable"}');
    expect(sent).toHaveLength(0);
  });

  it("[behavior] no address (missing, empty or blank), a malformed one, or no FormData: invalid, and Auth is not asked", async () => {
    serve(ACCEPTED[0][1]);
    const malformed = ["plain", at("golfer", ""), at("", "example.invalid"), at("two words", "example.invalid"), at("golfer", "example..invalid"),
      at("golfer", "-example.invalid"), at(at("golfer", ""), "example.invalid"), at("gölfer", "example.invalid"), at("g".repeat(310), "example.invalid"),
      at("g".repeat(240), "example.invalid")]; // 256 characters: Auth's own limit is 255
    for (const fd of [formData(null), formData(""), formData("   "), ...malformed.map((m) => formData(m))]) {
      expect(JSON.stringify(await resendConfirmationAction(fd))).toBe('{"outcome":"invalid"}');
    }
    for (const input of [{}, null, "email=x"]) expect(JSON.stringify(await resendConfirmationAction(input as unknown as FormData))).toBe('{"outcome":"invalid"}');
    await flush();
    expect({ sent: sent.length, clients: clients.length, authCalls }).toEqual({ sent: 0, clients: 0, authCalls: [] });
  });

  it("[behavior] P16-A1 (security review): Auth not answering within the deadline (a stalled mail send) gets the neutral answer at the deadline; the late answer changes nothing", async () => {
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : null, cookie: false });
      return new Promise<Response>((r) => { release = r; });
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let settled: unknown = "pending";
    void resendConfirmationAction(formData()).then((r) => { settled = r; });
    for (let i = 0; i < 50 && sent.length === 0; i++) await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RESEND_AUTH_DEADLINE_MS - 1);
    expect(settled).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(JSON.stringify(settled)).toBe('{"outcome":"requested"}');
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    release(reply(500, { code: "unexpected_failure", message: `Error sending confirmation email ${C.email}` })());
    await flush();
    expect({ sent: sent.length, authCalls, cookieWrites: hooks.cookieWrites, settled: JSON.stringify(settled), leaked: logLeaks() })
      .toEqual({ sent: 1, authCalls: ["resend"], cookieWrites: [], settled: '{"outcome":"requested"}', leaked: [] });
    // the deadline sits well below the hosting platform's 15-second function limit
    expect(RESEND_AUTH_DEADLINE_MS).toBeGreaterThanOrEqual(5_000);
    expect(RESEND_AUTH_DEADLINE_MS).toBeLessThanOrEqual(10_000);
  });

  it("[behavior] an answer within the deadline clears its timer", async () => {
    serve(AMBIGUOUS[0][1]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let settled: unknown = "pending";
    void resendConfirmationAction(formData()).then((r) => { settled = r; });
    for (let i = 0; i < 50 && settled === "pending"; i++) await vi.advanceTimersByTimeAsync(0);
    expect({ settled: JSON.stringify(settled), timers: vi.getTimerCount() }).toEqual({ settled: '{"outcome":"requested"}', timers: 0 });
  });

  it("[behavior] every well-formed address is sent (the field's own rule, which Auth applies at signup)", async () => {
    serve(ACCEPTED[0][1]);
    const wellFormed = [at("o'brien+golf", "sub.example.invalid"), at("x.y_z-1", "a-b.example.invalid"), at("GOLFER", "EXAMPLE.INVALID"), at("g", "localhost")];
    for (const e of wellFormed) expect(JSON.stringify(await resendConfirmationAction(formData(e)))).toBe('{"outcome":"requested"}');
    expect(sent.map((s) => JSON.parse(s.body ?? "{}").email)).toEqual(wellFormed);
  });

  it("[behavior] the typed address is sent as typed, without surrounding spaces", async () => {
    serve(ACCEPTED[0][1]);
    await resendConfirmationAction(formData(`  ${C.email}  `));
    expect(sentRecord()).toEqual(ONE_RESEND);
  });

  it("[behavior] a signed-in golfer's request: the stored session is neither read through Auth nor written, replaced or ended", async () => {
    // a session cookie as the browser stores it (the layout's bare key; Auth's own shape); the server client may attach its access
    // token, as for every request it makes, but nothing about the session changes
    hooks.cookieValues = {
      "sb-127-auth-token": encodeURIComponent(JSON.stringify({ access_token: C.accessToken, refresh_token: C.refreshToken, token_type: "bearer", expires_in: 3600, expires_at: null, user: { id: randomUUID() } })),
    };
    for (const [, answer] of [ACCEPTED[2], THROTTLED[0], AMBIGUOUS[0]]) {
      serve(answer);
      await resendConfirmationAction(formData());
    }
    await flush();
    expect({ cookieWrites: hooks.cookieWrites, authCalls, requests: sentRecord().map((s) => s.url), cookieSent: sent.some((s) => s.cookie) })
      .toEqual({ cookieWrites: [], authCalls: ["resend", "resend", "resend"], requests: ["the resend endpoint", "the resend endpoint", "the resend endpoint"], cookieSent: false });
    expect(logLeaks()).toEqual([]);
  });

  it("[behavior] a stored session whose access token is unusable (not a token, or expired): the request is made the same way and nothing is written", async () => {
    for (const token of ["not-a-token", "eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjF9.c2ln"]) {
      hooks.cookieValues = { "sb-127-auth-token": encodeURIComponent(JSON.stringify({ access_token: token, refresh_token: C.refreshToken, token_type: "bearer", expires_in: 3600, expires_at: null, user: { id: randomUUID() } })) };
      serve(ACCEPTED[0][1]);
      expect(JSON.stringify(await resendConfirmationAction(formData()))).toBe('{"outcome":"requested"}');
    }
    await flush();
    // the server client attaches the cookie's access token as the bearer of every request it makes (as for the signup itself); the
    // P16 journey records that Auth's resend answers the same whatever the bearer (auth-resend-ignores-the-bearer)
    expect({ cookieWrites: hooks.cookieWrites, authCalls, requests: sentRecord().map((s) => s.url), bearers: sent.map((s) => (s.authorization ?? "").startsWith("Bearer ")) })
      .toEqual({ cookieWrites: [], authCalls: ["resend", "resend"], requests: ["the resend endpoint", "the resend endpoint"], bearers: [true, true] });
  });

  it("[behavior] scripted calls: each direct call is one Auth request (no server-side limit; Auth's own limits apply)", async () => {
    serve(ACCEPTED[0][1]);
    for (let i = 0; i < 5; i++) await resendConfirmationAction(formData());
    expect(sent).toHaveLength(5);
  });

  it("[behavior] Next's own control flow is rethrown, never turned into an outcome", async () => {
    vi.stubGlobal("fetch", async () => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }); });
    // the SDK wraps a rejected transport into its own error, so the redirect cannot reach the action from here (Auth was asked, so
    // the answer is the neutral one); the helper decides
    expect(JSON.stringify(await resendConfirmationAction(formData()))).toBe('{"outcome":"requested"}');
    expect(isFrameworkSignal({ digest: "NEXT_REDIRECT;replace;/login;307;" })).toBe(true);
    expect(isFrameworkSignal({ digest: "NEXT_NOT_FOUND" })).toBe(true);
    for (const x of [null, undefined, "NEXT_REDIRECT", { digest: "NEXT_REDIRECT;replace;;307;" }, { digest: "NEXT_REDIRECT;other;/x;307;" }, { digest: "NEXT_REDIRECT;push;/x;200;" }, { digest: 1 }, new Error("x")]) {
      expect(isFrameworkSignal(x)).toBe(false);
    }
  });
});

describe("A2. the outcome mappings, read field by field", () => {
  it("interpretResendResult: only Auth's request limit (429 over_request_rate_limit) is throttled; every other answer is requested", () => {
    expect(interpretResendResult({ data: { user: null, session: null }, error: null })).toBe("requested");
    expect(interpretResendResult({ error: { status: 429, code: "over_request_rate_limit", message: C.providerText } })).toBe("throttled");
    // P16-A1: every other status and code, including the mail-service failure P16 showed as unavailable
    const codes = ["over_email_send_rate_limit", "email_address_not_authorized", "email_address_invalid", "validation_failed", "unexpected_failure", "anything", undefined, 429];
    for (const status of [0, 200, 400, 401, 403, 404, 422, 429, 500, 502, 503, 504, "429", undefined]) {
      for (const c of codes) expect(interpretResendResult({ error: { status, code: c } })).toBe("requested");
    }
    expect(interpretResendResult({ error: { status: 500, code: "unexpected_failure", message: "Error sending confirmation email" } })).toBe("requested");
    // the request limit's code without a 429, or a message that names a limit, decides nothing
    for (const status of [400, 500, "429", undefined]) expect(interpretResendResult({ error: { status, code: "over_request_rate_limit" } })).toBe("requested");
    expect(interpretResendResult({ error: { status: 429, message: "over_request_rate_limit" } })).toBe("requested");
    for (const x of [null, undefined, "x", 1, {}, { data: {} }, { error: undefined }, { error: "boom" }, { error: 429 }]) expect(interpretResendResult(x)).toBe("requested");
    // a tracking proxy: no other field is read
    const read: string[] = [];
    const spy = (o: object, name: string) => new Proxy(o, { get: (t, k) => { read.push(`${name}.${String(k)}`); return (t as Record<string | symbol, unknown>)[k]; }, has: (t, k) => { read.push(`${name} has ${String(k)}`); return k in t; } });
    interpretResendResult(spy({ data: { user: null }, error: spy({ status: 429, code: "x", message: "y", name: "z" }, "error") }, "result"));
    expect(read).toEqual(["result.error", "error.status", "error.code"]);
  });

  it("shownOutcome accepts only the action's own fixed values; anything else (a lost or unreadable call) is unavailable", () => {
    for (const o of ["requested", "throttled", "invalid", "unavailable"]) expect(shownOutcome({ outcome: o })).toBe(o);
    for (const x of [undefined, null, {}, { outcome: "continue" }, { outcome: "REQUESTED" }, "requested", { outcome: ["requested"] }]) {
      expect(shownOutcome(x)).toBe("unavailable");
    }
  });

  it("P16-A1: the wait follows exactly the answers that follow a request to Auth", () => {
    expect({ requested: startsCooldown("requested"), throttled: startsCooldown("throttled"), invalid: startsCooldown("invalid"), unavailable: startsCooldown("unavailable") })
      .toEqual({ requested: true, throttled: true, invalid: false, unavailable: false });
  });

  it("withinDeadline: the call's own result or failure inside the deadline; undefined after it; the timer always cleared; a late failure handled", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(await withinDeadline(Promise.resolve("own"), 1000)).toBe("own");
    expect(vi.getTimerCount()).toBe(0);
    await expect(withinDeadline(Promise.reject(new Error("boom")), 1000)).rejects.toThrow("boom");
    expect(vi.getTimerCount()).toBe(0);
    let late!: (v: string) => void;
    let out: unknown = "pending";
    void withinDeadline(new Promise<string>((r) => { late = r; }), 1000).then((v) => { out = v; });
    await vi.advanceTimersByTimeAsync(999);
    expect(out).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(out).toBeUndefined();
    late("too late");
    await vi.advanceTimersByTimeAsync(0);
    expect(out).toBeUndefined();
    let fail!: (e: Error) => void;
    const q = withinDeadline(new Promise<string>((_, rej) => { fail = rej; }), 10);
    await vi.advanceTimersByTimeAsync(10);
    expect(await q).toBeUndefined();
    fail(new Error("late failure")); // handled by the race inside withinDeadline: vitest would report an unhandled rejection otherwise
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("isEmailAddress: the HTML standard's valid e-mail address, decided from the text alone", () => {
    for (const ok of [C.email, at("o'brien+golf", "sub.example.invalid"), at("g", "localhost"), at("G.O-L_F", "EXAMPLE.INVALID"), at("a".repeat(64), `${"b".repeat(63)}.invalid`),
      at("g".repeat(239), "example.invalid")]) { // 255 characters: Auth's own limit
      expect(isEmailAddress(ok)).toBe(true);
    }
    for (const bad of ["", " ", "plain", at("g", ""), at("", "x.invalid"), at("g h", "x.invalid"), at("g", "x..invalid"), at("g", "-x.invalid"), at("g", "x-.invalid"),
      at("g", `${"b".repeat(64)}.invalid`), at(at("g", ""), "x.invalid"), `${at("g", "x.invalid")} `, at("gö", "x.invalid"), at("g".repeat(320), "x.invalid"),
      at("g".repeat(240), "example.invalid")]) { // 256 characters
      expect(isEmailAddress(bad)).toBe(false);
    }
  });
});

// ── B. the form, through the real action and the installed SDK ──────────────────────────────────────────────────
type El = React.ReactElement<Record<string, unknown>>;
const FORWARD_REF = Symbol.for("react.forward_ref");
const focusLog: string[] = [];
function expand(node: unknown): unknown[] {
  if (node == null || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  if (Array.isArray(node)) return node.flatMap(expand);
  const el = node as El;
  const type = el.type as unknown;
  if (type === React.Fragment) return expand(el.props.children);
  if (typeof type === "function") return expand((type as (p: unknown) => unknown)(el.props));
  if (type && typeof type === "object" && (type as { $$typeof?: symbol }).$$typeof === FORWARD_REF) {
    return expand((type as { render: (p: unknown, r: unknown) => unknown }).render(el.props, null));
  }
  if (typeof type === "string") {
    const { children, ...props } = el.props;
    const ref = (el as unknown as { ref?: unknown }).ref;
    if (ref && typeof ref === "object" && "current" in ref) {
      (ref as { current: unknown }).current = { id: props.id ?? null, focus: () => { focusLog.push(String(props.id ?? type)); } };
    }
    return [React.createElement(type, props, ...(expand(children) as React.ReactNode[]))];
  }
  throw new Error(`unexpected element type ${String(type)}`);
}
function markup(nodes: unknown[]): React.ReactNode[] {
  return nodes.map((n) => {
    if (!n || typeof n !== "object") return n as React.ReactNode;
    const { children, ...props } = (n as El).props;
    const kept = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== "function"));
    const kids = Array.isArray(children) ? children : children === undefined ? [] : [children];
    return React.createElement((n as El).type as string, kept, ...markup(kids));
  });
}
let mounted = true;
function render() {
  hooks.i = 0;
  hooks.effects = [];
  const nodes = mounted ? expand(React.createElement(ResendConfirmation as unknown as React.FC)) : [];
  return { nodes, html: renderToStaticMarkup(React.createElement(React.Fragment, null, ...markup(nodes))) };
}
function all(nodes: unknown[], pred: (e: El) => boolean, out: El[] = []): El[] {
  for (const n of nodes) {
    if (!n || typeof n !== "object") continue;
    const e = n as El;
    if (pred(e)) out.push(e);
    const kids = e.props.children;
    all(Array.isArray(kids) ? kids : [kids], pred, out);
  }
  return out;
}
function textOf(e: unknown): string {
  if (e == null || typeof e === "boolean") return "";
  if (typeof e === "string" || typeof e === "number") return String(e);
  if (Array.isArray(e)) return e.map(textOf).join("");
  return textOf((e as El).props.children);
}
const BODY = { id: "body" };
// commits the latest render's effects as React does: an effect runs when it is new or its dependencies changed (after its previous
// cleanup), and the cleanup of an effect no longer rendered runs. Returns what received focus.
function commit(active: unknown = BODY) {
  focusLog.length = 0;
  (globalThis as Record<string, unknown>).document = { body: BODY, activeElement: active };
  try {
    const now = new Set(hooks.effects.map((e) => e.slot));
    for (const [slot, c] of Array.from(hooks.committed)) {
      if (now.has(slot)) continue;
      if (typeof c.cleanup === "function") (c.cleanup as () => void)();
      hooks.committed.delete(slot);
    }
    for (const e of hooks.effects) {
      const prev = hooks.committed.get(e.slot);
      const changed = !prev || !e.deps || !prev.deps || e.deps.length !== prev.deps.length || e.deps.some((d, k) => !Object.is(d, prev.deps![k]));
      if (!changed) continue;
      if (prev && typeof prev.cleanup === "function") (prev.cleanup as () => void)();
      hooks.committed.set(e.slot, { deps: e.deps, cleanup: e.fn() });
    }
  } finally {
    delete (globalThis as Record<string, unknown>).document;
  }
  return [...focusLog];
}
/** renders and commits, as the browser would show the form after each change */
function show(active: unknown = BODY) {
  const r = render();
  return { ...r, focused: commit(active) };
}
const theForm = (nodes: unknown[]) => { const f = all(nodes, (e) => e.type === "form"); expect(f).toHaveLength(1); return f[0]; };
const theButton = (nodes: unknown[]) => { const b = all(nodes, (e) => e.type === "button"); expect(b).toHaveLength(1); return b[0]; };
const answerOf = (nodes: unknown[]) => all(nodes, (e) => e.props.id === "resend-result").map((r) => ({ role: r.props.role, text: textOf(r).trim(), tabIndex: r.props.tabIndex }));
const answerClass = (nodes: unknown[]) => all(nodes, (e) => e.props.id === "resend-result").map((r) => String(r.props.className));
const progress = (nodes: unknown[]) => all(nodes, (e) => e.props.role === "status" && e.props.className === "sr-only").map(textOf).join("|");
// the button holds both labels in one grid cell (review round 2, UX S1): the shown one is the label span without `invisible`
const labelSpans = (b: El) => all([b], (e) => e.type === "span" && /\brow-start-1\b/.test(String(e.props.className ?? "")));
const shownLabel = (b: El) => labelSpans(b).filter((s) => !/\binvisible\b/.test(String(s.props.className))).map((s) => textOf(s).trim()).join("|");
const buttonState = (nodes: unknown[]) => { const b = theButton(nodes); return { disabled: b.props.disabled, busy: b.props["aria-busy"], text: shownLabel(b) }; };
// runs the form's own action the way React runs one: pending while it runs, updates held until it settles
async function press(fd = formData()) {
  const action = theForm(render().nodes).props.action as (f: FormData) => Promise<void>;
  hooks.formPending = true;
  hooks.holding++;
  try {
    await action(fd);
  } finally {
    hooks.holding--;
    if (!hooks.holding) { hooks.held.splice(0).forEach((apply) => apply()); hooks.formPending = false; }
  }
}
/**
 * Everything a golfer sees, hears and can do after one press, from a freshly shown form: the action's return value for the same
 * answer, the page (markup, including the answer's styling), the announcement and where focus went, the button and its wait line,
 * whether a press during the wait sends anything, and when the button can send again.
 */
async function observe(answer: Answer | (() => never)) {
  hooks.slots = []; hooks.committed = new Map(); hooks.effects = [];
  serve(answer);
  const returned = JSON.stringify(await resendConfirmationAction(formData()));
  sent = [];
  authCalls = [];
  await press();
  const requests = sent.length;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const after = show(BODY);
    await (theForm(render().nodes).props.action as (f: FormData) => Promise<void>)(formData()); // Enter during the wait
    const pressDuringWait = sent.length - requests;
    vi.advanceTimersByTime(RESEND_COOLDOWN_MS - 1);
    const justBefore = buttonState(show().nodes).disabled;
    vi.advanceTimersByTime(1);
    const end = show();
    return {
      returned, requests, html: after.html, announced: answerOf(after.nodes), style: answerClass(after.nodes), focused: after.focused,
      button: buttonState(after.nodes), describedBy: theButton(after.nodes).props["aria-describedby"] ?? null,
      waitLine: all(after.nodes, (e) => e.props.id === "resend-wait").map((p) => textOf(p).trim()), pressDuringWait,
      disabledAtCooldownMinus1ms: justBefore, buttonAtCooldown: buttonState(end.nodes), leaked: leaked(after.html),
    };
  } finally {
    vi.useRealTimers();
  }
}

describe("B. the form, through the real action and the installed SDK", () => {
  beforeEach(() => { mounted = true; });

  it("[behavior] appearing sends nothing: no Auth client, no request, with every effect committed", async () => {
    serve(ACCEPTED[0][1]);
    const first = show();
    show();
    await flush();
    expect({ sent: sent.length, clients: clients.length, authCalls, focused: first.focused }).toEqual({ sent: 0, clients: 0, authCalls: [], focused: [] });
  });

  it("[behavior] the form: a named group, a labelled empty email field and the one discoverable button, no answer yet", () => {
    const { nodes, html } = show();
    // a group inside the screen's own named section, not a second landmark (review round 2, UX N6)
    expect(all(nodes, (e) => e.type === "section")).toEqual([]);
    expect(all(nodes, (e) => e.props.role === "group").map((s) => s.props["aria-labelledby"])).toEqual(["resend-heading"]);
    expect(all(nodes, (e) => e.type === "h3").map((h) => [h.props.id, textOf(h).trim()])).toEqual([["resend-heading", COPY.heading]]);
    expect(all(nodes, (e) => e.props.id === "resend-intro").map((p) => textOf(p).trim())).toEqual([COPY.intro]);
    expect(all(nodes, (e) => e.type === "label").map((l) => [l.props.htmlFor, textOf(l).trim()])).toEqual([["resend-email", COPY.label]]);
    expect(all(nodes, (e) => e.type === "input").map((i) => ({ id: i.props.id, type: i.props.type, name: i.props.name, required: i.props.required,
      autoComplete: i.props.autoComplete, describedBy: i.props["aria-describedby"], value: i.props.value ?? null, defaultValue: i.props.defaultValue ?? null })))
      .toEqual([{ id: "resend-email", type: "email", name: "email", required: true, autoComplete: "email", describedBy: "resend-intro", value: null, defaultValue: null }]);
    const button = theButton(nodes);
    expect({ type: button.props.type, ...buttonState(nodes) }).toEqual({ type: "submit", disabled: false, busy: false, text: COPY.button });
    expect(String(button.props.className)).toMatch(/\bmin-h-11\b/);
    expect(String(button.props.className)).toMatch(/focus-visible:outline-2/);
    expect(answerOf(nodes)).toEqual([]);
    expect(progress(nodes)).toBe("");
    expect(html).not.toMatch(/<svg/);
    expect(html).not.toContain("resend-wait");
    // both labels share one grid cell, so the button keeps one height whichever is shown and however it wraps
    expect(labelSpans(button).map((s) => [textOf(s).trim(), /\bcol-start-1\b/.test(String(s.props.className)), /\binvisible\b/.test(String(s.props.className))]))
      .toEqual([[COPY.button, true, false], [COPY.pending, true, true]]);
  });

  it("[behavior] one press sends one request; presses while it is in flight send nothing; the form shows it is busy", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : null, cookie: false });
      await gate;
      return ACCEPTED[0][1]();
    });
    const action = theForm(render().nodes).props.action as (f: FormData) => Promise<void>;
    hooks.formPending = true;
    hooks.holding++;
    const first = action(formData());
    const second = action(formData()); // the same moment, before the disabled button renders
    await new Promise((r) => setTimeout(r, 0));
    const during = show();
    expect(buttonState(during.nodes)).toEqual({ disabled: true, busy: true, text: COPY.pending });
    expect(progress(during.nodes)).toBe(COPY.pending);
    const third = action(formData()); // Enter in the field while pending
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toHaveLength(1);
    release();
    await Promise.all([first, second, third]);
    hooks.holding--;
    hooks.held.splice(0).forEach((apply) => apply());
    hooks.formPending = false;
    await flush();
    expect({ requests: sent.length, authCalls }).toEqual({ requests: 1, authCalls: ["resend"] });
    expect(answerOf(show().nodes)).toEqual([{ role: "alert", text: COPY.requested, tabIndex: -1 }]);
  });

  it("[behavior] accepted: the conditional answer, focus to it, and the button waits a minute before it can send again", async () => {
    serve(ACCEPTED[0][1]);
    await press();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const after = show(BODY);
    expect(answerOf(after.nodes)).toEqual([{ role: "alert", text: COPY.requested, tabIndex: -1 }]);
    expect(after.focused).toEqual(["resend-result"]);
    expect(buttonState(after.nodes)).toEqual({ disabled: true, busy: false, text: COPY.button });
    expect(theButton(after.nodes).props["aria-describedby"]).toBe("resend-wait");
    expect(all(after.nodes, (e) => e.props.id === "resend-wait").map((p) => textOf(p).trim())).toEqual([COPY.wait]);
    // pressing Enter during the wait sends nothing
    await (theForm(render().nodes).props.action as (f: FormData) => Promise<void>)(formData());
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(RESEND_COOLDOWN_MS - 1);
    expect(buttonState(show().nodes).disabled).toBe(true);
    vi.advanceTimersByTime(1);
    const later = show();
    expect(buttonState(later.nodes)).toEqual({ disabled: false, busy: false, text: COPY.button });
    expect(all(later.nodes, (e) => e.props.id === "resend-wait")).toEqual([]);
    expect(answerOf(later.nodes)).toEqual([{ role: "alert", text: COPY.requested, tabIndex: -1 }]);
    vi.useRealTimers();
    await press();
    expect(sent).toHaveLength(2);
  });

  it("[behavior] P16-A1: ordinary success, every send-path refusal and every ambiguous failure look, sound and wait exactly the same", async () => {
    const cases = [...ACCEPTED.slice(0, 3), ...SEND_PATH, ...AMBIGUOUS];
    const seen: Array<[string, Awaited<ReturnType<typeof observe>>]> = [];
    for (const [name, answer] of cases) seen.push([name, await observe(answer)]);
    const ordinary = seen[0][1];
    // what that one observation is: the neutral answer, announced and focused, the minute-long wait, and no provider text
    expect(ordinary).toEqual({
      returned: '{"outcome":"requested"}', requests: 1, html: ordinary.html, announced: [{ role: "alert", text: COPY.requested, tabIndex: -1 }],
      style: [expect.stringMatching(/\btext-gray-200\b.*\bfocus:outline-gray-300\b/)], focused: ["resend-result"], button: { disabled: true, busy: false, text: COPY.button },
      describedBy: "resend-wait", waitLine: [COPY.wait], pressDuringWait: 0, disabledAtCooldownMinus1ms: true,
      buttonAtCooldown: { disabled: false, busy: false, text: COPY.button }, leaked: [],
    });
    expect(ordinary.html).toContain(COPY.requested);
    // no success colour anywhere on the neutral answer, its focus ring included (review: UX SHOULD-FIX 1)
    expect(ordinary.style[0]).not.toMatch(/green|emerald|lime|teal/);
    // every other case is identical to it, field for field (the case named first where it is not)
    for (const [name, o] of seen) expect({ name, ...o }).toEqual({ name, ...ordinary });
    expect(seen).toHaveLength(cases.length);
  });

  it("[behavior] throttled: the wait copy, the button waits a minute, then one more press sends one request", async () => {
    serve(THROTTLED[0][1]);
    await press();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const after = show(BODY);
    expect(answerOf(after.nodes)).toEqual([{ role: "alert", text: COPY.throttled, tabIndex: -1 }]);
    expect(after.focused).toEqual(["resend-result"]);
    expect(buttonState(after.nodes)).toEqual({ disabled: true, busy: false, text: COPY.button });
    expect(all(after.nodes, (e) => e.props.id === "resend-wait")).toEqual([]); // the answer already says to wait
    expect(after.html).not.toContain(C.providerText);
    vi.advanceTimersByTime(RESEND_COOLDOWN_MS);
    expect(buttonState(show().nodes).disabled).toBe(false);
    vi.useRealTimers();
    serve(ACCEPTED[0][1]);
    await press();
    expect(sent).toHaveLength(2);
    expect(answerOf(show().nodes)).toEqual([{ role: "alert", text: COPY.requested, tabIndex: -1 }]);
  });

  it.each([
    ["the browser does not reach the app (the Server Action call fails)", () => { hooks.loseCall = "throw"; }, COPY.unavailable, 0],
    ["the browser gets an answer that is not the action's own (the call resolves with nothing)", () => { hooks.loseCall = "empty"; }, COPY.unavailable, 0],
    ["the app's own Auth client fails before Auth is asked", () => { hooks.failClient = true; }, COPY.unavailable, 0],
  ] as Array<[string, () => void, string, number]>)(
    "[behavior] P16-A1: the app's own failure (%s): its own alert; no wait, so the golfer can try again at once", async (_, arrange, text, requests) => {
      serve(ACCEPTED[0][1]);
      arrange();
      await press();
      const after = show(BODY);
      expect(answerOf(after.nodes)).toEqual([{ role: "alert", text, tabIndex: -1 }]);
      expect(answerClass(after.nodes)).toEqual([expect.stringContaining("text-red-300")]);
      expect(after.focused).toEqual(["resend-result"]);
      expect(buttonState(after.nodes)).toEqual({ disabled: false, busy: false, text: COPY.button });
      expect(after.html).not.toContain("resend-wait");
      expect(sent).toHaveLength(requests);
      hooks.loseCall = false;
      hooks.failClient = false;
      await press();
      expect(sent).toHaveLength(requests + 1);
      expect(answerOf(show().nodes)).toEqual([{ role: "alert", text: COPY.requested, tabIndex: -1 }]);
    });

  it("[behavior] P16-A1: a malformed address that reaches the action (a scripted or unvalidated submission): invalid, no wait, Auth not asked", async () => {
    serve(ACCEPTED[0][1]);
    await press(formData(at("golfer", "")));
    const after = show(BODY);
    expect(answerOf(after.nodes)).toEqual([{ role: "alert", text: COPY.invalid, tabIndex: -1 }]);
    expect(buttonState(after.nodes)).toEqual({ disabled: false, busy: false, text: COPY.button });
    expect({ sent: sent.length, clients: clients.length }).toEqual({ sent: 0, clients: 0 });
    await press();
    expect(sent).toHaveLength(1);
  });

  it("[behavior] an earlier answer is hidden while a new request is pending, so the next one is announced again", async () => {
    hooks.loseCall = "throw";
    await press();
    show();
    hooks.loseCall = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.stubGlobal("fetch", async () => { await gate; return AMBIGUOUS[0][1](); });
    const action = theForm(render().nodes).props.action as (f: FormData) => Promise<void>;
    hooks.formPending = true;
    hooks.holding++;
    const pending = action(formData());
    await new Promise((r) => setTimeout(r, 0));
    expect(answerOf(show().nodes)).toEqual([]);
    release();
    await pending;
    hooks.holding--;
    hooks.held.splice(0).forEach((apply) => apply());
    hooks.formPending = false;
    const after = show(BODY);
    expect(answerOf(after.nodes)).toEqual([{ role: "alert", text: COPY.requested, tabIndex: -1 }]);
    expect(after.focused).toEqual(["resend-result"]);
  });

  it("[behavior] focus that is still on a field or control is left where it is", async () => {
    serve(ACCEPTED[0][1]);
    await press();
    expect(show({ id: "resend-email" }).focused).toEqual([]);
  });

  it("[behavior] leaving the screen during the wait clears its timer", async () => {
    serve(ACCEPTED[0][1]);
    await press();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    show();
    expect(vi.getTimerCount()).toBe(1);
    mounted = false;
    show();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("[behavior] the copy states no fact about the account and promises no e-mail", () => {
    expect(RESEND_COPY).toEqual(COPY);
    // the one mention of a confirmed account is a question to the golfer
    const all_ = Object.values(RESEND_COPY).join(" ").replace("Already confirmed? Sign in instead.", "");
    expect(all_).not.toMatch(/we(?:'|’)ve (?:sent|asked|emailed)|we sent|has been sent|was sent|is on its way|will arrive|should arrive|delivered|check your inbox|account exists|already (?:confirmed|registered)|is confirmed|not registered|no account|doesn(?:'|’)t exist|success|welcome/i);
    // P16-A1: the neutral answer says only that the request was received and what to do; it is true whatever Auth did
    expect(RESEND_COPY.requested).toMatch(/^Request received\. If this address still needs confirming, look for a new confirmation email in the next few minutes and use the newest one\. /);
    expect(RESEND_COPY.requested).toMatch(/Nothing yet\? Check the address above and your spam folder, then try again\. Already confirmed\? Sign in instead\.$/);
    // the app's own failures: no blame on the golfer's connection alone (it also follows a failure on the app's side)
    expect(RESEND_COPY.unavailable).toMatch(/^We couldn't confirm that your request went through\. Try again in a moment/);
    expect(RESEND_COOLDOWN_MS).toBe(60_000);
  });
});

// ── C. wiring and source guards ──────────────────────────────────────────────────────────────────────────────────
describe("C. wiring and source guards", () => {
  const ACTION = "app/(auth)/signup/resend-action.ts";
  const FORM = "components/ResendConfirmation.tsx";
  const LIB = "lib/signup-resend.ts";

  it("[guard] the action: a server action with one Auth call (signup resend), no redirect of its own, no message read, nothing logged, no cookie", () => {
    const src = code(ACTION);
    expect(source(ACTION).startsWith('"use server";')).toBe(true);
    expect(Array.from(source(ACTION).matchAll(/^import .* from "([^"]+)";$/gm)).map((m) => m[1])).toEqual(["@/utils/supabase/server", "@/lib/signup-resend"]);
    expect(src.match(/\.auth\./g)).toHaveLength(1);
    expect(src).toContain('supabase.auth.resend({ type: "signup", email })');
    // P16-A1 (security review): the one Auth call is bounded by the deadline
    expect(src).toContain('withinDeadline(supabase.auth.resend({ type: "signup", email }), RESEND_AUTH_DEADLINE_MS)');
    expect(src).not.toMatch(/emailRedirectTo|redirectTo|redirect_to|options\s*:|captcha/);
    expect(src).not.toMatch(/\.message\b|console\.|redirect\(|next\/navigation|next\/headers|cookies\(|signUp\(|setSession|signOut|signIn|getSession|getUser|refreshSession|verifyOtp|createAdminClient|SERVICE_ROLE/);
    expect(src.match(/export async function /g)).toHaveLength(1);
  });

  it("[guard] P16-A1: once Auth is asked, the only way out is the one mapping (or Next's own control flow)", () => {
    const src = code(ACTION);
    const after = src.slice(src.indexOf("supabase.auth.resend("));
    expect(after.match(/\breturn\b/g)).toEqual(["return"]);
    expect(after).toContain("return { outcome: interpretResendResult(result) };");
    expect(after.match(/\bthrow\b/g)).toEqual(["throw"]);
    expect(after).toContain("if (isFrameworkSignal(error)) throw error;");
    expect(after).not.toMatch(/"(?:unavailable|invalid|throttled|requested)"/);
  });

  it("[guard] the form: a client component whose only request is the golfer's own press, and that keeps nothing", () => {
    const src = code(FORM);
    expect(source(FORM).startsWith('"use client";')).toBe(true);
    expect(src.match(/resendConfirmationAction\(/g)).toHaveLength(1);
    const submit = src.slice(src.indexOf("async function handleSubmit("), src.indexOf("return (", src.indexOf("async function handleSubmit(")));
    expect(submit).toContain("resendConfirmationAction(formData)");
    expect(submit.indexOf("if (inFlight.current || cooling.current) return;")).toBeGreaterThan(-1);
    expect(submit.indexOf("if (inFlight.current || cooling.current) return;")).toBeLessThan(submit.indexOf("resendConfirmationAction(formData)"));
    expect(submit).toContain("if (startsCooldown(next)) {");
    expect(src).toContain("<form action={handleSubmit}");
    expect(src).not.toMatch(/console\.|localStorage|sessionStorage|document\.cookie|indexedDB|sendBeacon|fetch\(|createClient|@supabase|window\.location|router/);
    for (const file of [LIB, ACTION, FORM]) expect(code(file)).not.toMatch(/console\./);
  });

  it("[guard] the signup completion offers the form once, after its Sign in link; the signup action itself is unchanged", () => {
    const page = source("app/(auth)/signup/page.tsx");
    expect(page).toContain('import ResendConfirmation from "@/components/ResendConfirmation";');
    expect(page.match(/<ResendConfirmation \/>/g)).toHaveLength(1);
    const cont = page.slice(page.indexOf("function SignupContinue()"));
    expect(cont.indexOf("<ResendConfirmation />")).toBeGreaterThan(cont.indexOf("        Sign in\n      </Link>"));
    expect(cont.indexOf("<ResendConfirmation />")).toBeLessThan(cont.indexOf("</section>"));
    expect(code("app/(auth)/signup/actions.ts")).not.toMatch(/resend/);
  });

  it("[guard] the landing notice offers the form only for an unusable link, after its Sign in link", () => {
    const notice = source("components/AuthLinkNotice.tsx");
    expect(notice).toContain('import ResendConfirmation from "@/components/ResendConfirmation";');
    expect(notice.match(/<ResendConfirmation \/>/g)).toHaveLength(1);
    expect(notice).toContain("{unusable && <ResendConfirmation />}");
    expect(notice.indexOf("{unusable && <ResendConfirmation />}")).toBeGreaterThan(notice.indexOf("{AUTH_LINK_SIGN_IN}"));
  });
});
