"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Link2, Loader2 } from "lucide-react";
import { connectCoach } from "./actions";
import { useRenderedSession } from "@/components/navigation/SessionKeeper";
import {
  CONNECT_COPY,
  INVITE_CODE_FIELD,
  OWNER_REFUSALS,
  STATUS_COPY,
  asConnectResult,
  buildConnectPayload,
  type CoachConnections,
  type ConnectResult,
} from "@/lib/coach-connect-copy";

// AG-WEB-READY-10-P11 — "Connect with your coach". The saved connections shown here always come from the server's read of
// coach_student_relationships (the `connections` prop, re-read on every refresh); a result message is only feedback about
// the last attempt. Submitting is the golfer's deliberate action: Enter or the Connect button, never on load or refresh.
// Buttons that cannot act right now are aria-disabled (not disabled) so keyboard focus is never dropped; their handlers refuse.

const LABEL = "block text-xs font-black uppercase tracking-widest text-gray-300 mb-2";
const FIELD =
  "w-full min-h-11 px-2 min-[220px]:px-4 py-3 bg-black/40 border border-gray-500 rounded-2xl text-white text-base font-mono uppercase tracking-[0.05em] min-[220px]:tracking-[0.25em] focus:outline-none focus:border-golf-green focus:ring-2 focus:ring-golf-green read-only:opacity-70";
// P21: below 256px (200% zoom on phones) a button's side padding and letter-spacing narrow so its label fits the card; a label
// longer than the line wraps inside the button (its spinner above it), and only a single word wider than the whole line breaks.
// The 14px type and the 44px minimum target are unchanged.
const PRIMARY =
  "inline-flex flex-wrap items-center justify-center gap-2 max-w-full min-h-11 min-w-11 px-1 min-[256px]:px-5 rounded-xl bg-golf-green hover:bg-golf-green/90 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed text-sm font-black uppercase tracking-normal min-[256px]:tracking-widest text-center [overflow-wrap:anywhere] text-golf-dark transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const SECONDARY =
  "inline-flex flex-wrap items-center justify-center max-w-full min-h-11 min-w-11 px-1 min-[256px]:px-4 rounded-xl border border-white/15 text-sm font-semibold text-center [overflow-wrap:anywhere] text-gray-200 hover:bg-white/5 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const CONFIRMED = new Set<ConnectResult["outcome"]>(["linked", "already_connected"]);

/**
 * The "Lesson plans" section. It stays mounted across a refresh, so a retry of a failed lesson read can report its result:
 * when the read recovers, focus moves to the section heading (the retry button has gone); when it fails again, that is
 * announced and the button keeps focus. `children` is the server-rendered list or empty state, shown only when `readable`.
 */
export function LessonPlansArea({ readable, children }: { readable: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [stillFailing, setStillFailing] = useState(false);
  const requested = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (isPending || !requested.current) return;
    requested.current = false;
    if (readable) {
      setStillFailing(false);
      headingRef.current?.focus();
    } else {
      setStillFailing(true);
    }
  }, [isPending, readable]);

  function retry() {
    if (isPending) return;
    requested.current = true;
    setStillFailing(false);
    startTransition(() => router.refresh());
  }

  const status = isPending ? STATUS_COPY.lessonsChecking : stillFailing ? STATUS_COPY.lessonsStillUnreadable : "";
  return (
    <section aria-labelledby="lesson-plans-heading">
      <h2
        id="lesson-plans-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400 mb-3 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        Lesson plans
      </h2>
      {readable ? (
        children
      ) : (
        <div className="bg-golf-surface border border-white/5 rounded-5xl py-16 px-3 min-[256px]:px-6 text-center">
          <BookOpen size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
          <p className="text-sm text-amber-200">{STATUS_COPY.lessonsUnreadable}</p>
          <p id="lesson-plans-status" role="status" aria-live="polite" className={status ? "mt-2 text-xs text-gray-300" : "sr-only"}>
            {status}
          </p>
          <button type="button" aria-disabled={isPending} onClick={retry} className={`${SECONDARY} mt-4`}>
            {STATUS_COPY.tryAgain}
          </button>
        </div>
      )}
    </section>
  );
}

