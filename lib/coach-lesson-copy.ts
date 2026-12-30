// AG-WEB-READY-10-P13 — "New lesson plan": shared, framework-light types, limits, validation and copy for the coach's lesson
// form. Plain data and pure functions only (no server or browser APIs), so the server boundary (lib/coach-lesson-create.ts),
// the client form and the tests share one source of truth. The same limits are enforced again by the database function
// public.create_coach_lesson_plan (migration 20261201120000), which has the final say.

export const LESSON_FIELD = {
  /** the draft id: one lesson per draft (a repeated save of the same draft returns the lesson already saved) */
  lessonId: "lesson_id",
  golfer: "golfer_id",
  title: "title",
  instructions: "instructions",
  /** the account the page was rendered for (comparison metadata only; P11-A1 / Goals G1 pattern) */
  owner: "expected_owner_id",
} as const;

export const TITLE_MAX = 120;
export const INSTRUCTIONS_MAX = 4000;

export type CreateOutcome =
  | "created" // the lesson was saved now
  | "already_saved" // this draft was saved earlier (a second click, a lost reply or a retry): still exactly one lesson
  | "invalid_recipient" // no connected golfer chosen
  | "invalid_title"
  | "invalid_instructions"
  | "not_connected" // the golfer has no active accepted invite with this coach at save time: nothing saved
  | "not_coach" // the signed-in account is not a coach: nothing saved
  | "session_ended" // no verified session, or the database no longer accepts it: nothing saved
  | "auth_unavailable" // sign-in could not be checked: nothing sent
  | "account_changed" // the verified caller is not the account the page was rendered for: nothing sent
  | "page_out_of_date" // the page sent no usable rendered account or draft id: nothing sent
  | "conflict" // the draft id belongs to another lesson: nothing saved
  | "uncertain"; // the request may or may not have reached the database: saving the same draft again is safe

export interface CreateResult {
  outcome: CreateOutcome;
  message: string;
  /** present only when the lesson is saved */
  lessonId?: string;
}

export const CREATE_OUTCOMES: readonly CreateOutcome[] = [
  "created", "already_saved", "invalid_recipient", "invalid_title", "invalid_instructions", "not_connected", "not_coach",
  "session_ended", "auth_unavailable", "account_changed", "page_out_of_date", "conflict", "uncertain",
];

/** Outcomes that mean the lesson is saved: the only ones that show success. */
export const SAVED_OUTCOMES: ReadonlySet<CreateOutcome> = new Set<CreateOutcome>(["created", "already_saved"]);
/** Refusals that mean this page can no longer act for the signed-in account. */
export const LESSON_OWNER_REFUSALS: ReadonlySet<CreateOutcome> = new Set<CreateOutcome>(["account_changed", "page_out_of_date"]);
/** Refusals tied to one field: the form marks that field and keeps the draft. */
export const FIELD_OF_OUTCOME: Partial<Record<CreateOutcome, "golfer" | "title" | "instructions">> = {
  invalid_recipient: "golfer",
  invalid_title: "title",
  invalid_instructions: "instructions",
};

export const CREATE_COPY: Record<CreateOutcome, string> = {
  created: "Your golfer can open it in My Lessons now.",
  already_saved: "It was already sent by an earlier try, so there's still just one copy. Your golfer can open it in My Lessons.",
  invalid_recipient: "Choose a connected golfer to send this lesson to.",
  invalid_title: `Give the lesson a one-line title of up to ${TITLE_MAX} characters.`,
  invalid_instructions: `Add instructions for your golfer, up to ${INSTRUCTIONS_MAX.toLocaleString("en-US")} characters.`,
  not_connected: "This golfer isn't connected to you right now, so the lesson wasn't sent. Your draft is still here.",
  not_coach: "Only coach accounts can send lessons. Nothing was sent.",
  session_ended: "Your session has ended, so the lesson wasn't sent. Copy anything you want to keep, then sign in again.",
  auth_unavailable: "We couldn't reach sign-in just now, so the lesson wasn't sent. Your draft is still here. Try again in a moment.",
  account_changed:
    "This page was opened for a different account than the one signed in now, so the lesson wasn't sent. Reopen New Plan to continue with the account that's signed in.",
  page_out_of_date: "This page is out of date, so the lesson wasn't sent. Reopen New Plan to continue.",
  conflict:
    "An earlier version of this lesson may already have been sent, so this one wasn't. Check Lesson Plans before sending it again.",
  uncertain:
    "We couldn't confirm whether the lesson was sent. Your draft is still here. Select Save lesson again without changing anything: it won't send a second copy.",
};

