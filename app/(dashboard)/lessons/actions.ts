"use server";

import { connectWithCoach } from "@/lib/coach-connect";
import type { ConnectResult } from "@/lib/coach-connect-copy";

// AG-WEB-READY-10-P11: a thin Server Action over lib/coach-connect.ts. It takes only the invite code from the form; identity
// comes from the verified session, and the existing link_student_to_coach RPC keeps its own authority. It never logs or
// returns the code, a credential or a raw provider error.
// AG-WEB-READY-10-P11-A1: the form also carries the account the page was rendered for (one expected_owner_id entry),
// forwarded untouched. The boundary requires it and compares it with the verified caller before the RPC: a restriction on
// that caller, never a source of identity, credentials or a row.

/** Connect the signed-in golfer to the coach whose six-character invite code they entered — only for the account the page
 *  was rendered for. */
export async function connectCoach(formData: FormData): Promise<ConnectResult> {
  return connectWithCoach(formData);
}
