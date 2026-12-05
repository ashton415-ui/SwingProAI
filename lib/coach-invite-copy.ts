// AG-WEB-READY-10-P14 — "Invite Golfer" on My Golfers: shared, framework-light types and copy. Plain data only (no server or
// browser APIs), so the server boundary (lib/coach-invite.ts), the client control and the tests share one source of truth.
//
// The coach's own invite code is the existing public.users.coach_invite_code, assigned by the existing trigger when the coach
// role is set. This feature only SHOWS it to that coach on a deliberate press; it never creates, rotates or substitutes one,
// and it never sends it to anyone: the coach shares it personally, and the golfer enters it in My Lessons (lib/coach-connect.ts).

import { EXPECTED_OWNER_FIELD } from "@/lib/coach-connect-copy";

// the account the page was rendered for, sent as comparison metadata only (the P11-A1 / P13 pattern, same field name)
export const INVITE_OWNER_FIELD = EXPECTED_OWNER_FIELD;

export type InviteOutcome =
  | "revealed" // the verified coach's own code, returned to that coach only
  | "no_code" // a coach without a usable code (none stored, or one golfers could not enter): nothing is shown or made up
  | "not_coach" // the verified caller is not a coach (a golfer, an admin): no code is shown
  | "unreadable" // the profile read failed or answered nothing usable: nothing changed
  | "session_ended" // no verified session, or the database no longer accepts it
  | "auth_unavailable" // sign-in could not be checked
  | "account_changed" // the verified caller is not the account this page was rendered for
  | "page_out_of_date" // the page sent no usable rendered account
  | "sign_in_unconfirmed"; // the control's own local check: the browser's stored sign-in could not be read, so a shown code was hidden

export const INVITE_OUTCOMES: readonly InviteOutcome[] = [
  "revealed", "no_code", "not_coach", "unreadable", "session_ended", "auth_unavailable", "account_changed", "page_out_of_date", "sign_in_unconfirmed",
];

export interface InviteResult {
  outcome: InviteOutcome;
  message: string;
  /** present only when outcome is "revealed" */
  code?: string;
}

// What the golfer form accepts (lib/coach-connect.ts normalizeInviteCode: six ASCII letters or digits, upper-cased). A stored value
// of any other shape could not be entered by a golfer, so it is never shown as if it were usable.
export const SHAREABLE_CODE = /^[A-Z0-9]{6}$/;

/** Refusals after which this page can no longer act for the signed-in account: only a fresh My Golfers continues. */
export const INVITE_OWNER_REFUSALS: ReadonlySet<InviteOutcome> = new Set<InviteOutcome>(["account_changed", "page_out_of_date"]);
/** Answers worth trying again from the same page (nothing about the account changed). */
export const INVITE_RETRYABLE: ReadonlySet<InviteOutcome> = new Set<InviteOutcome>(["no_code", "unreadable", "auth_unavailable", "sign_in_unconfirmed"]);

export const INVITE_COPY: Record<InviteOutcome, string> = {
  revealed: "Here's your invite code.",
  // the app offers no way to create a code (the existing trigger assigns one when an account becomes a coach): the message says
  // so plainly, makes nothing up, and Try again only reads again
  no_code:
    "Your coach account doesn't have an invite code yet, so there's nothing to share. Nothing was changed. If your account is set up with a code later, select Try again to see it.",
  not_coach: "Only coaches have an invite code to share.",
  unreadable: "We couldn't load your invite code right now. Nothing has changed. Try again in a moment.",
  session_ended: "Your session has ended, so your invite code isn't shown. Sign in again to see it.",
  auth_unavailable: "We couldn't reach sign-in just now, so your invite code isn't shown. Try again in a moment.",
  account_changed:
    "This page was opened for a different account than the one signed in now, so the invite code isn't shown. Reopen My Golfers to continue with the account that's signed in.",
  page_out_of_date: "This page is out of date, so the invite code isn't shown. Reopen My Golfers to continue.",
  sign_in_unconfirmed: "We couldn't confirm this browser's sign-in just now, so your invite code is hidden. Try again in a moment.",
};

export const INVITE_UI = {
  open: "Invite Golfer",
  heading: "Invite a golfer",
  intro: "Share this code with your golfer yourself, for example in a message.",
  steps: [
    "Your golfer opens My Lessons in SwingProAI (on a phone, it's under More).",
    "Under Connect with your coach, they enter this code and select Connect.",
    "They then appear in My Golfers as Connected.",
  ],
  codeLabel: "Your invite code",
  loading: "Loading your invite code…",
  copy: "Copy code",
  copied: "Copied",
  copiedStatus: "Code copied. Paste it into a message to your golfer.",
  copyUnavailable: "Copying isn't available in this browser. Select the code above and copy it yourself, or write it down.",
  copyFailed: "We couldn't copy the code. Select the code above and copy it yourself, or write it down.",
  tryAgain: "Try again",
  close: "Close",
  reopen: "Reopen My Golfers",
  signIn: "Sign in",
} as const;

/** The request: exactly the account the page was rendered for — or null when there is none, in which case nothing is sent. */
export function buildInvitePayload(renderedOwnerId: string | null | undefined): FormData | null {
  if (typeof renderedOwnerId !== "string" || renderedOwnerId.length === 0) return null;
  const payload = new FormData();
  payload.set(INVITE_OWNER_FIELD, renderedOwnerId);
  return payload;
}

/** A server answer the control can trust only if it has exactly this shape: a code only with "revealed", and only one a golfer
 *  could enter. Anything else (including an undefined action result) is null and shown as unreadable. */
export function asInviteResult(value: unknown): InviteResult | null {
  if (!value || typeof value !== "object") return null;
  const { outcome, message, code } = value as { outcome?: unknown; message?: unknown; code?: unknown };
  if (typeof outcome !== "string" || !(INVITE_OUTCOMES as readonly string[]).includes(outcome) || typeof message !== "string") return null;
  if (outcome === "revealed") {
    if (typeof code !== "string" || !SHAREABLE_CODE.test(code)) return null;
    return { outcome, message, code };
  }
  if (code !== undefined) return null;
  return { outcome: outcome as InviteOutcome, message };
}
