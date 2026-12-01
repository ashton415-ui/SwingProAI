// AG-WEB-READY-10-P11 — shared, framework-light types and copy for "Connect with your coach" on My Lessons. Plain data
// only (no server or browser APIs), so the server boundary (lib/coach-connect.ts), the client form and the tests share one
// source of truth. Nothing here describes a roster listing, lesson delivery or coach review: an invite only connects.

export const INVITE_CODE_FIELD = "invite_code";
// AG-WEB-READY-10-P11-A1: the account the page was rendered for (the dashboard layout's server-verified owner, from
// useRenderedSession), sent with the code as comparison metadata only. The server compares it with the caller Auth verifies
// and refuses before the invite RPC when it is missing, malformed, duplicated or another account. It never selects who is linked.
export const EXPECTED_OWNER_FIELD = "expected_owner_id";

export type ConnectOutcome =
  | "linked" // a new or re-activated active relationship
  | "already_connected" // the RPC reports an existing active link for this pair
  | "invalid_code" // well-formed, but no coach has this code
  | "own_code" // the caller's own coach code
  | "malformed" // not six ASCII letters/numbers after trimming; nothing was sent
  | "session_ended" // no verified session, or the database no longer accepts it; nothing was linked
  | "auth_unavailable" // sign-in could not be checked; nothing was sent
  | "account_changed" // the verified caller is not the account this page was rendered for; nothing was sent
  | "page_out_of_date" // the page sent no usable rendered account; nothing was sent
  | "uncertain"; // the request may or may not have reached the database: check saved status before retrying

export interface ConnectResult {
  outcome: ConnectOutcome;
  message: string;
}

export const CONNECT_OUTCOMES: readonly ConnectOutcome[] = [
  "linked", "already_connected", "invalid_code", "own_code", "malformed", "session_ended", "auth_unavailable", "account_changed",
  "page_out_of_date", "uncertain",
];

/** Refusals that mean this page can no longer act for the signed-in account: the golfer is sent to a fresh My Lessons. */
export const OWNER_REFUSALS: ReadonlySet<ConnectOutcome> = new Set<ConnectOutcome>(["account_changed", "page_out_of_date"]);

/**
 * The form's request: exactly the entered code and the account the page was rendered for — or null when the page has no
 * rendered account, in which case nothing is sent (there is no fallback to whichever account the browser holds).
 */
export function buildConnectPayload(entered: unknown, renderedOwnerId: string | null | undefined): FormData | null {
  if (typeof renderedOwnerId !== "string" || renderedOwnerId.length === 0) return null;
  const payload = new FormData();
  payload.set(INVITE_CODE_FIELD, typeof entered === "string" ? entered : "");
  payload.set(EXPECTED_OWNER_FIELD, renderedOwnerId);
  return payload;
}

export const CONNECT_COPY: Record<ConnectOutcome, string> = {
  linked: "You're connected to this coach.",
  already_connected: "You're already connected to this coach.",
  invalid_code: "That code didn't match a coach. Check it with your coach and try again.",
  own_code: "That's your own coach code. Enter the code from the coach you want to connect with.",
  malformed: "Enter the six-character code from your coach, using letters and numbers only.",
  session_ended: "Your session has ended. Sign in again to connect with your coach.",
  auth_unavailable: "We couldn't reach sign-in just now, so your code wasn't sent. Try again in a moment.",
  account_changed:
    "This page was opened for a different account than the one signed in now, so your code wasn't sent. Reopen My Lessons to continue with the account that's signed in.",
  page_out_of_date: "This page is out of date, so your code wasn't sent. Reopen My Lessons to continue.",
  uncertain: "We couldn't confirm whether you're connected. Check your connections before trying again.",
};

/** A server answer the form can trust only if it has exactly this shape; anything else (including an undefined action
 *  result) is treated as uncertain. */
export function asConnectResult(value: unknown): ConnectResult | null {
  if (!value || typeof value !== "object") return null;
  const { outcome, message } = value as { outcome?: unknown; message?: unknown };
  if (typeof outcome !== "string" || !(CONNECT_OUTCOMES as readonly string[]).includes(outcome) || typeof message !== "string") return null;
  return { outcome: outcome as ConnectOutcome, message };
}

export type CoachConnections =
  | { state: "unreadable" }
  | { state: "none" }
  | { state: "connected"; count: number; names: string[] | null };

export const STATUS_COPY = {
  heading: "Your coach connections",
  unreadable: "We couldn't check your coach connections right now.",
  none: "You haven't connected with a coach code yet.",
  connectedTo: "Connected to",
  count: (n: number) => `You have ${n} active coach ${n === 1 ? "connection" : "connections"}.`,
  checkAgain: "Check again",
  checkConnections: "Check my connections",
  checked: "Checked. Your saved connections are shown above.",
  stillUnreadable: "We still couldn't check your connections. Try again in a moment.",
  checking: "Checking your connections…",
  lessonsUnreadable: "We couldn't load your lesson plans right now.",
  lessonsChecking: "Loading your lesson plans…",
  lessonsStillUnreadable: "We still couldn't load your lesson plans. Try again in a moment.",
  noScript: "Turn on JavaScript in your browser to connect with your coach.",
  tryAgain: "Try again",
  pending: "Connecting…",
  reopen: "Reopen My Lessons",
} as const;
