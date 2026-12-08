// AG-WEB-READY-10-P16: requesting a fresh signup confirmation email (app/(auth)/signup/resend-action.ts,
// components/ResendConfirmation.tsx). Shown on the signup completion screen and on the landing page's "This email link can't be
// used" notice (components/AuthLinkNotice.tsx).
//
// The golfer types the address they registered with and presses the button. The request goes from the server, through the app's
// own server Auth client (utils/supabase/server.ts: it keeps no session, so nothing is published, replaced or ended), to Auth's
// signup resend with no redirect of its own. Like the signup itself, the new link therefore leads to the project's configured
// Site URL.
//
// What the page is told (P16-A1: one neutral answer wherever Auth's answer could depend on the account):
// - Auth answers an unknown address and an already confirmed one with the same empty 200, at once; only an address whose account
//   is waiting for confirmation reaches the send path. So once Auth has been asked about a well-formed address, any answer other
//   than that empty 200 may exist only because a confirmation e-mail was needed: the send-path refusals (the per-address minimum
//   interval and the project's e-mail budget, 429 over_email_send_rate_limit; a recipient the mailer will not serve,
//   email_address_not_authorized; the mailer's own address check, email_address_invalid), a mail-service failure (500
//   unexpected_failure), a gateway or transport failure while the e-mail was being sent, another refusal, an exception, an answer
//   the action cannot read. Every one of them is "requested": the same return value, copy, announcement, styling and minute-long
//   wait as the empty 200. The copy says only that the request was received and what the golfer should look for, check and when to
//   try again; it promises no e-mail, because the app does not know whether one was sent.
// - Auth sends the e-mail before it answers, so a stalled mail service holds only a waiting account's request open. The action waits
//   at most RESEND_AUTH_DEADLINE_MS (well below the hosting platform's function time limit), then answers "requested" too, so a
//   stall cannot surface as a platform error (review: security SHOULD-FIX 1). How long the answer takes is not hidden (REPORT).
// - Only Auth's request rate limit (over_request_rate_limit), which its limiter applies to the caller before the address is read,
//   is "throttled".
// - Distinct advice only where the app itself establishes the failure, whatever the account: a missing or malformed address
//   ("invalid"; Auth is not asked), the app's own Auth client failing before the request is made ("unavailable"), and, in the form,
//   the browser not reaching the app or not getting its answer ("unavailable").
// The page is told one of these fixed, app-owned outcomes. No provider text, code, address or status is returned or shown, and the
// app logs nothing (the installed SDK writes its own line, with no address, when its request to Auth fails); operators see Auth's
// real answer in Auth's own logs. After "requested" or "throttled" the form waits RESEND_COOLDOWN_MS before it
// sends again (Auth's hosted default minimum interval between e-mails to one address is 60 seconds), so a golfer pressing again
// does not send the requests Auth would refuse.
export type ResendOutcome = "requested" | "throttled" | "invalid" | "unavailable";

export const RESEND_COOLDOWN_MS = 60_000;

/** How long the action waits for Auth before giving the neutral answer: below the platform's 15-second function limit (CLAUDE.md). */
export const RESEND_AUTH_DEADLINE_MS = 8_000;

export const RESEND_COPY = {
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
} as const;

// Auth's own code (auth-js 2.107.0 src/lib/error-codes.ts), recognised by code only, never by message text.
const ADDRESS_INDEPENDENT_LIMIT = "over_request_rate_limit";

// The HTML standard's "valid e-mail address": the rule the form's type="email" field applies, and the format Auth itself accepts
// at signup, so no address an account was created with is refused here. Auth also refuses an address longer than 255 characters
// (validation_failed, before any lookup; observed with the run's Auth, GoTrue v2.196), so the app gives that advice itself.
const EMAIL_ADDRESS =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const EMAIL_MAX_LENGTH = 255;

/** Whether a (trimmed) value is a well-formed e-mail address. Decided from the text alone, before any account is looked up. */
export function isEmailAddress(value: string): boolean {
  return value.length <= EMAIL_MAX_LENGTH && EMAIL_ADDRESS.test(value);
}

/**
 * The call's own result if it settles within `ms`; otherwise undefined (which the action answers like any other result). A failure
 * after the deadline is not left unhandled, and the timer is always cleared.
 */
export function withinDeadline<T>(call: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  // Promise.race subscribes to the call, so a failure after the deadline is handled there and never left unhandled
  return Promise.race([call, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Turns the SDK's answer to `auth.resend` into an outcome. Reads only the result's `error` and that error's `status` and `code`; the
 * message and the (always empty) data are never read. Auth's request rate limit is "throttled"; every other answer, failure or
 * unreadable value is "requested" (see above).
 */
export function interpretResendResult(result: unknown): "requested" | "throttled" {
  const error = typeof result === "object" && result !== null ? (result as { error?: unknown }).error : undefined;
  if (typeof error !== "object" || error === null) return "requested";
  const { status, code } = error as { status?: unknown; code?: unknown };
  return status === 429 && code === ADDRESS_INDEPENDENT_LIMIT ? "throttled" : "requested";
}

/** The outcome the form shows for whatever the action returned: only the action's own fixed values count. */
export function shownOutcome(result: unknown): ResendOutcome {
  const outcome = typeof result === "object" && result !== null ? (result as { outcome?: unknown }).outcome : undefined;
  return outcome === "requested" || outcome === "throttled" || outcome === "invalid" ? outcome : "unavailable";
}

/** Whether an outcome starts the form's wait before another request: only the answers that follow a request to Auth. */
export function startsCooldown(outcome: ResendOutcome): boolean {
  return outcome === "requested" || outcome === "throttled";
}

/**
 * Next.js 14.2.4's own control flow (a redirect or not-found) is left to the framework, never turned into an outcome. Only Next's
 * own shapes count: "NEXT_REDIRECT;<replace|push>;<url>;<status>;" and "NEXT_NOT_FOUND". Nothing here throws one today.
 */
export function isFrameworkSignal(error: unknown): boolean {
  try {
    if (typeof error !== "object" || error === null || !("digest" in error)) return false;
    const digest = (error as { digest?: unknown }).digest;
    if (digest === "NEXT_NOT_FOUND") return true;
    if (typeof digest !== "string") return false;
    const [code, type, url, status] = digest.split(";");
    return code === "NEXT_REDIRECT" && (type === "replace" || type === "push") && !!url && /^30[378]$/.test(status ?? "");
  } catch {
    return false;
  }
}
