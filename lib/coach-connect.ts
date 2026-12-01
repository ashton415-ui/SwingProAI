import "server-only";
import { resolveVerifiedAuth, type createClient } from "@/utils/supabase/server";
import { isNextControlFlow } from "@/lib/golfer-journey-goals-read-state";
import {
  CONNECT_COPY,
  EXPECTED_OWNER_FIELD,
  INVITE_CODE_FIELD,
  type CoachConnections,
  type ConnectOutcome,
  type ConnectResult,
} from "@/lib/coach-connect-copy";

// AG-WEB-READY-10-P11 — "Connect with your coach" on My Lessons (server boundary).
//
// The golfer types the six-character invite code their coach gave them. The server takes ONLY that field from the form (plus
// the rendered-owner comparison metadata, A1 below), trims surrounding spaces, checks its shape, upper-cases it, and calls the existing `link_student_to_coach` RPC as the
// verified caller with that caller's own session-scoped client. The RPC keeps its own authority: it resolves the golfer from
// auth.uid(), resolves the coach by code and role, refuses self-links, and writes `coach_student_relationships`. Nothing here
// writes a relationship, reads another account, or touches `coach_golfer_relationships` (the coach roster's table).
//
// Saved status is always read back from `coach_student_relationships` under row-level security, filtered by the verified
// student id and status = 'active'. A previous success message is never treated as proof of the current state.
//
// No invite code, credential, user id or raw provider error is ever logged or shown: logs carry the outcome code only.
//
// AG-WEB-READY-10-P11-A1 — the invite is bound to the account the page was rendered for (the root Goals form's G1 pattern,
// lib/goal-plan-generation.ts). The form sends that account as one EXPECTED_OWNER_FIELD entry; the golfer enters only the code.
// The expected owner is comparison metadata, never identity: it is checked for shape before Auth is asked, then compared with
// the caller Auth has just verified, and on any mismatch nothing is sent. It never selects a client, an account or a row: the
// RPC still runs on the verified caller's own session-scoped client, and link_student_to_coach still takes the student from
// auth.uid(). Order (the Goals G1 order): rendered owner shape -> verified caller -> owner comparison -> code shape -> the one
// RPC call. Only a missing or malformed rendered owner is refused without asking Auth.

// Six ASCII letters or digits in the ORIGINAL trimmed text, checked before upper-casing: some non-ASCII letters become ASCII
// (or several letters) when upper-cased ("ſ" -> "S", "ß" -> "SS", "ﬀ" -> "FF", "ı" -> "I"), so checking afterwards would
// let them through as another code.
const INVITE_CODE = /^[A-Za-z0-9]{6}$/;
const MAX_RAW_LENGTH = 64;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Exactly one text entry for the invite code; surrounding spaces trimmed; six ASCII letters or digits; then upper-cased.
 *  Anything else is null. */
export function normalizeInviteCode(formData: unknown): string | null {
  if (!(formData instanceof FormData)) return null;
  const entries = formData.getAll(INVITE_CODE_FIELD);
  if (entries.length !== 1 || typeof entries[0] !== "string") return null;
  const raw = entries[0];
  if (raw.length > MAX_RAW_LENGTH) return null;
  const trimmed = raw.trim();
  return INVITE_CODE.test(trimmed) ? trimmed.toUpperCase() : null;
}

/** The rendered owner the form sent: exactly one EXPECTED_OWNER_FIELD text entry holding one canonical UUID (either case),
 *  normalised to lower case. None, several, a File, or anything else (empty, padded, braced, unhyphenated) is null. */
export function expectedOwnerIntent(formData: unknown): string | null {
  if (!(formData instanceof FormData)) return null;
  const entries = formData.getAll(EXPECTED_OWNER_FIELD);
  if (entries.length !== 1 || typeof entries[0] !== "string" || !UUID.test(entries[0])) return null;
  return entries[0].toLowerCase();
}

/** Whether the verified caller is the rendered owner (both normalised; a verified id that is not a UUID never matches). */
function isExpectedOwner(intent: string, verifiedUserId: unknown): boolean {
  return typeof verifiedUserId === "string" && UUID.test(verifiedUserId) && verifiedUserId.toLowerCase() === intent;
}

const ALREADY = /already connected/i;
const INVALID = /invalid code/i;
const SELF = /connect to yourself/i;
const NOT_AUTHENTICATED = /not authenticated/i;

/**
 * Maps the RPC's answer to an outcome. The RPC answers `{ success: true }` or `{ success: false, error: <its own text> }`.
 * Its known refusals are recognised by their stable wording; anything unrecognised is `uncertain`, never success.
 */
