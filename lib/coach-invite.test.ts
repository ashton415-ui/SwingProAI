import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * AG-WEB-READY-10-P14 — "Invite Golfer": the server boundary (lib/coach-invite.ts) against a fake verified caller and a fake
 * caller-scoped client (no network, no database), the shared result rules (lib/coach-invite-copy.ts), and source guards on the
 * client control (InviteGolfer.tsx) for the rules a static render cannot exercise. The control's behaviour in a real browser
 * (copying, the clipboard fallback, account switches, focus) is verified separately by the run's local browser journey.
 */

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ auth: null as unknown, authCalls: 0 }));
vi.mock("@/utils/supabase/server", () => ({
  resolveVerifiedAuth: async () => {
    state.authCalls += 1;
    if (state.auth instanceof Error) throw state.auth;
    return state.auth;
  },
}));

import { revealCoachInviteCode } from "@/lib/coach-invite";
import {
  INVITE_COPY,
  INVITE_OUTCOMES,
  INVITE_OWNER_FIELD,
  INVITE_OWNER_REFUSALS,
  INVITE_RETRYABLE,
  INVITE_UI,
  SHAREABLE_CODE,
  asInviteResult,
  buildInvitePayload,
} from "@/lib/coach-invite-copy";

const INVITE_UI_STEPS: readonly string[] = INVITE_UI.steps;
import { EXPECTED_OWNER_FIELD } from "@/lib/coach-connect-copy";

const COACH = "cccccccc-0000-4000-8000-000000000001";
const OTHER = "dddddddd-0000-4000-8000-000000000002";
const CODE = "K7M2QX";

type Answer = { data?: unknown; error?: unknown; status?: unknown } | "reject";
let reads: { table: string; ops: unknown[][] }[] = [];
let logs: string[] = [];

function caller(answer: Answer, userId = COACH) {
  return {
    status: "authenticated" as const,
    userId,
    email: null,
    accessToken: "token-value-not-used",
    source: "cookie" as const,
    client: {
      rpc: () => { throw new Error("revealing a code must not call an RPC"); },
      from(table: string) {
        const call = { table, ops: [] as unknown[][] };
        reads.push(call);
        const q: Record<string, unknown> = {};
        for (const op of ["select", "eq", "maybeSingle", "single", "limit", "in", "order"]) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
        for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`revealing a code must not ${op}`); };
        q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          (answer === "reject" ? Promise.reject(new Error("fetch failed")) : Promise.resolve(answer)).then(resolve, reject);
        return q;
      },
    },
  };
}
const form = (...owners: unknown[]) => {
  const f = new FormData();
  for (const o of owners) f.append(INVITE_OWNER_FIELD, o as string);
  return f;
};

beforeEach(() => {
  reads = [];
  logs = [];
  state.authCalls = 0;
  state.auth = caller({ data: { role: "coach", coach_invite_code: CODE }, error: null });
  vi.spyOn(console, "info").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
});
afterEach(() => vi.restoreAllMocks());

describe("revealCoachInviteCode: the verified coach sees only their own code", () => {
  it("returns the coach's code after one narrow read of their own row, on their own client", async () => {
    const r = await revealCoachInviteCode(form(COACH));
    expect(r).toEqual({ outcome: "revealed", message: INVITE_COPY.revealed, code: CODE });
    expect(reads).toHaveLength(1);
    expect(reads[0].table).toBe("users");
    expect(reads[0].ops).toEqual([["select", "role, coach_invite_code"], ["eq", "id", COACH], ["maybeSingle"]]);
    expect(state.authCalls).toBe(1);
  });
  it("accepts the rendered owner in either case (normalised before comparing)", async () => {
    expect((await revealCoachInviteCode(form(COACH.toUpperCase()))).outcome).toBe("revealed");
  });
  it("never logs the code, an id or a token: only the outcome", async () => {
    await revealCoachInviteCode(form(COACH));
    state.auth = caller({ data: null, error: { message: `boom ${CODE}` }, status: 500 });
    await revealCoachInviteCode(form(COACH));
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) {
      expect(l).not.toContain(CODE);
      expect(l).not.toContain(COACH);
      expect(l).not.toContain("token-value-not-used");
      expect(l).toMatch(/^\[coach-invite\] \{"outcome":"[a-z_]+"\}$/);
    }
  });
});

