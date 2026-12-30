import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (the same arrangement as the other render tests).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P15 — the landing page after Auth's e-mail link (lib/auth-link-fragment.ts, components/AuthLinkNotice.tsx).
 *
 * Observed locally on 5de97916: the confirmation link confirmed the address and then landed on the landing page with a
 * live access token and refresh token in the URL fragment. The page ignored them: they stayed in the address bar and
 * the history entry, the session they belonged to stayed open although the app never uses it, and the golfer was given
 * no guidance. A used link landed with `#error=access_denied&error_code=otp_expired` and no message.
 *
 * P15-A1 corrected two publication blockers in the P15 fix, and the tests that pinned them were replaced:
 *   1. P15 ended the session of every token-carrying answer: other kinds of e-mail link (recovery, invite, magic link,
 *      e-mail change) and tokens that came with an error. Now only a recognised, complete signup return ends a session;
 *      other kinds of link are left exactly as they arrived, and error, incomplete and ambiguous answers end nothing.
 *   2. P15 said "Your email address is confirmed" because the address carried `type=signup`. Nothing in the address can
 *      establish that, so the guidance is now neutral: sign in to continue.
 *
 * The repository has no DOM test environment. The notice's markup is rendered with a state stand-in, and its address
 * effect is run against a stand-in window, timer and fetch, so what it sends and changes is counted. The browser
 * behaviour itself is covered by the P15-A1 local journey.
 */

const hooks = vi.hoisted(() => ({ outcome: null as unknown, effects: [] as Array<() => unknown>, told: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useState: (init: unknown) => [hooks.outcome ?? init, (value: unknown) => void hooks.told.push(value)],
    useEffect: (effect: () => unknown) => void hooks.effects.push(effect),
    useRef: (v: unknown) => ({ current: v }),
  };
});
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (p: Record<string, unknown>) => createElement("a", { ...p, href: p.href }) };
});
// AG-WEB-READY-10-P16: the resend-confirmation form has its own tests (lib/signup-resend.test.tsx); here a marker shows where the
// notice places it (the state stand-in above would hand the notice's outcome to the form's own state)
vi.mock("@/components/ResendConfirmation", async () => {
  const { createElement } = await import("react");
  return { default: () => createElement("div", { "data-stub": "resend-confirmation" }) };
});

import { AUTH_LINK_COPY, AUTH_LINK_SIGN_IN, addressWithoutFragment, endLinkSession, readAuthLinkFragment } from "@/lib/auth-link-fragment";
import AuthLinkNotice from "@/components/AuthLinkNotice";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

// a token-shaped value (three base64url segments); not a real credential
const TOKEN = "aGVhZGVy.cGF5bG9hZA.c2lnbmF0dXJl";
// Auth's signup return as observed locally (P15): these keys, in this order
const SIGNUP_RETURN: ReadonlyArray<readonly [string, string]> = [
  ["access_token", TOKEN], ["expires_at", "1796268214"], ["expires_in", "3600"], ["refresh_token", "r3fr3sh"],
  ["sb", ""], ["token_type", "bearer"], ["type", "signup"],
];
const fragment = (entries: ReadonlyArray<readonly [string, string]>) => `#${new URLSearchParams(entries.map(([k, v]) => [k, v])).toString()}`;
const COMPLETE = fragment(SIGNUP_RETURN);
const without = (key: string) => fragment(SIGNUP_RETURN.filter(([k]) => k !== key));
const withValue = (key: string, value: string) => fragment(SIGNUP_RETURN.map(([k, v]) => [k, k === key ? value : v] as const));
const plus = (...extra: Array<readonly [string, string]>) => fragment([...SIGNUP_RETURN, ...extra]);
const USED = "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb=";

