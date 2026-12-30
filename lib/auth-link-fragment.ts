// AG-WEB-READY-10-P15 (amended by P15-A1): what Supabase Auth's e-mail link left in the landing page's address, and what to do about it.
//
// With e-mail confirmation on, the link in the confirmation e-mail goes to Auth's /verify, which redirects to the project's Site URL
// (this landing page) with its answer in the URL fragment:
//   signup   #access_token=…&expires_at=…&expires_in=…&refresh_token=…&sb=&token_type=bearer&type=signup
//   failure  #error=access_denied&error_code=otp_expired&error_description=… (a used or expired link)
// The app signs golfers in only on the sign-in page (utils/supabase/session-publication.ts), never from a URL, so the session a signup
// link hands over is never used.
//
// What the landing does with each kind of answer:
//   signup     a recognised, COMPLETE signup return (exactly Auth's keys, each once, well formed): the tokens leave the address bar and
//              this history entry, and that one session is ended (its refresh token can no longer be used and the app's own server
//              refuses its access token: utils/supabase/server.ts verifies every token with Auth). This is the only answer that ends
//              a session.
//   other_flow any other `type` (recovery, invite, magic link, e-mail change, or one not known here): left exactly as it arrived (the
//              address, its session and the page) for that flow's own handler. Nothing is removed, ended or shown.
//   error      Auth's error answer with no tokens: removed from the address; nothing is ended (there is no session).
//   ambiguous  tokens that are not a complete signup return (a key missing, repeated or unknown, a malformed value, or an error
//              alongside them): removed from the address; NOTHING is ended, because the page cannot tell what they belong to.
//
// The guidance is neutral. Nothing in the address establishes that an address was confirmed (anyone can type a fragment), so the
// page never says it was, in words, icon or colour; it says how to continue: sign in with the e-mail address and password.
//
// What this cannot do (it needs a hosted Auth change, not a page change): the browser may already have recorded the full address in
// its own history before any script ran, and an access token stays valid for the database and storage APIs, which check only its
// signature, until it expires (the project's JWT lifetime, 1 hour locally). The session behind an ambiguous answer stays open.
//
// Nothing here logs, stores or displays a token. The access token of a complete signup return is read only to end its own session.

export type AuthLinkReturn = "none" | "other_flow" | "signup" | "error" | "ambiguous";
export type AuthLinkOutcome = "sign_in" | "link_unusable";

export interface AuthLinkFragment {
  /** what the address carries (see above) */
  readonly kind: AuthLinkReturn;
  /** the fragment is removed from the address and the notice is shown: signup, error and ambiguous answers only */
  readonly handled: boolean;
  /** what the golfer is told; null when the page does nothing */
  readonly outcome: AuthLinkOutcome | null;
  /** only for a complete signup return: the access token of the session that link issued, used once to end it; otherwise null */
  readonly endSessionToken: string | null;
}

const answer = (kind: AuthLinkReturn, endSessionToken: string | null = null): AuthLinkFragment => ({
  kind,
  handled: kind === "signup" || kind === "error" || kind === "ambiguous",
  outcome: kind === "signup" || kind === "ambiguous" ? "sign_in" : kind === "error" ? "link_unusable" : null,
  endSessionToken: kind === "signup" ? endSessionToken : null,
});

// three base64url segments: the shape of an Auth access token (anything else is never sent anywhere)
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const REFRESH_SHAPE = /^[A-Za-z0-9_-]{1,1024}$/;
const TOKEN_KEYS = ["access_token", "refresh_token", "provider_token", "provider_refresh_token"];
const ERROR_KEYS = ["error", "error_code", "error_description"];
// Auth's signup return: each of these keys exactly once, at most Auth's own empty `sb` marker besides, and nothing else
const SIGNUP_KEYS = ["access_token", "expires_at", "expires_in", "refresh_token", "token_type", "type"];

/** Reads `location.hash`. Only Auth's own answer counts: tokens, or an error with its code or description. */
export function readAuthLinkFragment(hash: string): AuthLinkFragment {
  if (typeof hash !== "string" || hash.length < 2 || hash[0] !== "#") return answer("none");
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(hash.slice(1));
  } catch {
    return answer("none");
  }
  const counts = new Map<string, number>();
  params.forEach((_value, key) => counts.set(key, (counts.get(key) ?? 0) + 1));
  const has = (key: string) => counts.has(key);
  const hasTokens = TOKEN_KEYS.some(has);
  const recognisedError = has("error_code") || (has("error") && has("error_description"));
  if (!hasTokens && !recognisedError) return answer("none");
  // Another kind of e-mail link (or a type not known here) belongs to its own handler, whatever else came with it.
  if (params.getAll("type").some((type) => type !== "signup")) return answer("other_flow");
  if (!hasTokens) return answer("error");
  if (ERROR_KEYS.some(has)) return answer("ambiguous");
  const once = (key: string) => (counts.get(key) === 1 ? params.get(key) : null);
  const accessToken = once("access_token");
  const refreshToken = once("refresh_token");
  const expiresIn = once("expires_in");
  const expiresAt = once("expires_at");
  const complete =
    Array.from(counts.keys()).every((key) => SIGNUP_KEYS.includes(key) || key === "sb") &&
    (!has("sb") || once("sb") === "") &&
    once("type") === "signup" &&
    once("token_type") === "bearer" &&
    accessToken !== null && accessToken.length <= 8192 && JWT_SHAPE.test(accessToken) &&
    refreshToken !== null && REFRESH_SHAPE.test(refreshToken) &&
    expiresIn !== null && /^\d{1,10}$/.test(expiresIn) &&
    expiresAt !== null && /^\d{1,12}$/.test(expiresAt);
  return complete ? answer("signup", accessToken) : answer("ambiguous");
}

/** The address without its fragment: what replaces the current history entry. */
export function addressWithoutFragment(pathname: string, search: string): string {
  return `${pathname || "/"}${search}`;
}

/**
 * Ends the session a complete signup return issued (Auth's own logout for that session only: scope "local"). Best effort: the
 * golfer is told the same thing either way, and this browser's own stored sign-in, if any, is not touched. No cookie is sent and
 * nothing is stored or logged.
 */
export async function endLinkSession(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
  anonKey: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
): Promise<"ended" | "not_ended"> {
  if (!supabaseUrl || !anonKey || !JWT_SHAPE.test(accessToken)) return "not_ended";
  try {
    // review round 2: a project address configured with a trailing slash still reaches Auth's logout
    const response = await fetchImpl(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1/logout?scope=local`, {
      method: "POST",
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    return response.ok ? "ended" : "not_ended";
  } catch {
    return "not_ended";
  }
}

/**
 * Fixed copy. It never repeats Auth's text, says nothing about which account the link was for, and never says the address is
 * confirmed: nothing in the address can establish that. The unusable-link text says when signing in will work (review round 2),
 * because a golfer whose address is not confirmed yet cannot sign in.
 */
export const AUTH_LINK_COPY: Record<AuthLinkOutcome, { readonly heading: string; readonly body: string }> = {
  sign_in: {
    heading: "Continue with your account",
    body: "Sign in with your email address and password.",
  },
  link_unusable: {
    heading: "This email link can't be used",
    body: "It may have expired or already been used. If you've already confirmed your email, sign in with your email address and password.",
  },
};
export const AUTH_LINK_SIGN_IN = "Sign in";
