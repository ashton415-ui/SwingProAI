// AG-WEB-READY-10-P8 — the signup and coach-link functions' trusted search path (test helper; no product code).
//
// 20261130120000_signup_coach_link_search_path.sql sets `search_path = pg_catalog, pg_temp` on handle_new_user(),
// link_student_to_coach(text), auto_assign_coach_invite_code() and generate_coach_invite_code(). This module holds their
// expected contract and a mirror of the coach-link caller the product ships today: swingmaster-web/app/actions/coach.ts
// (`linkStudentToCoach`), which normalises the code, refuses anything but 6 characters before calling the database, and
// calls the RPC with the signed-in golfer's session. The root app has no coach-link UI yet.

import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const P8 = readFileSync(path.resolve(__dirname, "../../migrations/20261130120000_signup_coach_link_search_path.sql"), "utf8");
export const TRUSTED = "search_path=pg_catalog, pg_temp";

/** The four functions, their security mode and the search_path entry they carried before P8. Owner: postgres. */
export const P8_FUNCTIONS: Readonly<Record<string, { readonly definer: boolean; readonly installed: string }>> = {
  "handle_new_user()": { definer: true, installed: 'search_path=""' },
  "link_student_to_coach(text)": { definer: true, installed: "search_path=public" },
  "auto_assign_coach_invite_code()": { definer: false, installed: 'search_path=""' },
  "generate_coach_invite_code()": { definer: false, installed: 'search_path=""' },
};

/** generate_coach_invite_code()'s alphabet (no I, O, 0 or 1) and length. */
export const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const INVITE_LENGTH = 6;

/** The database's own answers (link_student_to_coach). */
export const LINK_ANSWERS = {
  ok: { success: true },
  notAuthenticated: { success: false, error: "Not authenticated." },
  invalid: { success: false, error: "Invalid code. Double-check and try again." },
  self: { success: false, error: "You cannot connect to yourself." },
  already: { success: false, error: "You're already connected to this coach." },
} as const;

/** The legacy server action's own answers (swingmaster-web/app/actions/coach.ts), distinct from the database's. The
 *  shipped form (ConnectToCoachForm) strips other characters, caps the input at 6 and disables submit below 6, so a user
 *  does not reach the length answer through the form; the action still enforces it. */
export const FORM_ANSWERS = {
  length: { success: false, error: "Code must be exactly 6 characters." },
  rpcError: { success: false, error: "Something went wrong. Please try again." },
} as const;

/** A client that carries a signed-in user's access token (the action's server client with the user's cookie session). */
export function sessionClient(accessToken: string): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/** An anonymous client (the anon key, no session). */
export function anonClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface LinkOutcome {
  /** where the answer came from: the form's own check, the session check, the RPC's error, or the database's answer */
  readonly stage: "form" | "auth" | "rpc-error" | "database";
  readonly result: { success: boolean; error?: string };
  readonly rpcErrorCode?: string | null;
}

/** The legacy action's contract, step for step (normalise → length 6 → signed-in user → rpc → its answer or a generic error).
 *  The action's server client reads the user from its cookie session; here the same check is `auth.getUser(<the session's
 *  access token>)` (null: no session). */
export async function linkLikeLegacyAction(client: SupabaseClient, inviteCode: string, accessToken: string | null): Promise<LinkOutcome> {
  const code = inviteCode.toUpperCase().trim();
  if (code.length !== INVITE_LENGTH) return { stage: "form", result: FORM_ANSWERS.length };
  const user = accessToken ? (await client.auth.getUser(accessToken)).data.user : null;
  if (!user) return { stage: "auth", result: LINK_ANSWERS.notAuthenticated };
  const { data, error } = await client.rpc("link_student_to_coach", { invite_code: code });
  if (error) return { stage: "rpc-error", result: FORM_ANSWERS.rpcError, rpcErrorCode: error.code ?? null };
  return { stage: "database", result: data as { success: boolean; error?: string } };
}

/** A well-formed code (alphabet and length) that no coach holds: the caller checks it is unused. */
export function wellFormedCode(random: () => number = Math.random): string {
  let s = "";
  for (let i = 0; i < INVITE_LENGTH; i++) s += INVITE_ALPHABET[Math.floor(random() * INVITE_ALPHABET.length)];
  return s;
}