const OTHER_FLOWS: Array<[string, string]> = [
  ...["recovery", "invite", "magiclink", "email_change", "email", "reauthentication", "", "SIGNUP"].map(
    (type) => [`type=${type || "(empty)"}`, withValue("type", type)] as [string, string],
  ),
  ["signup and recovery types together", plus(["type", "recovery"])],
  ["an error naming another type", `${USED}&type=recovery`],
  // review round 2: keys are counted after decoding, and another flow's type wins over everything else that came with it
  ["a percent-encoded second type", `${COMPLETE}&typ%65=recovery`],
  ["tokens, an error and another type", `#access_token=${TOKEN}&refresh_token=r3fr3sh&error_code=otp_expired&type=recovery`],
];
const AMBIGUOUS: Array<[string, string]> = [
  ["no refresh token", without("refresh_token")],
  ["no expires_at", without("expires_at")],
  ["no expires_in", without("expires_in")],
  ["no token type", without("token_type")],
  ["no type", without("type")],
  ["token type not bearer", withValue("token_type", "mac")],
  ["access token twice", plus(["access_token", TOKEN])],
  ["access token twice, once percent-encoded", `${COMPLETE}&access%5Ftoken=${TOKEN}`],
  ["type twice", plus(["type", "signup"])],
  ["refresh token twice", plus(["refresh_token", "r3fr3sh"])],
  ["a provider token", plus(["provider_token", "p"])],
  ["an unknown key", plus(["next", "/dashboard"])],
  ["an error code alongside", plus(["error_code", "otp_expired"])],
  ["an error alongside", plus(["error", "access_denied"])],
  ["access token not token-shaped", withValue("access_token", "not-a-token")],
  ["access token too long", withValue("access_token", `${"a".repeat(8190)}.b.c`)],
  ["refresh token malformed", withValue("refresh_token", "r3 fr3sh")],
  ["expires_in not a number", withValue("expires_in", "soon")],
  ["expires_at not a number", withValue("expires_at", "")],
  ["sb not empty", withValue("sb", "1")],
  ["only a refresh token", "#refresh_token=r3fr3sh"],
  ["only an access token", `#access_token=${TOKEN}`],
];
const ERRORS = [USED, "#error_code=otp_expired", "#error=server_error&error_description=x"];
const NOT_AUTH = ["", "#", "#features", "#type=signup", "#type=recovery", "#error=access_denied", "access_token=x.y.z", "?access_token=x.y.z", "#expires_in=3600&sb="];

describe("readAuthLinkFragment", () => {
  it("a complete signup return: handled, neutral guidance, and the access token of the session it issued (the only one ever ended)", () => {
    const expected = { kind: "signup", handled: true, outcome: "sign_in", endSessionToken: TOKEN };
    expect(readAuthLinkFragment(COMPLETE)).toEqual(expected);
    expect(readAuthLinkFragment(without("sb"))).toEqual(expected);
    expect(readAuthLinkFragment(fragment([...SIGNUP_RETURN].reverse()))).toEqual(expected);
  });

  // P15 pinned the opposite (it removed these and ended their sessions): blocker 1.
  it.each(OTHER_FLOWS)("another kind of e-mail link (%s) is left to its own handler: not handled, no token handed on", (_name, hash) => {
    expect(readAuthLinkFragment(hash)).toEqual({ kind: "other_flow", handled: false, outcome: null, endSessionToken: null });
  });

  // P15 handed on the token of most of these (an error alongside tokens, a missing type, a missing refresh token...): blocker 1.
  it.each(AMBIGUOUS)("tokens that are not a complete signup return (%s): handled, neutral guidance, no token handed on", (_name, hash) => {
    expect(readAuthLinkFragment(hash)).toEqual({ kind: "ambiguous", handled: true, outcome: "sign_in", endSessionToken: null });
  });

  it("a used or expired link: handled as unusable, no token", () => {
    for (const hash of ERRORS) {
      expect(readAuthLinkFragment(hash)).toEqual({ kind: "error", handled: true, outcome: "link_unusable", endSessionToken: null });
    }
  });

  it("ignores everything that is not Auth's answer", () => {
    for (const hash of NOT_AUTH) {
      expect(readAuthLinkFragment(hash)).toEqual({ kind: "none", handled: false, outcome: null, endSessionToken: null });
    }
    expect(readAuthLinkFragment(undefined as unknown as string).handled).toBe(false);
  });
});

describe("addressWithoutFragment", () => {
  it("keeps the path and query, drops the fragment", () => {
    expect(addressWithoutFragment("/", "")).toBe("/");
    expect(addressWithoutFragment("/", "?from=mail")).toBe("/?from=mail");
    expect(addressWithoutFragment("", "")).toBe("/");
  });
});

