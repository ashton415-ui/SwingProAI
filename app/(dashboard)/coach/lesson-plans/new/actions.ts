"use server";

import { createLessonForGolfer } from "@/lib/coach-lesson-create";
import type { CreateResult } from "@/lib/coach-lesson-copy";

// AG-WEB-READY-10-P13: a thin Server Action over lib/coach-lesson-create.ts. It takes the draft id, the chosen golfer, the
// title, the instructions and the account the page was rendered for; identity comes from the verified session, and the
// database function create_coach_lesson_plan keeps the authority (coach role, active accepted invite, one lesson per draft).
// It never logs or returns a title, instructions, golfer, credential or raw provider error.

/** Save one lesson for a connected golfer — only for the account the page was rendered for. */
export async function createLessonPlan(formData: FormData): Promise<CreateResult> {
  return createLessonForGolfer(formData);
}