/**
 * AG-WEB-READY-10-P13-A1 — what is known about the draft, as opposed to the latest attempt. After an uncertain answer (a lost
 * reply: the lesson may already be saved) a later attempt that the server refuses before reaching the database (sign-in
 * unavailable, session ended, another account, an out-of-date page, no coach role) says only that this attempt sent nothing;
 * the earlier save is still unknown. These messages replace CREATE_COPY for those answers while the outcome is unknown.
 */
export const UNKNOWN_DELIVERY_COPY: Partial<Record<CreateOutcome, string>> = {
  auth_unavailable:
    "We couldn't reach sign-in just now, so this try didn't send anything, and we still can't tell whether your earlier save went through. Your draft is unchanged. Select Save lesson again in a moment: it won't send a second copy.",
  session_ended:
    "Your session has ended, so this try didn't send anything, and we still can't tell whether your earlier save went through. Sign in again in a new tab, then come back to this tab and select Save lesson: it won't send a second copy. Or check Lesson Plans once you're signed in.",
  account_changed:
    "This page was opened for a different account than the one signed in now, so this try didn't send anything, and we still can't tell whether the earlier save went through. Sign in as the coach who wrote it and check Lesson Plans before sending it again.",
  page_out_of_date:
    "This page is out of date, so this try didn't send anything, and we still can't tell whether your earlier save went through. Check Lesson Plans before sending it again.",
  not_coach:
    "This account can't send lessons right now, so this try didn't send anything, and we still can't tell whether your earlier save went through. Check Lesson Plans before sending it again.",
};

/** Answers in which the database decided this draft's fate (saved, or refused it for a stated reason): the outcome is known. */
export const DEFINITE_OUTCOMES: ReadonlySet<CreateOutcome> = new Set<CreateOutcome>([
  "created", "already_saved", "not_connected", "conflict", "invalid_recipient", "invalid_title", "invalid_instructions",
]);

/** Whether the draft's delivery is unknown after this answer: an uncertain answer makes it unknown, a definite one known. */
export function nextDeliveryUnknown(unknownBefore: boolean, outcome: CreateOutcome): boolean {
  if (outcome === "uncertain") return true;
  if (DEFINITE_OUTCOMES.has(outcome)) return false;
  return unknownBefore;
}

/** The message for an answer, given whether the draft's delivery is unknown (after nextDeliveryUnknown). */
export function resultMessage(result: CreateResult, deliveryUnknown: boolean): string {
  return (deliveryUnknown ? UNKNOWN_DELIVERY_COPY[result.outcome] : undefined) ?? result.message;
}

export const FORM_COPY = {
  heading: "New lesson plan",
  golferLabel: "Golfer",
  golferPlaceholder: "Choose a connected golfer",
  golferHint: "Only golfers who accepted your invite code can receive lessons.",
  titleLabel: "Title",
  titleHint: `Up to ${TITLE_MAX} characters.`,
  instructionsLabel: "Instructions",
  instructionsHint: `What should your golfer work on? Up to ${INSTRUCTIONS_MAX.toLocaleString("en-US")} characters.`,
  save: "Save lesson",
  saving: "Saving…",
  sentTo: (name: string) => `Lesson sent to ${name}.`,
  viewPlans: "View lesson plans",
  another: "Write another lesson",
  reopen: "Reopen New Plan",
  signIn: "Sign in",
  signInNewTab: "Open sign-in in a new tab",
  back: "Back to Lesson Plans",
  fixFields: "Check the highlighted fields.",
  titleFormat: "Remove hidden formatting characters (such as zero-width spaces or text-direction marks) from the title.",
  instructionsFormat: "Remove text-direction formatting characters from the instructions.",
  lockedDraft:
    "Your draft is locked so that trying again matches what may already have been sent. If you leave this page or switch accounts, check Lesson Plans before writing this lesson again.",
} as const;