describe("revealCoachInviteCode: the rendered account must be the verified one", () => {
  it.each([
    ["no rendered owner", form()],
    ["two rendered owners", form(COACH, COACH)],
    ["a malformed rendered owner", form("not-a-uuid")],
    ["a braced rendered owner", form(`{${COACH}}`)],
    ["not a form", { [INVITE_OWNER_FIELD]: COACH }],
  ])("refuses %s as out of date without asking Auth or reading anything", async (_label, f) => {
    const r = await revealCoachInviteCode(f);
    expect(r).toEqual({ outcome: "page_out_of_date", message: INVITE_COPY.page_out_of_date });
    expect(state.authCalls).toBe(0);
    expect(reads).toHaveLength(0);
  });
  it("refuses another signed-in account (an account switch) without reading its profile", async () => {
    state.auth = caller({ data: { role: "coach", coach_invite_code: "ZZZZZ9" }, error: null }, OTHER);
    const r = await revealCoachInviteCode(form(COACH));
    expect(r).toEqual({ outcome: "account_changed", message: INVITE_COPY.account_changed });
    expect(reads).toHaveLength(0);
    expect(JSON.stringify(r)).not.toContain("ZZZZZ9");
  });
  it.each([
    ["signed out", { status: "absent" }, "session_ended"],
    ["a rejected credential", { status: "invalid" }, "session_ended"],
    ["an Auth outage", { status: "verification_unavailable" }, "auth_unavailable"],
    ["a thrown verification", new Error("network"), "auth_unavailable"],
  ])("answers %s honestly and reads nothing", async (_label, auth, outcome) => {
    state.auth = auth;
    const r = await revealCoachInviteCode(form(COACH));
    expect(r.outcome).toBe(outcome);
    expect(r.code).toBeUndefined();
    expect(reads).toHaveLength(0);
  });
  it("lets Next's own control flow through", async () => {
    state.auth = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    await expect(revealCoachInviteCode(form(COACH))).rejects.toThrow("NEXT_REDIRECT");
  });
});

describe("revealCoachInviteCode: only a coach, only a usable code, honest failures", () => {
  it.each([["golfer"], ["admin"], [null], ["Coach"]])("refuses role %s without returning the stored value", async (role) => {
    state.auth = caller({ data: { role, coach_invite_code: CODE }, error: null });
    const r = await revealCoachInviteCode(form(COACH));
    expect(r).toEqual({ outcome: "not_coach", message: INVITE_COPY.not_coach });
    expect(JSON.stringify(r)).not.toContain(CODE);
  });
  it.each([[null], [""], ["k7m2qx"], ["K7M2Q"], ["K7M2QX9"], [" K7M2QX"], ["K7M-QX"], [123456]])(
    "says a coach without a usable code (%s) has nothing to share yet, and makes nothing up",
    async (code) => {
      state.auth = caller({ data: { role: "coach", coach_invite_code: code }, error: null });
      const r = await revealCoachInviteCode(form(COACH));
      expect(r).toEqual({ outcome: "no_code", message: INVITE_COPY.no_code });
    },
  );
  it("treats an expired token at the database (401) as an ended session", async () => {
    state.auth = caller({ data: null, error: { code: "PGRST301", message: "JWT expired" }, status: 401 });
    expect((await revealCoachInviteCode(form(COACH))).outcome).toBe("session_ended");
  });
  it.each([
    ["a failed read", { data: null, error: { message: "boom" }, status: 503 }],
    ["a rejected read", "reject" as const],
    ["no row", { data: null, error: null }],
    ["a list instead of a row", { data: [{ role: "coach", coach_invite_code: CODE }], error: null }],
  ])("says %s could not be loaded (recoverable), never no code", async (_label, answer) => {
    state.auth = caller(answer as Answer);
    const r = await revealCoachInviteCode(form(COACH));
    expect(r).toEqual({ outcome: "unreadable", message: INVITE_COPY.unreadable });
  });
});