export function classifyRpcResponse(response: { data?: unknown; error?: unknown; status?: unknown }): ConnectOutcome {
  const { data, error, status } = response;
  if (error) {
    // 401: PostgREST refused the caller's token (expired): the session has ended and nothing was written. A 403 (a privilege the
    // signed-in role lacks) is not something signing in again would fix, so it stays uncertain, like every other failure.
    if (status === 401) return "session_ended";
    return "uncertain";
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return "uncertain";
  const body = data as { success?: unknown; error?: unknown };
  if (body.success === true) return "linked";
  if (body.success !== false || typeof body.error !== "string") return "uncertain";
  if (ALREADY.test(body.error)) return "already_connected";
  if (INVALID.test(body.error)) return "invalid_code";
  if (SELF.test(body.error)) return "own_code";
  if (NOT_AUTHENTICATED.test(body.error)) return "session_ended";
  return "uncertain";
}

function finish(outcome: ConnectOutcome): ConnectResult {
  console.info(`[coach-connect] ${JSON.stringify({ outcome })}`);
  return { outcome, message: CONNECT_COPY[outcome] };
}

/** The server path behind the form: the rendered owner compared with the verified caller, then that caller's own client,
 *  the one normalised code and the existing RPC. */
export async function connectWithCoach(formData: unknown): Promise<ConnectResult> {
  // A1: without a well-formed rendered owner nothing is done, not even an Auth request (no default, no cookie fallback)
  const intent = expectedOwnerIntent(formData);
  if (intent === null) return finish("page_out_of_date");
  let auth: Awaited<ReturnType<typeof resolveVerifiedAuth>>;
  try {
    auth = await resolveVerifiedAuth();
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    return finish("auth_unavailable");
  }
  if (auth.status === "verification_unavailable") return finish("auth_unavailable");
  if (auth.status !== "authenticated") return finish("session_ended");
  // A1: the verified caller must be the account the page was rendered for; otherwise the invite RPC is never called
  if (!isExpectedOwner(intent, auth.userId)) return finish("account_changed");
  // the code's shape is checked after the account (as the Goals form checks its answers after the owner), so a changed or
  // ended sign-in is reported first; a malformed code still never reaches the RPC
  const code = normalizeInviteCode(formData);
  if (code === null) return finish("malformed");
  let response: { data?: unknown; error?: unknown; status?: unknown };
  try {
    response = await auth.client.rpc("link_student_to_coach", { invite_code: code });
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    return finish("uncertain");
  }
  return finish(classifyRpcResponse(response));
}

// ── saved status ────────────────────────────────────────────────────────────────────────────────────────────────────

type ReadClient = Awaited<ReturnType<typeof createClient>>;
type ReadResponse = { data?: unknown; error?: unknown };

/** Runs one read; a thrown or rejected read is an error response, never an empty list. */
async function settle(run: () => PromiseLike<ReadResponse>): Promise<ReadResponse> {
  try {
    return await run();
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    return { data: null, error: { message: "read failed" } };
  }
}

/**
 * The verified golfer's active invite relationships, read under RLS (`csr_student_select`: auth.uid() = student_id) with an
 * explicit student_id and status filter. Several active coaches are allowed. Coach names come from `users`, which RLS opens
 * to a golfer only for coaches they are actively connected to; if that read fails or any name is missing, only the count
 * is shown. A failed relationship read is `unreadable`, never `none`.
 */
export async function readCoachConnections(client: ReadClient, studentId: string): Promise<CoachConnections> {
  const rel = await settle(() => client.from("coach_student_relationships").select("id, coach_id, created_at")
    .eq("student_id", studentId).eq("status", "active").order("created_at", { ascending: true }));
  if (rel.error || !Array.isArray(rel.data)) return { state: "unreadable" };
  const coachIds = (rel.data as { coach_id?: unknown }[]).map((r) => r.coach_id).filter((id): id is string => typeof id === "string");
  if (coachIds.length !== rel.data.length) return { state: "unreadable" };
  if (coachIds.length === 0) return { state: "none" };
  const people = await settle(() => client.from("users").select("id, full_name, display_name").in("id", coachIds));
  let names: string[] | null = null;
  if (!people.error && Array.isArray(people.data)) {
    const byId = new Map<string, string>();
    for (const p of people.data as { id?: unknown; full_name?: unknown; display_name?: unknown }[]) {
      const name = [p.display_name, p.full_name].find((v): v is string => typeof v === "string" && v.trim().length > 0);
      if (typeof p.id === "string" && name) byId.set(p.id, name.trim());
    }
    const resolved = coachIds.map((id) => byId.get(id));
    names = resolved.every((n): n is string => typeof n === "string") ? resolved : null;
  }
  return { state: "connected", count: coachIds.length, names };
}