/** The title as the database stores it: surrounding spaces, tabs and line breaks removed. */
export function normalizeTitle(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "") : "";
}
/**
 * The instructions as they are saved: line breaks as "\n" (a browser sends a textarea's line breaks as "\r\n" in a multipart
 * request), surrounding whitespace removed, inner line breaks kept.
 */
export function normalizeInstructions(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").replace(/^[ \t\n]+|[ \t\n]+$/g, "") : "";
}

// C0 and C1 control characters (the database's [[:cntrl:]] check has the final say)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// invisible and text-direction format characters a title must not carry (they can hide or reorder text in a golfer's list):
// ALM, Mongolian vowel separator, zero-width space, LRM/RLM, bidi embeddings and overrides, word joiner and invisible
// operators, bidi isolates, byte-order mark. Zero-width joiners (emoji sequences, scripts) stay allowed. Same set as the database.
const TITLE_FORMAT = /[\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
// bidi embeddings, overrides and isolates: refused in instructions too
const BIDI_CONTROL = /[\u202a-\u202e\u2066-\u2069]/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export type DraftErrors = Partial<Record<"golfer" | "title" | "instructions", string>>;

/**
 * The same rules the database applies, checked before anything is sent: a recipient (one of the offered connected golfers when
 * a list is given), a title of 1..120 characters without control characters, and instructions of 1..4000 characters.
 * Lengths count Unicode code points, as PostgreSQL's char_length does.
 */
export function validateDraft(draft: { golfer: unknown; title: unknown; instructions: unknown }, offered?: readonly string[]): DraftErrors {
  const errors: DraftErrors = {};
  if (!isUuid(draft.golfer) || (offered && !offered.includes(String(draft.golfer)))) errors.golfer = CREATE_COPY.invalid_recipient;
  const title = normalizeTitle(draft.title);
  const titleLength = Array.from(title).length;
  if (titleLength < 1 || titleLength > TITLE_MAX || CONTROL.test(title)) errors.title = CREATE_COPY.invalid_title;
  else if (TITLE_FORMAT.test(title)) errors.title = FORM_COPY.titleFormat;
  const instructions = normalizeInstructions(draft.instructions);
  const instructionsLength = Array.from(instructions).length;
  if (instructionsLength < 1 || instructionsLength > INSTRUCTIONS_MAX) errors.instructions = CREATE_COPY.invalid_instructions;
  else if (BIDI_CONTROL.test(instructions)) errors.instructions = FORM_COPY.instructionsFormat;
  return errors;
}

/**
 * The form's request: the draft id, the chosen golfer, the title and instructions as typed, and the account the page was
 * rendered for — or null when the page has no rendered account or no draft id, in which case nothing is sent.
 */
export function buildLessonPayload(
  draft: { lessonId: unknown; golfer: unknown; title: unknown; instructions: unknown },
  renderedOwnerId: string | null | undefined,
): FormData | null {
  if (typeof renderedOwnerId !== "string" || renderedOwnerId.length === 0 || !isUuid(draft.lessonId)) return null;
  const payload = new FormData();
  payload.set(LESSON_FIELD.lessonId, draft.lessonId);
  payload.set(LESSON_FIELD.golfer, typeof draft.golfer === "string" ? draft.golfer : "");
  payload.set(LESSON_FIELD.title, typeof draft.title === "string" ? draft.title : "");
  payload.set(LESSON_FIELD.instructions, typeof draft.instructions === "string" ? draft.instructions : "");
  payload.set(LESSON_FIELD.owner, renderedOwnerId);
  return payload;
}

/** A server answer the form can trust only with exactly this shape; anything else is treated as uncertain. */
export function asCreateResult(value: unknown): CreateResult | null {
  if (!value || typeof value !== "object") return null;
  const { outcome, message, lessonId } = value as { outcome?: unknown; message?: unknown; lessonId?: unknown };
  if (typeof outcome !== "string" || !(CREATE_OUTCOMES as readonly string[]).includes(outcome) || typeof message !== "string") return null;
  if (SAVED_OUTCOMES.has(outcome as CreateOutcome) && !isUuid(lessonId)) return null;
  return { outcome: outcome as CreateOutcome, message, ...(isUuid(lessonId) ? { lessonId } : {}) };
}
