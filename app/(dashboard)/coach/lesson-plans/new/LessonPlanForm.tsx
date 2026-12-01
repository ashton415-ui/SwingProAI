"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { createLessonPlan } from "./actions";
import { useRenderedSession } from "@/components/navigation/SessionKeeper";
import {
  CREATE_COPY,
  FIELD_OF_OUTCOME,
  FORM_COPY,
  LESSON_OWNER_REFUSALS,
  SAVED_OUTCOMES,
  asCreateResult,
  buildLessonPayload,
  nextDeliveryUnknown,
  normalizeTitle,
  resultMessage,
  validateDraft,
  type CreateResult,
  type DraftErrors,
} from "@/lib/coach-lesson-copy";

// AG-WEB-READY-10-P13 — the New Plan form. Saving is the coach's deliberate action (Save lesson, or Enter in the title), never
// on load. The draft (golfer, title, instructions) stays on screen after every recoverable answer: a validation message, a
// golfer who is no longer connected, a sign-in outage, an uncertain answer. Success is shown only when the server reports the
// lesson saved (created, or already saved by an earlier attempt of this same draft). Every attempt of one draft carries the
// same draft id, so a second click, a lost reply or a retry can never create a second lesson; a lock in this component also
// stops a second submit while one is in flight. The request names the account the page was rendered for, and the server
// refuses before saving when it is not the signed-in account (the P11-A1 / Goals G1 pattern).
//
// AG-WEB-READY-10-P13-A1 — the latest attempt and the draft are told apart. After an uncertain answer (a lost reply: the
// lesson may already be saved) the draft's delivery stays UNKNOWN, and the draft stays locked with its id, until the database
// gives a definite answer. A later attempt the server refuses before the database (sign-in unavailable, session ended,
// another account, an out-of-date page, no coach role) then says that nothing more was sent and that the earlier save is still
// unknown, and when to check Lesson Plans (lib/coach-lesson-copy.ts UNKNOWN_DELIVERY_COPY); after an ended session the
// sign-in link opens a new tab, so this draft (same id) can be saved again here: the database answers "already sent" if the
// earlier save landed. On an answer that another account is signed in now, the former account's draft is removed from the
// page as well as from the screen. (When the dashboard's rendered-session boundary itself sees the sign-in end or change, it
// replaces the whole page with its own guidance; the lock note shown after the lost reply already says to check Lesson
// Plans in that case.)

const LABEL = "block text-xs font-black uppercase tracking-widest text-gray-300 mb-2";
const FIELD =
  "w-full min-h-11 px-4 py-3 bg-black/40 border rounded-2xl text-white text-base focus:outline-none focus:border-golf-green focus:ring-2 focus:ring-golf-green read-only:opacity-70";
const PRIMARY =
  "inline-flex items-center justify-center gap-2 min-h-11 min-w-11 px-5 rounded-xl bg-golf-green hover:bg-golf-green/90 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed disabled:opacity-50 text-sm font-black uppercase tracking-widest text-golf-dark transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const SECONDARY =
  "inline-flex items-center justify-center min-h-11 min-w-11 px-4 rounded-xl border border-white/15 text-sm font-semibold text-gray-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

/** a golfer the coach can tell apart by name (lib/coach-roster.ts readyToSend), with the label shown */
type Recipient = { id: string; name: string };