export default function CoachConnect({ connections }: { connections: CoachConnections }) {
  const router = useRouter();
  // A1: the account the dashboard layout was rendered for (server-verified). The code is sent only for that account; the
  // server compares it with the caller it verifies and refuses before the invite RPC when they differ.
  const rendered = useRenderedSession();
  const [isPending, startSubmit] = useTransition();
  const [isChecking, startCheck] = useTransition();
  const [result, setResult] = useState<ConnectResult | null>(null);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [checked, setChecked] = useState<"ok" | "unreadable" | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const inFlight = useRef(false);
  const checkRequested = useRef(false);
  const savedRef = useRef<HTMLDivElement>(null);
  const reopenRef = useRef<HTMLAnchorElement>(null);
  // A1: the server (or, with no rendered account, this form) refused because the page no longer matches the signed-in
  // account: nothing was sent to the invite RPC, and the only way on is a fresh My Lessons for the account signed in now.
  const ownerRefused = result !== null && OWNER_REFUSALS.has(result.outcome);

  // the Connect button that had focus is removed with the form: focus moves to the one control that can act
  useEffect(() => {
    if (ownerRefused) reopenRef.current?.focus();
  }, [ownerRefused]);

  // Until this component has hydrated, the field and button are disabled: a submit before then would be the browser's own
  // form submission, and the code must never travel outside the Server Action (the form is also method="post", so it could
  // never appear in a URL).
  useEffect(() => setHydrated(true), []);

  // A requested status check is complete when its refresh has rendered. Only a status that was actually read supersedes an
  // uncertain attempt (and allows submitting again); a read that still failed says so and keeps submitting blocked. Focus moves
  // to the saved status, because the button that was pressed may no longer exist.
  useEffect(() => {
    if (isChecking || !checkRequested.current) return;
    checkRequested.current = false;
    if (connections.state === "unreadable") {
      setChecked("unreadable");
    } else {
      setNeedsCheck(false);
      setResult(null);
      setChecked("ok");
    }
    savedRef.current?.focus();
  }, [isChecking, connections]);

  function check() {
    if (isChecking || isPending) return;
    checkRequested.current = true;
    setChecked(null);
    startCheck(() => router.refresh());
  }

  const blocked = isPending || isChecking || needsCheck;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || blocked || ownerRefused) return;
    const form = event.currentTarget;
    // A1: the entered code and the rendered account only; with no rendered account nothing is sent at all
    const payload = buildConnectPayload(new FormData(form).get(INVITE_CODE_FIELD), rendered?.ownerId);
    if (payload === null) {
      setChecked(null);
      setResult({ outcome: "page_out_of_date", message: CONNECT_COPY.page_out_of_date });
      return;
    }
    inFlight.current = true;
    setResult(null);
    setChecked(null);
    startSubmit(async () => {
      let answer: ConnectResult | null = null;
      try {
        answer = asConnectResult(await connectCoach(payload));
      } catch {
        answer = null;
      }
      const shown: ConnectResult = answer ?? { outcome: "uncertain", message: CONNECT_COPY.uncertain };
      inFlight.current = false;
      setResult(shown);
      if (shown.outcome === "uncertain") setNeedsCheck(true);
      if (CONFIRMED.has(shown.outcome)) {
        form.reset();
        router.refresh();
      }
    });
  }

  const statusText = isPending
    ? STATUS_COPY.pending
    : isChecking
      ? STATUS_COPY.checking
      : checked === "unreadable"
      ? STATUS_COPY.stillUnreadable
      : result
        ? result.message
        : checked === "ok"
          ? STATUS_COPY.checked
          : "";
  const tone =
    result && CONFIRMED.has(result.outcome) && checked !== "unreadable" ? "text-golf-green" : result || checked === "unreadable" ? "text-amber-200" : "text-gray-300";

  return (
    // P21 (presentation only): on the narrowest (zoomed) screens the card's padding narrows, the heading moves below its icon only
    // when there is less than 8rem beside it (on ordinary phones it stays beside the icon and wraps there), the saved-connections box gives up its own inset below 220px and the code field's
    // letter-spacing narrows, so every word and the whole six-character code fit inside the card; a coach's name wider than the
    // whole line wraps inside it. Type sizes are unchanged.
    <section aria-labelledby="coach-connect-heading" className="bg-golf-surface border border-white/5 rounded-4xl p-3 min-[256px]:p-6 mb-8">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="w-10 h-10 bg-golf-green/10 rounded-2xl flex items-center justify-center shrink-0">
          <Link2 size={16} className="text-golf-green" aria-hidden="true" />
        </div>
        <h2 id="coach-connect-heading" className="min-w-0 flex-1 basis-32 text-lg font-black text-white">Connect with your coach</h2>
      </div>

      {/* A1: once the page is refused for another (or no) account, neither the saved status nor the form stays usable */}
      {!ownerRefused && (
      <>
      <div
        id="coach-connections"
        ref={savedRef}
        tabIndex={-1}
        role="group"
        aria-labelledby="coach-connections-heading"
        className="mb-6 rounded-2xl border border-white/5 bg-black/20 px-3 min-[256px]:px-4 py-3 max-[219.98px]:border-0 max-[219.98px]:bg-transparent max-[219.98px]:px-0 max-[219.98px]:py-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <h3 id="coach-connections-heading" className="text-[10px] font-bold uppercase tracking-wide min-[256px]:tracking-[0.2em] text-gray-400 mb-1">
          {STATUS_COPY.heading}
        </h3>
        {connections.state === "unreadable" ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-amber-200">{STATUS_COPY.unreadable}</p>
            {!needsCheck && (
              <button type="button" onClick={check} aria-disabled={isChecking || isPending} className={SECONDARY}>
                {STATUS_COPY.checkAgain}
              </button>
            )}
          </div>
        ) : connections.state === "none" ? (
          <p className="text-sm text-gray-300">{STATUS_COPY.none}</p>
        ) : connections.names ? (
          <div>
            <p className="text-sm text-gray-300">{STATUS_COPY.connectedTo}</p>
            <ul className="mt-1 space-y-1">
              {connections.names.map((name, i) => (
                <li key={i} className="text-sm font-semibold text-white break-words">{name}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-gray-300">{STATUS_COPY.count(connections.count)}</p>
        )}
      </div>

      <form method="post" onSubmit={onSubmit} aria-busy={isPending} noValidate>
        <label htmlFor="coach-invite-code" className={LABEL}>Coach invite code</label>
        <p id="coach-invite-code-hint" className="text-xs text-gray-400 mb-2">
          Enter the six-character code your coach gave you.
        </p>
        {/* P24 (layout only): side by side from sm, the field takes the remaining width and the button keeps its label's
            width, so "Connect" and "Connecting" stay on one line at every row width; stacked below sm, unchanged. */}
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            id="coach-invite-code"
            name={INVITE_CODE_FIELD}
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            disabled={!hydrated}
            readOnly={isPending}
            aria-describedby="coach-invite-code-hint coach-connect-status"
            className={`${FIELD} sm:min-w-0 sm:flex-1`}
          />
          <button type="submit" disabled={!hydrated} aria-disabled={blocked || !hydrated} className={`${PRIMARY} sm:shrink-0 disabled:opacity-50`}>
            {isPending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {isPending ? "Connecting" : "Connect"}
          </button>
        </div>
        <noscript>
          <p className="text-xs text-gray-400 mt-2">{STATUS_COPY.noScript}</p>
        </noscript>
      </form>
      </>
      )}

      <p id="coach-connect-status" role="status" aria-live="polite" className={statusText ? `mt-4 text-sm ${tone}` : "sr-only"}>
        {statusText}
      </p>
      {ownerRefused && (
        // guidance: the rendered-session boundary lets its own controls act, so this area holds ONLY this full-page-load GET
        // link (never a form, button or client navigation): the server renders My Lessons for the account signed in now and
        // nothing is resubmitted. Focus moves here, so the link also carries the reason (the status text) as its description.
        <div data-rendered-session-guidance="lessons" className="mt-3">
          <a ref={reopenRef} href="/lessons" aria-describedby="coach-connect-status" className={PRIMARY}>{STATUS_COPY.reopen}</a>
        </div>
      )}
      {result?.outcome === "session_ended" && (
        <Link href="/login" className={`${SECONDARY} mt-3`}>Sign in</Link>
      )}
      {needsCheck && (
        <button type="button" onClick={check} aria-disabled={isChecking} className={`${SECONDARY} mt-3`}>
          {STATUS_COPY.checkConnections}
        </button>
      )}
    </section>
  );
}
