"use server";

import { revealCoachInviteCode } from "@/lib/coach-invite";
import type { InviteResult } from "@/lib/coach-invite-copy";

// AG-WEB-READY-10-P14: a thin Server Action over lib/coach-invite.ts. The form carries only the account the page was rendered
// for (comparison metadata); identity comes from the verified session, the role and code from the caller's own profile row
// under row-level security. It never writes, and never logs the code, an id, a credential or a raw provider error.

/** The signed-in coach's own invite code — only for the account the page was rendered for. */
export async function revealInviteCode(formData: FormData): Promise<InviteResult> {
  return revealCoachInviteCode(formData);
}
