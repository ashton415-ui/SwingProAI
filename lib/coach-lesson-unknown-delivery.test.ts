import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CREATE_COPY,
  CREATE_OUTCOMES,
  DEFINITE_OUTCOMES,
  FORM_COPY,
  UNKNOWN_DELIVERY_COPY,
  nextDeliveryUnknown,
  resultMessage,
  type CreateOutcome,
} from "@/lib/coach-lesson-copy";

// AG-WEB-READY-10-P13-A1 — the New Plan form keeps what is known about the draft apart from the latest attempt. After a lost
// reply (uncertain: the lesson may already be saved), a later attempt that the server refuses before the database (sign-in
// unavailable, session ended, another account, an out-of-date page, no coach role) must not say the lesson "wasn't sent": it
// says nothing MORE was sent and the earlier save is still unknown, and when to check Lesson Plans. A first attempt keeps its
// plain message. Layer: unit (pure functions from lib/coach-lesson-copy.ts, and the form's source for the wiring).

const msg = (outcome: CreateOutcome, unknown: boolean) => resultMessage({ outcome, message: CREATE_COPY[outcome] }, unknown);
const PRE_DATABASE: CreateOutcome[] = ["auth_unavailable", "session_ended", "account_changed", "page_out_of_date", "not_coach"];

describe("P13-A1 delivery knowledge across attempts", () => {
  it("an uncertain answer makes the draft's delivery unknown; a definite answer makes it known; other answers keep it", () => {
    expect(nextDeliveryUnknown(false, "uncertain")).toBe(true);
    for (const o of Array.from(DEFINITE_OUTCOMES)) expect([o, nextDeliveryUnknown(true, o)]).toEqual([o, false]);
    for (const o of PRE_DATABASE) {
      expect([o, nextDeliveryUnknown(true, o)]).toEqual([o, true]);
      expect([o, nextDeliveryUnknown(false, o)]).toEqual([o, false]);
    }
    expect(CREATE_OUTCOMES.filter((o) => o !== "uncertain" && !DEFINITE_OUTCOMES.has(o) && !PRE_DATABASE.includes(o))).toEqual([]);
  });
  it("after a lost reply, a pre-database refusal never says the lesson wasn't sent, and says the earlier save is still unknown", () => {
    for (const o of PRE_DATABASE) {
      const m = msg(o, true);
      expect(m, o).not.toMatch(/the lesson wasn't sent|nothing was sent|nothing more/i);
      // one pattern: the latest try, then what is still unknown about the earlier save
      expect(m, o).toMatch(/, so this try didn't send anything, and we still can't tell whether (your|the) earlier save went through\./);
      expect(m, o).toBe(UNKNOWN_DELIVERY_COPY[o]);
    }
  });
  it("it says when to check Lesson Plans, or how to retry the same draft safely", () => {
    expect(msg("session_ended", true)).toMatch(/Sign in again in a new tab, then come back to this tab and select Save lesson: it won't send a second copy\. Or check Lesson Plans/);
    expect(msg("auth_unavailable", true)).toMatch(/Select Save lesson again in a moment: it won't send a second copy/);
    expect(msg("account_changed", true)).toMatch(/Sign in as the coach who wrote it and check Lesson Plans before sending it again/);
    expect(msg("page_out_of_date", true)).toMatch(/Check Lesson Plans before sending it again/);
    expect(msg("not_coach", true)).toMatch(/Check Lesson Plans before sending it again/);
  });
  it("a first attempt keeps its plain message (nothing was saved yet), including the ordinary signed-out message", () => {
    for (const o of PRE_DATABASE) expect(msg(o, false)).toBe(CREATE_COPY[o]);
    expect(msg("session_ended", false)).toBe("Your session has ended, so the lesson wasn't sent. Copy anything you want to keep, then sign in again.");
  });
  it("definite answers and repeated uncertainty keep their own message", () => {
    for (const o of [...Array.from(DEFINITE_OUTCOMES), "uncertain" as const]) expect(msg(o, true)).toBe(CREATE_COPY[o]);
    expect(CREATE_COPY.already_saved).toMatch(/still just one copy/);
  });
  it("the lock note after a lost reply already says to check Lesson Plans if the page is left or the account switched", () => {
    expect(FORM_COPY.lockedDraft).toMatch(/If you leave this page or switch accounts, check Lesson Plans before writing this lesson again\./);
    expect(FORM_COPY.signInNewTab).toBe("Open sign-in in a new tab");
  });
});

describe("P13-A1 the form's wiring (source)", () => {
  const src = readFileSync(path.join(process.cwd(), "app", "(dashboard)", "coach", "lesson-plans", "new", "LessonPlanForm.tsx"), "utf8");
  it("derives the message from what is known about the draft, after the answer", () => {
    expect(src).toContain("const unknownNow = nextDeliveryUnknown(deliveryUnknown, answered.outcome);");
    expect(src).toContain("const shown: CreateResult = { ...answered, message: resultMessage(answered, unknownNow) };");
    expect(src).toContain("const locked = isPending || deliveryUnknown;");
  });
  it("keeps the draft id across those answers (a new id only after a saved lesson, via Write another lesson)", () => {
    expect(src.match(/setDraftId\(/g)).toHaveLength(2);
    expect(src).toMatch(/function writeAnother\(\) \{\n {4}setDraftId\(newDraftId\(\)\);/);
  });
  it("on another account's answer, removes the former account's draft from the page state", () => {
    expect(src).toMatch(/if \(shown\.outcome === "account_changed"\) \{[\s\S]{0,200}setGolfer\(""\);\s*setTitle\(""\);\s*setInstructions\(""\);/);
  });
  it("while the earlier save is unknown, the refused state's one action is Lesson Plans (never a reopened form with a new draft id)", () => {
    expect(src).toMatch(/\{deliveryUnknown \? \(\s*<a ref=\{reopenRef\} href="\/coach\/lesson-plans" aria-describedby="lesson-save-status" className=\{PRIMARY\}>\{FORM_COPY\.viewPlans\}<\/a>\s*\) : \(\s*<a ref=\{reopenRef\} href="\/coach\/lesson-plans\/new"/);
  });
  it("the lock note is part of each field's and the Save button's description while the earlier save is unknown", () => {
    expect(src).toContain('const lockNote = deliveryUnknown && !isPending ? "lesson-locked-note" : null;');
    expect(src).toContain("[error ? `${id}-error` : null, hint, extra, lockNote].filter(Boolean).join(\" \")");
    expect(src).toContain("aria-describedby={lockNote ?? undefined}");
  });
  it("a refusal made in the page itself (no rendered account or draft id) also keeps the earlier save unknown", () => {
    expect(src).toContain("setResult({ ...refused, message: resultMessage(refused, deliveryUnknown) });");
  });
  it("after an ended session with an unknown delivery, Sign in opens a new tab so this draft can be saved again here", () => {
    expect(src).toContain('{result?.outcome === "session_ended" && deliveryUnknown && (');
    expect(src).toContain('<a href="/login" target="_blank" rel="noopener noreferrer" className={`${SECONDARY} mt-3`}>{FORM_COPY.signInNewTab}</a>');
    expect(src).toContain('{result?.outcome === "session_ended" && !deliveryUnknown && (');
  });
});