describe("endLinkSession", () => {
  const recorder = (status: number | "throw") => {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (status === "throw") throw new TypeError("Failed to fetch");
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    return { calls, impl };
  };

  it("asks Auth to end that one session (scope local) with the token, the public key and no cookie", async () => {
    const r = recorder(204);
    await expect(endLinkSession(TOKEN, r.impl, "http://127.0.0.1:59121", "anon-key")).resolves.toBe("ended");
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].url).toBe("http://127.0.0.1:59121/auth/v1/logout?scope=local");
    expect(r.calls[0].init).toEqual({
      method: "POST",
      headers: { apikey: "anon-key", Authorization: `Bearer ${TOKEN}` },
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  });

  it("reaches the same logout address when the project address ends with a slash (review round 2)", async () => {
    const r = recorder(204);
    await expect(endLinkSession(TOKEN, r.impl, "http://127.0.0.1:59121//", "anon-key")).resolves.toBe("ended");
    expect(r.calls.map((c) => c.url)).toEqual(["http://127.0.0.1:59121/auth/v1/logout?scope=local"]);
  });

  it("reports a refusal or a lost request as not ended, without throwing", async () => {
    for (const status of [401, 403, 500] as const) await expect(endLinkSession(TOKEN, recorder(status).impl, "http://x", "k")).resolves.toBe("not_ended");
    await expect(endLinkSession(TOKEN, recorder("throw").impl, "http://x", "k")).resolves.toBe("not_ended");
  });

  it("sends nothing without a project address, a key or a token-shaped value", async () => {
    for (const [token, url, key] of [[TOKEN, undefined, "k"], [TOKEN, "http://x", undefined], ["not-a-token", "http://x", "k"]] as const) {
      const r = recorder(204);
      await expect(endLinkSession(token, r.impl, url, key)).resolves.toBe("not_ended");
      expect(r.calls).toHaveLength(0);
    }
  });
});

describe("AuthLinkNotice address effect (run against a stand-in window, timer and fetch)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    hooks.effects = [];
    hooks.told = [];
  });

  /**
   * mounts the notice (collecting its effects), runs its first effect for this address, then either flushes its timer or (unmount)
   * runs the effect's cleanup first, and counts what it did
   */
  const land = async (hash: string, search = "", unmountFirst = false) => {
    hooks.effects = [];
    hooks.told = [];
    expect((AuthLinkNotice as () => unknown)()).toBeNull();
    expect(hooks.effects).toHaveLength(2);
    const timers = new Map<number, () => void>();
    const replaced: unknown[][] = [];
    const requests: string[] = [];
    vi.stubGlobal("window", {
      location: { hash, pathname: "/", search },
      history: { replaceState: (...args: unknown[]) => void replaced.push(args) },
      setTimeout: (fn: () => void) => timers.set(timers.size + 1, fn).size,
      clearTimeout: (id: number) => void timers.delete(id),
    });
    vi.stubGlobal("fetch", async (url: unknown) => {
      requests.push(String(url));
      return new Response(null, { status: 204 });
    });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:59121");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    const cleanup = hooks.effects[0]();
    const scheduled = timers.size;
    if (unmountFirst && typeof cleanup === "function") cleanup();
    for (const fn of Array.from(timers.values())) fn();
    timers.clear();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { scheduled, replaced, logouts: requests.filter((u) => u.includes("/auth/v1/logout")), requests, told: [...hooks.told] };
  };

  // review round 2: React's development double mount, or leaving the page within the same task
  it("unmounted before its timer fires: nothing is removed, sent or shown", async () => {
    const r = await land(COMPLETE, "", true);
    expect(r).toEqual({ scheduled: 1, replaced: [], logouts: [], requests: [], told: [] });
  });

  it("a complete signup return: the address is cleared, exactly one logout for that session, then neutral guidance", async () => {
    const r = await land(COMPLETE, "?from=mail");
    expect(r.scheduled).toBe(1);
    expect(r.replaced).toEqual([[null, "", "/?from=mail"]]);
    expect(r.requests).toEqual(["http://127.0.0.1:59121/auth/v1/logout?scope=local"]);
    expect(r.told).toEqual(["sign_in"]);
  });

  it.each(OTHER_FLOWS)("another kind of e-mail link (%s): nothing is scheduled, removed, sent or shown", async (_name, hash) => {
    const r = await land(hash);
    expect(r).toEqual({ scheduled: 0, replaced: [], logouts: [], requests: [], told: [] });
  });

  it.each(AMBIGUOUS)("ambiguous or incomplete (%s): the address is cleared, ZERO logout requests, neutral guidance", async (_name, hash) => {
    const r = await land(hash);
    expect(r.replaced).toEqual([[null, "", "/"]]);
    expect(r.requests).toEqual([]);
    expect(r.told).toEqual(["sign_in"]);
  });

  it("an error answer: the address is cleared, ZERO logout requests, the unusable-link notice", async () => {
    for (const hash of ERRORS) {
      const r = await land(hash);
      expect(r.replaced).toEqual([[null, "", "/"]]);
      expect(r.requests).toEqual([]);
      expect(r.told).toEqual(["link_unusable"]);
    }
  });

  it("any other address: nothing at all", async () => {
    for (const hash of NOT_AUTH) {
      expect(await land(hash)).toEqual({ scheduled: 0, replaced: [], logouts: [], requests: [], told: [] });
    }
  });
});