/** A version-4 UUID for the draft (crypto.randomUUID where available). */
function newDraftId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export default function LessonPlanForm({
  recipients,
  initialGolfer,
  golferNoteId,
}: {
  recipients: Recipient[];
  initialGolfer: string | null;
  /** P13-A1: the page's note about golfers not offered (or the roster's choice not selected), read with the golfer select */
  golferNoteId?: string;
}) {
  const router = useRouter();
  const rendered = useRenderedSession();
  const [isPending, startSave] = useTransition();
  const [hydrated, setHydrated] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [golfer, setGolfer] = useState(initialGolfer ?? "");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [errors, setErrors] = useState<DraftErrors>({});
  const [result, setResult] = useState<CreateResult | null>(null);
  const [saved, setSaved] = useState<{ name: string; title: string } | null>(null);
  // after "Write another lesson" the success view (and the button that had focus) is gone: focus moves into the new form
  const [focusForm, setFocusForm] = useState(false);
  const inFlight = useRef(false);
  const golferRef = useRef<HTMLSelectElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const sentRef = useRef<HTMLHeadingElement>(null);
  const reopenRef = useRef<HTMLAnchorElement>(null);
  const ownerRefused = result !== null && LESSON_OWNER_REFUSALS.has(result.outcome);
  // After an uncertain answer the lesson may already be saved: the draft's delivery is unknown and the draft stays locked until
  // the database gives a definite answer (saved, already saved, not connected, conflict, or a field refusal), so only an
  // unchanged retry is possible — never an edited second version. A later sign-in, session, account or outage answer keeps both.
  const [deliveryUnknown, setDeliveryUnknown] = useState(false);
  const locked = isPending || deliveryUnknown;

  // until hydrated the controls are disabled: a submit before then would be the browser's own form post
  useEffect(() => {
    setDraftId(newDraftId());
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (saved) sentRef.current?.focus();
  }, [saved]);
  useEffect(() => {
    if (ownerRefused) reopenRef.current?.focus();
  }, [ownerRefused]);
  useEffect(() => {
    if (saved || !focusForm) return;
    setFocusForm(false);
    (golfer ? titleRef : golferRef).current?.focus();
  }, [saved, focusForm, golfer]);

  /** a field the coach edits is no longer marked with an earlier error (nor the status line, when it was that field's) */
  function edited(field: "golfer" | "title" | "instructions") {
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
    if (result && FIELD_OF_OUTCOME[result.outcome] === field) setResult(null);
  }

  function focusFirst(e: DraftErrors) {
    if (e.golfer) golferRef.current?.focus();
    else if (e.title) titleRef.current?.focus();
    else if (e.instructions) instructionsRef.current?.focus();
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || isPending || !hydrated || saved || ownerRefused) return;
    const found = validateDraft({ golfer, title, instructions }, recipients.map((r) => r.id));
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setResult(null);
      focusFirst(found);
      return;
    }
    setErrors({});
    const payload = buildLessonPayload({ lessonId: draftId, golfer, title, instructions }, rendered?.ownerId);
    if (payload === null) {
      // nothing is sent from this page; after an uncertain answer the earlier save is still unknown
      const refused: CreateResult = { outcome: "page_out_of_date", message: CREATE_COPY.page_out_of_date };
      setResult({ ...refused, message: resultMessage(refused, deliveryUnknown) });
      return;
    }
    const sent = { name: recipients.find((r) => r.id === golfer)?.name ?? "", title: normalizeTitle(title) };
    inFlight.current = true;
    setResult(null);
    startSave(async () => {
      let answer: CreateResult | null = null;
      try {
        answer = asCreateResult(await createLessonPlan(payload));
      } catch {
        answer = null;
      }
      const answered: CreateResult = answer ?? { outcome: "uncertain", message: CREATE_COPY.uncertain };
      inFlight.current = false;
      // what is known about this draft now (only this attempt can change it: the draft is locked while one is in flight)
      const unknownNow = nextDeliveryUnknown(deliveryUnknown, answered.outcome);
      const shown: CreateResult = { ...answered, message: resultMessage(answered, unknownNow) };
      setDeliveryUnknown(unknownNow);
      setResult(shown);
      if (shown.outcome === "account_changed") {
        // another account is signed in now: the former account's draft leaves the page, not only the screen
        setGolfer("");
        setTitle("");
        setInstructions("");
        setErrors({});
      }
      if (SAVED_OUTCOMES.has(shown.outcome)) {
        setSaved(sent);
        // the lesson now exists: drop the browser's cached copies of the coach pages, so Lesson Plans (and the portal count)
        // show it on the next visit instead of a list cached before this save
        router.refresh();
        return;
      }
      const field = FIELD_OF_OUTCOME[shown.outcome];
      if (field) {
        const e = { [field]: shown.message } as DraftErrors;
        setErrors(e);
        focusFirst(e);
      }
    });
  }

  function writeAnother() {
    setDraftId(newDraftId());
    setTitle("");
    setInstructions("");
    setErrors({});
    setResult(null);
    setSaved(null);
    setDeliveryUnknown(false);
    setFocusForm(true);
  }

  if (saved) {
    return (
      <section aria-labelledby="lesson-sent-heading" className="bg-golf-surface border border-golf-green/20 rounded-4xl p-6">
        <h2 id="lesson-sent-heading" ref={sentRef} tabIndex={-1} className="text-lg font-black text-white rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
          {FORM_COPY.sentTo(saved.name)}
        </h2>
        <p role="status" className="text-sm text-golf-green mt-2">{result?.message}</p>
        <p className="text-sm text-gray-300 mt-3 break-words" data-sent-title="true">{saved.title}</p>
        <div className="flex flex-wrap gap-3 mt-6">
          <Link href="/coach/lesson-plans" className={PRIMARY}>{FORM_COPY.viewPlans}</Link>
          <button type="button" onClick={writeAnother} className={SECONDARY}>{FORM_COPY.another}</button>
        </div>
      </section>
    );
  }

  // P13-A1: while the earlier save is unknown, the lock note (which also says when to check Lesson Plans) is part of every
  // field's and the Save button's description, so it is read wherever focus is
  const lockNote = deliveryUnknown && !isPending ? "lesson-locked-note" : null;
  const describe = (id: string, hint: string, error: string | undefined, extra: string | null = null) =>
    [error ? `${id}-error` : null, hint, extra, lockNote].filter(Boolean).join(" ");
  const statusText = isPending ? FORM_COPY.saving : result ? result.message : Object.keys(errors).length > 0 ? FORM_COPY.fixFields : "";

  return (
    <section aria-label={FORM_COPY.heading} className="bg-golf-surface border border-white/5 rounded-4xl p-6">
      {!ownerRefused && (
        <form method="post" onSubmit={onSubmit} aria-busy={isPending} noValidate className="space-y-6">
          <div>
            <label htmlFor="lesson-golfer" className={LABEL}>{FORM_COPY.golferLabel}</label>
            <p id="lesson-golfer-hint" className="text-xs text-gray-400 mb-2">{FORM_COPY.golferHint}</p>
            <select
              id="lesson-golfer"
              ref={golferRef}
              value={golfer}
              onChange={(e) => { if (!locked) { setGolfer(e.target.value); edited("golfer"); } }}
              disabled={!hydrated}
              aria-readonly={locked || undefined}
              aria-invalid={errors.golfer ? true : undefined}
              aria-describedby={describe("lesson-golfer", "lesson-golfer-hint", errors.golfer, golferNoteId ?? null)}
              className={`${FIELD} ${errors.golfer ? "border-amber-300" : "border-gray-500"} ${locked ? "opacity-70" : ""}`}
            >
              <option value="">{FORM_COPY.golferPlaceholder}</option>
              {recipients.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            {errors.golfer && <p id="lesson-golfer-error" className="text-sm text-amber-200 mt-2">{errors.golfer}</p>}
          </div>

          <div>
            <label htmlFor="lesson-title" className={LABEL}>{FORM_COPY.titleLabel}</label>
            <p id="lesson-title-hint" className="text-xs text-gray-400 mb-2">{FORM_COPY.titleHint}</p>
            <input
              id="lesson-title"
              ref={titleRef}
              type="text"
              value={title}
              onChange={(e) => { setTitle(e.target.value); edited("title"); }}
              autoComplete="off"
              disabled={!hydrated}
              readOnly={locked}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={describe("lesson-title", "lesson-title-hint", errors.title)}
              className={`${FIELD} ${errors.title ? "border-amber-300" : "border-gray-500"}`}
            />
            {errors.title && <p id="lesson-title-error" className="text-sm text-amber-200 mt-2">{errors.title}</p>}
          </div>

          <div>
            <label htmlFor="lesson-instructions" className={LABEL}>{FORM_COPY.instructionsLabel}</label>
            <p id="lesson-instructions-hint" className="text-xs text-gray-400 mb-2">{FORM_COPY.instructionsHint}</p>
            <textarea
              id="lesson-instructions"
              ref={instructionsRef}
              value={instructions}
              onChange={(e) => { setInstructions(e.target.value); edited("instructions"); }}
              rows={8}
              disabled={!hydrated}
              readOnly={locked}
              aria-invalid={errors.instructions ? true : undefined}
              aria-describedby={describe("lesson-instructions", "lesson-instructions-hint", errors.instructions)}
              className={`${FIELD} ${errors.instructions ? "border-amber-300" : "border-gray-500"} whitespace-pre-wrap`}
            />
            {errors.instructions && <p id="lesson-instructions-error" className="text-sm text-amber-200 mt-2">{errors.instructions}</p>}
          </div>

          {deliveryUnknown && !isPending && <p id="lesson-locked-note" className="text-xs text-gray-300">{FORM_COPY.lockedDraft}</p>}
          <button type="submit" disabled={!hydrated} aria-disabled={isPending || !hydrated} aria-describedby={lockNote ?? undefined} className={PRIMARY}>
            {isPending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            {isPending ? FORM_COPY.saving : FORM_COPY.save}
          </button>
        </form>
      )}

      <p
        id="lesson-save-status"
        role="status"
        aria-live="polite"
        className={statusText ? `mt-4 text-sm ${result && !isPending ? "text-amber-200" : "text-gray-300"}` : "sr-only"}
      >
        {statusText}
      </p>
      {ownerRefused && (
        // guidance: a full-page-load link only, so the server renders the page for the account signed in now. P13-A1: while an
        // earlier save is unknown the one action is to check Lesson Plans — a reopened New Plan would start a new draft (a new
        // id), so a resend from it could not be recognised as the same lesson
        <div data-rendered-session-guidance="lesson-plan" className="mt-3">
          {deliveryUnknown ? (
            <a ref={reopenRef} href="/coach/lesson-plans" aria-describedby="lesson-save-status" className={PRIMARY}>{FORM_COPY.viewPlans}</a>
          ) : (
            <a ref={reopenRef} href="/coach/lesson-plans/new" aria-describedby="lesson-save-status" className={PRIMARY}>{FORM_COPY.reopen}</a>
          )}
        </div>
      )}
      {result?.outcome === "session_ended" && !deliveryUnknown && (
        <Link href="/login" className={`${SECONDARY} mt-3`}>{FORM_COPY.signIn}</Link>
      )}
      {result?.outcome === "session_ended" && deliveryUnknown && (
        // a new tab, so this page keeps the locked draft and its id: after signing in, Save lesson here cannot send a second copy
        <a href="/login" target="_blank" rel="noopener noreferrer" className={`${SECONDARY} mt-3`}>{FORM_COPY.signInNewTab}</a>
      )}
      {result?.outcome === "conflict" && (
        // an earlier version may have reached the golfer: check before sending again (never a silent second copy)
        <Link href="/coach/lesson-plans" className={`${SECONDARY} mt-3`}>{FORM_COPY.viewPlans}</Link>
      )}
    </section>
  );
}
