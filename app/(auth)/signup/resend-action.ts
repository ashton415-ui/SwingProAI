"use server";

import { createClient } from "@/utils/supabase/server";
import { RESEND_AUTH_DEADLINE_MS, interpretResendResult, isEmailAddress, isFrameworkSignal, withinDeadline, type ResendOutcome } from "@/lib/signup-resend";

// AG-WEB-READY-10-P16: one request for a new signup confirmation email, made only when the golfer presses the button
// (lib/signup-resend.ts). It uses the same server Auth client as the signup action (no session of its own: nothing is
// published, replaced or ended) and Auth's signup resend with no redirect of its own, so the new link leads where the original
// signup's did. Only the address field is read; no account is created; the answer is one of the fixed outcomes, never the
// provider's text, code or status, and the action logs nothing about the request or places it in a URL.
// P16-A1: once Auth has been asked, whatever happens (an answer, a failure, an exception, or no answer within
// RESEND_AUTH_DEADLINE_MS) is decided by interpretResendResult alone, so a failure that only a waiting account can meet gets the same
// answer as everyone else. Before that, only failures the app establishes for itself get their own answer: no usable address
// ("invalid") and no Auth client ("unavailable").
export async function resendConfirmationAction(formData: FormData): Promise<{ outcome: ResendOutcome }> {
  let email: string;
  try {
    const value = formData.get("email");
    email = typeof value === "string" ? value.trim() : "";
  } catch {
    return { outcome: "invalid" }; // not a form submission: nothing to send; Auth is not asked
  }
  if (!isEmailAddress(email)) return { outcome: "invalid" }; // missing or malformed: Auth is not asked

  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    supabase = await createClient();
  } catch (error) {
    if (isFrameworkSignal(error)) throw error;
    return { outcome: "unavailable" }; // the app's own client failed: Auth was not asked
  }

  let result: unknown;
  try {
    result = await withinDeadline(supabase.auth.resend({ type: "signup", email }), RESEND_AUTH_DEADLINE_MS);
  } catch (error) {
    if (isFrameworkSignal(error)) throw error;
    result = undefined; // Auth was asked; an exception is answered like any other result
  }
  return { outcome: interpretResendResult(result) };
}