describe("AuthLinkNotice markup", () => {
  const render = (outcome: unknown) => {
    hooks.outcome = outcome;
    try {
      return renderToStaticMarkup((AuthLinkNotice as () => React.ReactElement)());
    } finally {
      hooks.outcome = null;
      hooks.effects = [];
    }
  };

  it("renders nothing until its effect has read the address (the server markup and every other visit are unchanged)", () => {
    expect(render(null)).toBe("");
  });

  it("sign in: a named section, a focusable heading, the neutral copy and a 44px Sign in link to /login, with no success mark", () => {
    const html = render("sign_in");
    expect(html).toContain('<section aria-labelledby="auth-link-heading"');
    expect(html).toContain('<h2 id="auth-link-heading" tabindex="-1"');
    expect(html).toContain(`>${AUTH_LINK_COPY.sign_in.heading}</h2>`);
    expect(html).toContain(`>${AUTH_LINK_COPY.sign_in.body}</p>`);
    expect(html).toMatch(/<a href="\/login" class="[^"]*\bmin-h-11\b[^"]*focus-visible:outline-2[^"]*">/);
    expect(html).toContain(`${AUTH_LINK_SIGN_IN}</a>`);
    expect(html.match(/<svg[^>]*>/g)?.every((s) => s.includes('aria-hidden="true"'))).toBe(true);
    // review round 2: neutral in colour too — no success mark, no green border or icon
    expect(html).not.toMatch(/check/i);
    expect(html).not.toMatch(/border-golf-green|text-golf-green/);
    expect(html).toContain("border-white/10");
    // AG-WEB-READY-10-P16: a golfer who has just confirmed is not offered a new confirmation email
    expect(html).not.toContain("resend-confirmation");
  });

  it("unusable link: its own fixed copy, never Auth's text", () => {
    const html = render("link_unusable");
    expect(html).toContain(`>${AUTH_LINK_COPY.link_unusable.heading.replace("'", "&#x27;")}</h2>`);
    expect(html).toContain(`>${AUTH_LINK_COPY.link_unusable.body.replace("'", "&#x27;")}</p>`);
    expect(html).not.toMatch(/invalid or has expired|otp|access_denied/i);
  });

  it("AG-WEB-READY-10-P16 unusable link: the Sign in link stays, and the resend-confirmation form follows it once, inside the card", () => {
    const html = render("link_unusable");
    expect(html.match(/data-stub="resend-confirmation"/g)).toHaveLength(1);
    expect(html.indexOf(`${AUTH_LINK_SIGN_IN}</a>`)).toBeGreaterThan(-1);
    expect(html.indexOf('data-stub="resend-confirmation"')).toBeGreaterThan(html.indexOf(`${AUTH_LINK_SIGN_IN}</a>`));
    expect(html).toMatch(/<div data-stub="resend-confirmation"><\/div><\/div><\/section>$/);
  });

  // P15 pinned "Your email address is confirmed" for any `type=signup` address: blocker 2.
  it("the copy is fixed, neutral and never claims the address is confirmed", () => {
    expect(AUTH_LINK_COPY).toEqual({
      sign_in: { heading: "Continue with your account", body: "Sign in with your email address and password." },
      link_unusable: {
        heading: "This email link can't be used",
        body: "It may have expired or already been used. If you've already confirmed your email, sign in with your email address and password.",
      },
    });
    for (const { heading, body } of Object.values(AUTH_LINK_COPY)) {
      const text = `${heading} ${body}`;
      // no statement that anything is confirmed, verified or done; the only mention of confirming is the golfer's own condition
      expect(text).not.toMatch(/\b(is|are|was|were|been|now)\s+(confirmed|verified|activated)\b|success|welcome|all set|you're in/i);
      expect(text.replace("If you've already confirmed your email,", "")).not.toMatch(/confirm|verif/i);
    }
    expect(AUTH_LINK_COPY.sign_in.heading + AUTH_LINK_COPY.sign_in.body).not.toMatch(/confirm|verif/i);
  });
});

describe("source guards", () => {
  const notice = source("components/AuthLinkNotice.tsx");
  const effect = notice.slice(notice.indexOf("useEffect(() => {"), notice.indexOf("}, []);"));

  it("is a client component whose first effect leaves unhandled answers alone, clears the address, then ends a session, then tells", () => {
    expect(notice.startsWith('"use client";')).toBe(true);
    const early = effect.indexOf("if (!read.handled) return;");
    const defer = effect.indexOf("window.setTimeout(() => {");
    const replace = effect.indexOf('window.history.replaceState(null, "", addressWithoutFragment(window.location.pathname, window.location.search));');
    const end = effect.indexOf("if (read.endSessionToken !== null) void endLinkSession(read.endSessionToken);");
    const tell = effect.indexOf("setOutcome(read.outcome)");
    expect(early).toBeGreaterThan(0);
    expect(defer).toBeGreaterThan(early);
    expect(replace).toBeGreaterThan(defer);
    expect(end).toBeGreaterThan(replace);
    expect(tell).toBeGreaterThan(end);
    expect(effect).toContain("return () => window.clearTimeout(timer);");
    expect(notice.match(/endLinkSession\(/g)).toHaveLength(1);
  });

  // Review round 2 (observed in probe-1): with Next's own history state passed in, Next 14.2.4's history hook skips its
  // router update, the router keeps the token address as its URL, and router.refresh() wrote the fragment back. The
  // replace is deferred one task so that hook is installed (the app router's effect runs after this child's on first load).
  it("hands the clean address to Next's router: no state of its own, one task after the router's history hook is installed", () => {
    expect(effect).not.toContain("replaceState(window.history.state");
    expect(notice.match(/replaceState\(/g)).toHaveLength(1);
  });

  // Review round 2 (observed in probe-1): the landing intro opened first and kept focus, so the notice was never focused.
  it("moves focus to the notice only once an open landing intro has closed", () => {
    const focus = notice.slice(notice.indexOf("useEffect(() => {", notice.indexOf("}, []);")), notice.indexOf("}, [outcome]);"));
    expect(focus).toContain('const intro = document.querySelector("dialog[open]");\n    if (intro === null) {\n      focusIfOnPage();\n      return;\n    }');
    expect(focus).toContain('intro.addEventListener("close", onClose, { once: true });');
    expect(focus).toContain("timer = window.setTimeout(focusIfOnPage, 0);");
    expect(focus).toContain("if (!active || active === document.body) headingRef.current?.focus();");
  });

  it("keeps no token: only the outcome enters state, and nothing is logged or stored", () => {
    expect(notice).toContain("useState<AuthLinkOutcome | null>(null)");
    expect(notice.match(/setOutcome\(/g)).toHaveLength(1);
    for (const file of [notice, source("lib/auth-link-fragment.ts")]) {
      expect(file).not.toMatch(/console\.|localStorage|sessionStorage|document\.cookie|indexedDB|sendBeacon/);
    }
  });

  it("the landing page renders the notice first inside its main landmark", () => {
    const page = source("app/page.tsx");
    expect(page).toContain('import AuthLinkNotice from "@/components/AuthLinkNotice";');
    expect(page).toMatch(/<main className="relative z-10">\n\s*\{\/\*[^\n]*\*\/\}\n\s*<AuthLinkNotice \/>\n\s*\{\/\* Hero \*\/\}/);
    expect(page.match(/<AuthLinkNotice \/>/g)).toHaveLength(1);
  });
});
