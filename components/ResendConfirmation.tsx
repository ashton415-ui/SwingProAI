"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { resendConfirmationAction } from "@/app/(auth)/signup/resend-action";
import { RESEND_COOLDOWN_MS, RESEND_COPY, isFrameworkSignal, shownOutcome, startsCooldown, type ResendOutcome } from "@/lib/signup-resend";

// AG-WEB-READY-10-P16: the one form for requesting a new signup confirmation email, shared by the signup completion screen
// (app/(auth)/signup/page.tsx) and the landing page's unusable-link notice (components/AuthLinkNotice.tsx). See lib/signup-resend.ts.
// Nothing is sent when the form appears: only the golfer's own press (or Enter in the field) sends the one request. While it is
// in flight a further press sends nothing (the guard below until React's form status has rendered, then the disabled button), and
// after an answer that followed a request to Auth (requested or throttled) the button stays disabled for a minute. P16-A1: every
// answer that could depend on the account is "requested", so its copy, announcement, styling and wait are the same for all of them.

// the signup form's own field and label styles
const FIELD =
  "w-full px-4 py-3.5 bg-black/40 border border-gray-500 rounded-2xl text-white text-base placeholder:text-gray-400 focus:outline-none focus:border-golf-green focus:ring-2 focus:ring-golf-green transition-all";
const LABEL = "block text-xs font-black uppercase tracking-widest text-gray-300 mb-2";

export default function ResendConfirmation() {
  const [outcome, setOutcome] = useState<ResendOutcome | null>(null);
  const [loading, setLoading] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);
  // React's form status disables the button once it has rendered; a second submission before then is ignored here, and so is one
  // during the wait after an answer. Client-side only: other tabs and scripted clients meet Auth's own limits.
  const inFlight = useRef(false);
  const cooling = useRef(false);

  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setTimeout(() => {
      cooling.current = false;
      setCoolingDown(false);
    }, RESEND_COOLDOWN_MS);
    return () => window.clearTimeout(timer);
  }, [coolingDown]);

  async function handleSubmit(formData: FormData) {
    if (inFlight.current || cooling.current) return;
    inFlight.current = true;
    setLoading(true);
    setOutcome(null);
    let result: unknown;
    try {
      result = await resendConfirmationAction(formData);
    } catch (error) {
      if (isFrameworkSignal(error)) throw error;
      result = undefined; // the browser did not reach the app or did not get its answer: nothing is known
    }
    const next = shownOutcome(result);
    if (startsCooldown(next)) {
      cooling.current = true;
      setCoolingDown(true);
    }
    setOutcome(next);
    setLoading(false);
    inFlight.current = false;
  }

  // A group, not a second landmark: it sits inside the screen's own named section.
  return (
    <div role="group" aria-labelledby="resend-heading" className="mt-6 pt-6 border-t border-white/10 text-left">
      <h3 id="resend-heading" className="text-base font-black tracking-tight text-white">
        {RESEND_COPY.heading}
      </h3>
      <p id="resend-intro" className="mt-2 text-sm text-gray-300">
        {RESEND_COPY.intro}
      </p>
      <form action={handleSubmit} className="mt-4 space-y-4">
        <div>
          <label htmlFor="resend-email" className={LABEL}>
            {RESEND_COPY.label}
          </label>
          <input
            id="resend-email"
            type="email"
            name="email"
            required
            autoComplete="email"
            aria-describedby="resend-intro"
            className={FIELD}
          />
        </div>
        <ResendSubmit outcome={outcome} loading={loading} coolingDown={coolingDown} />
      </form>
    </div>
  );
}

// As on the signup form: what the golfer sees and hears while the request is in flight comes from React's form status, the
// button is disabled while it is pending (and during the wait), and an earlier answer is hidden while a new one is pending, so
// each answer is announced again. Both labels occupy the button at once (only one visible), so it keeps one height when it
// changes and when its label wraps on a narrow phone.
function ResendSubmit({ outcome, loading, coolingDown }: { outcome: ResendOutcome | null; loading: boolean; coolingDown: boolean }) {
  const { pending } = useFormStatus();
  const busy = loading || pending;
  const waitShown = coolingDown && outcome === "requested" && !busy;
  return (
    <>
      {outcome && !busy && <ResendResult outcome={outcome} />}

      <p role="status" className="sr-only">
        {busy ? RESEND_COPY.pending : ""}
      </p>

      <button
        type="submit"
        disabled={busy || coolingDown}
        aria-busy={busy}
        aria-describedby={waitShown ? "resend-wait" : undefined}
        className="w-full min-h-11 py-3.5 px-4 bg-transparent border border-golf-green/60 text-golf-green font-black uppercase tracking-wide rounded-2xl hover:bg-golf-green/10 disabled:opacity-60 transition-all text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <span className="grid place-items-center text-center leading-tight">
          <span className={`col-start-1 row-start-1 ${busy ? "invisible" : ""}`}>{RESEND_COPY.button}</span>
          <span className={`col-start-1 row-start-1 ${busy ? "" : "invisible"}`}>{RESEND_COPY.pending}</span>
        </span>
      </button>
      {waitShown && (
        <p id="resend-wait" className="text-xs text-gray-400">
          {RESEND_COPY.wait}
        </p>
      )}
    </>
  );
}

const RESULT_STYLE: Record<ResendOutcome, string> = {
  // neutral, ring included: no success colour, since the same answer follows a failed send (review: UX SHOULD-FIX 1)
  requested: "text-gray-200 bg-white/5 border-white/10 focus:outline-gray-300",
  throttled: "text-amber-200 bg-amber-400/10 border-amber-400/30 focus:outline-amber-300",
  invalid: "text-red-300 bg-red-500/10 border-red-500/30 focus:outline-red-300",
  unavailable: "text-red-300 bg-red-500/10 border-red-500/30 focus:outline-red-300",
};

// Every answer is an alert, as on the signup form (review round 2, UX B1): it is inserted with its text, which screen readers
// announce reliably for an alert even when focus stays in the field (Enter or the keyboard's Go key).
function ResendResult({ outcome }: { outcome: ResendOutcome }) {
  const ref = useRef<HTMLDivElement>(null);
  // The pressed button is disabled while the request is in flight, so focus usually falls to the page; it then moves to the
  // answer so it is read out. Focus anywhere else is left where it is.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus();
  }, []);
  return (
    <div
      ref={ref}
      id="resend-result"
      role="alert"
      tabIndex={-1}
      className={`text-sm font-bold border rounded-xl px-4 py-3 focus:outline focus:outline-2 focus:outline-offset-2 ${RESULT_STYLE[outcome]}`}
    >
      {RESEND_COPY[outcome]}
    </div>
  );
}
