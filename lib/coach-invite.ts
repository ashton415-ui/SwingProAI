import "server-only";
import { resolveVerifiedAuth } from "@/utils/supabase/server";
import { isNextControlFlow } from "@/lib/golfer-journey-goals-read-state";
import { expectedOwnerIntent } from "@/lib/coach-connect";
import { INVITE_COPY, SHAREABLE_CODE, type InviteOutcome, type InviteResult } from "@/lib/coach-invite-copy";

// AG-WEB-READY-10-P14 — "Invite Golfer" on My Golfers (server boundary). A signed-in coach presses Invite Golfer and sees their
// own existing invite code, to share personally; the golfer enters it in My Lessons (lib/coach-connect.ts, unchanged).
//
// Order (the Goals G1 / P11-A1 / P13 order): the rendered owner's shape (no Auth request without it) -> the verified caller ->
// rendered owner == verified caller -> ONE read of the caller's own profile row, on the caller's own session-scoped client,
// under row-level security ("Users can view own profile": auth.uid() = id), selecting only `role` and `coach_invite_code`.
// The code is returned only when that row says the caller is a coach and the code has the shape the golfer form accepts.
//
// Identity comes only from the verified session: the form carries no account, golfer or code, and the rendered owner is
// comparison metadata (it never selects a client, an account or a row). Nothing here writes: no code is generated, rotated or
// substituted, and the existing trigger remains the only source of codes. The roster page never reads the code; only this
// deliberate request does. Logs carry the outcome code only: never the code, an id, a token or a provider error.

function finish(outcome: Exclude<InviteOutcome, "revealed">): InviteResult {
  console.info(`[coach-invite] ${JSON.stringify({ outcome })}`);
  return { outcome, message: INVITE_COPY[outcome] };
}

type ProfileRead = { data?: unknown; error?: unknown; status?: unknown };

/** The verified coach's own invite code, or the outcome that withholds it. */
export async function revealCoachInviteCode(formData: unknown): Promise<InviteResult> {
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
  if (typeof auth.userId !== "string" || auth.userId.toLowerCase() !== intent) return finish("account_changed");

  let read: ProfileRead;
  try {
    read = await auth.client.from("users").select("role, coach_invite_code").eq("id", auth.userId).maybeSingle();
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    return finish("unreadable");
  }
  if (read.error) {
    // 401: PostgREST refused the caller's token (it expired after Auth verified it): the session has ended
    return finish(read.status === 401 ? "session_ended" : "unreadable");
  }
  const row = read.data;
  // no row: under RLS the caller's own row is always readable, so a missing one is not something to guess about
  if (!row || typeof row !== "object" || Array.isArray(row)) return finish("unreadable");
  const { role, coach_invite_code: code } = row as { role?: unknown; coach_invite_code?: unknown };
  if (role !== "coach") return finish("not_coach");
  if (typeof code !== "string" || !SHAREABLE_CODE.test(code)) return finish("no_code");
  console.info(`[coach-invite] ${JSON.stringify({ outcome: "revealed" })}`);
  return { outcome: "revealed", message: INVITE_COPY.revealed, code };
}
