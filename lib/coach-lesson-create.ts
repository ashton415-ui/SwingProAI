import "server-only";
import { resolveVerifiedAuth } from "@/utils/supabase/server";
import { isNextControlFlow } from "@/lib/golfer-journey-goals-read-state";
import { expectedOwnerIntent } from "@/lib/coach-connect";
import {
  CREATE_COPY,
  LESSON_FIELD,
  isUuid,
  normalizeInstructions,
  normalizeTitle,
  validateDraft,
  type CreateOutcome,
  type CreateResult,
} from "@/lib/coach-lesson-copy";

// AG-WEB-READY-10-P13 — "New lesson plan" (server boundary). A signed-in coach sends one lesson to a golfer who accepted the
// coach's invite.
//
// The form sends the draft id, the chosen golfer, the title, the instructions and the account the page was rendered for. The
// server checks, in the Goals G1 / P11-A1 order: the rendered owner's shape (no Auth request without it) -> the verified
// caller -> rendered owner == verified caller -> the draft's fields -> ONE call of public.create_coach_lesson_plan on the
// caller's own session-scoped client. The database function decides everything that matters: it takes the coach from
// auth.uid(), requires the coach role and an ACTIVE accepted invite for (coach, golfer) at save time, validates again, and
// saves at most one lesson per draft id. Nothing here writes a table, chooses an account, or uses a privileged client.
//
// Logs carry the outcome code only: never a title, instructions, golfer, draft id or provider error.

const MAX_RAW = { title: 1000, instructions: 20000 } as const;

function oneText(formData: FormData, field: string): string | null {
  const entries = formData.getAll(field);
  return entries.length === 1 && typeof entries[0] === "string" ? entries[0] : null;
}

export type LessonDraft = { lessonId: string; golferId: string; title: string; instructions: string };

/** The draft's fields, or the outcome that refuses them. A missing or malformed draft id means the page is out of date. */
export function readLessonDraft(formData: unknown): LessonDraft | { refused: CreateOutcome } {
  if (!(formData instanceof FormData)) return { refused: "page_out_of_date" };
  const lessonId = oneText(formData, LESSON_FIELD.lessonId);
  if (!isUuid(lessonId)) return { refused: "page_out_of_date" };
  const golferId = oneText(formData, LESSON_FIELD.golfer);
  const title = oneText(formData, LESSON_FIELD.title);
  const instructions = oneText(formData, LESSON_FIELD.instructions);
  if (title !== null && title.length > MAX_RAW.title) return { refused: "invalid_title" };
  if (instructions !== null && instructions.length > MAX_RAW.instructions) return { refused: "invalid_instructions" };
  const errors = validateDraft({ golfer: golferId, title, instructions });
  if (errors.golfer) return { refused: "invalid_recipient" };
  if (errors.title) return { refused: "invalid_title" };
  if (errors.instructions) return { refused: "invalid_instructions" };
  // saved exactly as the coach wrote them: trimmed, with "\n" line breaks (the same values a retry of this draft sends)
  return { lessonId: lessonId.toLowerCase(), golferId: String(golferId).toLowerCase(), title: normalizeTitle(title), instructions: normalizeInstructions(instructions) };
}

const DB_OUTCOMES: Record<string, CreateOutcome> = {
  created: "created",
  already_saved: "already_saved",
  not_connected: "not_connected",
  not_coach: "not_coach",
  invalid_title: "invalid_title",
  invalid_instructions: "invalid_instructions",
  invalid_request: "invalid_recipient",
  conflict: "conflict",
  not_authenticated: "session_ended",
};

/**
 * Maps the function's answer. It answers `{ outcome, lesson_id? }`. A saved answer must carry the lesson id. A refused token
 * (401) means the session has ended and nothing was saved; any other failure, or an answer of any other shape, is
 * `uncertain`, never success — saving the same draft again is safe.
 */
export function classifyCreateResponse(response: { data?: unknown; error?: unknown; status?: unknown }): { outcome: CreateOutcome; lessonId?: string } {
  const { data, error, status } = response;
  if (error) return { outcome: status === 401 ? "session_ended" : "uncertain" };
  if (!data || typeof data !== "object" || Array.isArray(data)) return { outcome: "uncertain" };
  const body = data as { outcome?: unknown; lesson_id?: unknown };
  const outcome = typeof body.outcome === "string" ? DB_OUTCOMES[body.outcome] : undefined;
  if (!outcome) return { outcome: "uncertain" };
  if (outcome === "created" || outcome === "already_saved") {
    return isUuid(body.lesson_id) ? { outcome, lessonId: body.lesson_id.toLowerCase() } : { outcome: "uncertain" };
  }
  return { outcome };
}

function finish(outcome: CreateOutcome, lessonId?: string): CreateResult {
  console.info(`[coach-lesson] ${JSON.stringify({ outcome })}`);
  return { outcome, message: CREATE_COPY[outcome], ...(lessonId ? { lessonId } : {}) };
}

/** The server path behind the New Plan form. */
export async function createLessonForGolfer(formData: unknown): Promise<CreateResult> {
  // without a well-formed rendered owner nothing is done, not even an Auth request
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
  const draft = readLessonDraft(formData);
  if ("refused" in draft) return finish(draft.refused);
  let response: { data?: unknown; error?: unknown; status?: unknown };
  try {
    response = await auth.client.rpc("create_coach_lesson_plan", {
      p_lesson_id: draft.lessonId,
      p_golfer_id: draft.golferId,
      p_title: draft.title,
      p_instructions: draft.instructions,
    });
  } catch (error) {
    if (isNextControlFlow(error)) throw error;
    return finish("uncertain");
  }
  const { outcome, lessonId } = classifyCreateResponse(response);
  return finish(outcome, lessonId);
}