describe("the shared result rules", () => {
  it("uses the same rendered-owner field as the other owner-bound forms", () => {
    expect(INVITE_OWNER_FIELD).toBe(EXPECTED_OWNER_FIELD);
  });
  it("builds a request that carries the rendered owner only, or nothing at all", () => {
    expect(buildInvitePayload(null)).toBeNull();
    expect(buildInvitePayload(undefined)).toBeNull();
    expect(buildInvitePayload("")).toBeNull();
    const p = buildInvitePayload(COACH)!;
    expect(Array.from(p.keys())).toEqual([INVITE_OWNER_FIELD]);
    expect(p.getAll(INVITE_OWNER_FIELD)).toEqual([COACH]);
  });
  it("trusts a code only with 'revealed' and only in the shape the golfer form accepts", () => {
    expect(asInviteResult({ outcome: "revealed", message: "m", code: CODE })).toEqual({ outcome: "revealed", message: "m", code: CODE });
    expect(asInviteResult({ outcome: "revealed", message: "m" })).toBeNull();
    expect(asInviteResult({ outcome: "revealed", message: "m", code: "abc" })).toBeNull();
    expect(asInviteResult({ outcome: "not_coach", message: "m", code: CODE })).toBeNull();
    expect(asInviteResult({ outcome: "not_coach", message: "m" })).toEqual({ outcome: "not_coach", message: "m" });
    expect(asInviteResult({ outcome: "rotated", message: "m" })).toBeNull();
    expect(asInviteResult(undefined)).toBeNull();
    expect(asInviteResult("revealed")).toBeNull();
  });
  it("a shareable code is exactly what the golfer form accepts after upper-casing", () => {
    for (const ok of ["ABCDEF", "K7M2QX", "000000"]) expect(SHAREABLE_CODE.test(ok)).toBe(true);
    for (const bad of ["abcdef", "ABCDE", "ABCDEFG", "ABC DE", "ABCDÉ"]) expect(SHAREABLE_CODE.test(bad)).toBe(false);
  });
  it("has a message for every outcome, retries only what a retry can fix, and sends owner refusals to a fresh page", () => {
    for (const o of INVITE_OUTCOMES) expect(INVITE_COPY[o].length).toBeGreaterThan(10);
    expect(Array.from(INVITE_RETRYABLE).sort()).toEqual(["auth_unavailable", "no_code", "sign_in_unconfirmed", "unreadable"]);
    // the server boundary never answers the control's own local state
    expect(readFileSync(path.join(process.cwd(), "lib", "coach-invite.ts"), "utf8")).not.toContain("sign_in_unconfirmed");
    expect(Array.from(INVITE_OWNER_REFUSALS).sort()).toEqual(["account_changed", "page_out_of_date"]);
    expect(INVITE_COPY.no_code).not.toMatch(/new code|generated|reset/i);
  });
});

describe("InviteGolfer source guards (behaviour a static render cannot exercise)", () => {
  const SRC = readFileSync(path.join(process.cwd(), "app", "(dashboard)", "coach", "golfers", "InviteGolfer.tsx"), "utf8").replace(/\r\n/g, "\n");
  const body = (name: string) => {
    const start = SRC.indexOf(`function ${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    const next = SRC.indexOf("\n  function ", start + 10);
    return SRC.slice(start, next === -1 ? undefined : next);
  };
  it("asks the server only from request(), with the rendered owner, and sends nothing without one", () => {
    expect(SRC.match(/revealInviteCode\(/g)).toHaveLength(1);
    const req = body("request");
    expect(SRC).toContain("const ownerId = rendered?.ownerId ?? null;");
    expect(req).toContain("buildInvitePayload(ownerId)");
    expect(req.indexOf("if (payload === null)")).toBeLessThan(req.indexOf("revealInviteCode("));
    expect(req).toMatch(/if \(payload === null\) \{[^]*?return;\s*\}/);
    // the request starts only from opening the panel or Try again: never on render or in an effect
    expect(SRC.match(/\brequest\(\);/g)).toHaveLength(1);
    expect(body("openPanel")).toContain("request();");
    expect(SRC.match(/onClick=\{request\}/g)).toHaveLength(1);
    const effects = SRC.split("useEffect(").slice(1).map((chunk) => chunk.slice(0, chunk.indexOf("]);")));
    expect(effects.length).toBeGreaterThan(0);
    for (const e of effects) expect(e).not.toContain("request(");
  });
  it("shows Copied only after the clipboard confirms the write, and checks the stored sign-in first", () => {
    const c = body("copyCode");
    expect(SRC.match(/setCopy\("copied"\)/g)).toHaveLength(1);
    const write = c.indexOf("clipboard.writeText(value).then(");
    expect(write).toBeGreaterThan(-1);
    expect(c.indexOf('setCopy("copied")')).toBeGreaterThan(write);
    expect(c.indexOf("if (!holderStillRendered()) return;")).toBeGreaterThan(-1);
    expect(c.indexOf("if (!holderStillRendered()) return;")).toBeLessThan(write);
    expect(c).toMatch(/if \(!clipboard \|\| typeof clipboard\.writeText !== "function"\) \{\s*setCopy\("manual"\);\s*selectCode\(\);/);
    expect(c).toMatch(/setCopy\("failed"\);\s*selectCode\(\);/);
  });
  it("drops the code whenever the stored sign-in is not the rendered account's (Copy, a late answer, focus, visibility, restore, copy event)", () => {
    const h = body("holderStillRendered");
    expect(h).toMatch(/const holder = storedHolder\(\);\s*if \(holder\.kind === "account" && ownerId !== null && holder\.id === ownerId\) return true;/);
    expect(h).toMatch(/generation\.current \+= 1;\s*inFlight\.current = false;\s*clearCode\(\);/);
    // round 2 (UX SHOULD-N1): no stored sign-in -> ended; another account -> changed; an unreadable one -> unconfirmed, never "ended"
    expect(h).toContain('const outcome = holder.kind === "none" ? "session_ended" : holder.kind === "unknown" ? "sign_in_unconfirmed" : "account_changed";');
    const sh = SRC.slice(SRC.indexOf("function storedHolder("), SRC.indexOf("export default function InviteGolfer"));
    expect(sh).toContain('if (stored.kind === "absent") return { kind: "none" };');
    expect(sh).toContain('if (stored.kind !== "present") return { kind: "unknown" };');
    expect(sh).toMatch(/catch \{\s*return \{ kind: "unknown" \};/);
    const req = body("request");
    expect(req.indexOf('if (shown.outcome === "revealed" && !holderStillRendered()) return;')).toBeGreaterThan(-1);
    expect(req.indexOf('if (shown.outcome === "revealed" && !holderStillRendered()) return;')).toBeLessThan(req.indexOf("setCode(shown.outcome"));
    for (const l of ['document.addEventListener("visibilitychange", onVisible)', 'window.addEventListener("pageshow", recheck)', 'window.addEventListener("focus", recheck)',
      'document.addEventListener("copy", onCopyEvent, true)']) {
      expect(SRC).toContain(l);
      expect(SRC).toContain(l.replace("addEventListener", "removeEventListener"));
    }
    // e2e-3: dropping the code during a press removed the pressed control and lost focus; presses are not listened to
    expect(SRC).not.toMatch(/addEventListener\("(pointerdown|mousedown|keydown)"/);
    expect(SRC).toMatch(/const onCopyEvent = \(event: ClipboardEvent\) => \{[^]*?event\.preventDefault\(\);[^]*?recheck\(\);/);
  });
  it("moves focus after the current event when the focused control is removed, and only when focus was the control's", () => {
    expect(SRC).toMatch(/const t = setTimeout\(\(\) => \{\s*if \(focusIsOurs\(\)\) reopenRef\.current\?\.focus\(\);\s*\}, 0\);/);
    expect(SRC).toMatch(/const t = setTimeout\(\(\) => \{\s*if \(focusIsOurs\(\)\) \(signInRef\.current \?\? retryRef\.current \?\? headingRef\.current\)\?\.focus\(\);\s*\}, 0\);/);
    expect(body("focusIsOurs")).toContain("return !a || a === document.body || a === openerRef.current || !!panelRef.current?.contains(a);");
  });
  it("clears the code when the panel closes or a new request starts, and a close supersedes a request in flight", () => {
    expect(body("closePanel")).toContain("clearCode()");
    expect(body("closePanel")).toMatch(/generation\.current \+= 1;\s*inFlight\.current = false;/);
    expect(body("request")).toContain("clearCode()");
    expect(body("request")).toMatch(/if \(mine !== generation\.current\) return;[^\n]*\n\s*inFlight\.current = false;/);
  });
  it("tells the golfer exactly where to enter the code (the golfer form's own labels)", () => {
    const golfer = readFileSync(path.join(process.cwd(), "app", "(dashboard)", "lessons", "CoachConnect.tsx"), "utf8");
    expect(golfer).toContain(">Connect with your coach</h2>");
    expect(golfer).toContain('{isPending ? "Connecting" : "Connect"}');
    expect(INVITE_UI_STEPS.join(" ")).toContain("My Lessons");
    expect(INVITE_UI_STEPS.join(" ")).toContain("Under Connect with your coach, they enter this code and select Connect.");
    expect(INVITE_UI_STEPS.join(" ")).not.toMatch(/send them lessons/i);
  });
  it("keeps the code out of URLs, storage, logs and the network apart from the Server Action", () => {
    expect(SRC).not.toMatch(/href=\{[^}]*code/);
    expect(SRC).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|console\.|fetch\(|sendBeacon|history\.(push|replace)State/);
  });
  it("the guidance area exempt from the session boundary's guard holds exactly one full-load link to /coach/golfers", () => {
    const m = SRC.match(/<div data-rendered-session-guidance="coach-golfers"[^>]*>([^]*?)<\/div>/);
    expect(m).not.toBeNull();
    expect(m![1].match(/<a /g)).toHaveLength(1);
    expect(m![1]).toContain('href="/coach/golfers"');
    expect(m![1]).not.toMatch(/<button|<form|<Link/);
  });
  it("gives every control a 44px minimum target and announces results in a status region", () => {
    expect(SRC).toMatch(/const PRIMARY =\s*"inline-flex[^"]*min-h-11 min-w-11/);
    expect(SRC).toMatch(/const SECONDARY =\s*"inline-flex[^"]*min-h-11 min-w-11/);
    expect(SRC).toContain('id="invite-golfer-status" role="status" aria-live="polite"');
    expect(SRC).toContain('aria-expanded={open}');
    expect(SRC).toContain('aria-controls="invite-golfer-panel"');
    expect(SRC).toContain("select-all");
  });
});

describe("P14 sources carry no literal invisible characters", () => {
  it("no P14 file carries a literal invisible, format, control, unassigned, private-use or line-separator character", () => {
    const files = ["lib/coach-invite.ts", "lib/coach-invite-copy.ts", "lib/coach-invite.test.ts", "lib/coach-invite-page.test.tsx",
      "app/(dashboard)/coach/golfers/InviteGolfer.tsx", "app/(dashboard)/coach/golfers/actions.ts", "app/(dashboard)/coach/golfers/page.tsx"];
    const blanks = [0x115f, 0x1160, 0x2800, 0x3164, 0xffa0].map((cp) => String.fromCharCode(cp)).join("");
    const hidden = new RegExp(`(?![\\t\\n\\r])[\\p{Cf}\\p{Cc}\\p{Cn}\\p{Co}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}${blanks}]`, "u");
    for (const f of files) {
      const lines = readFileSync(path.join(process.cwd(), ...f.split("/")), "utf8").split("\n");
      expect(lines.map((l, i) => (hidden.test(l) ? i + 1 : 0)).filter(Boolean), f).toEqual([]);
    }
  });
});
