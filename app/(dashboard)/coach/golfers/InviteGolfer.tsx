"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Check, Copy, Loader2, UserPlus } from "lucide-react";
import { revealInviteCode } from "./actions";
import { useRenderedSession } from "@/components/navigation/SessionKeeper";
import { readStoredSession } from "@/utils/supabase/session-storage";
import { jwtClaims } from "@/utils/supabase/session-cookie-layout";
import {
  INVITE_COPY,
  INVITE_OWNER_REFUSALS,
  INVITE_RETRYABLE,
  INVITE_UI,
  asInviteResult,
  buildInvitePayload,
  type InviteResult,
} from "@/lib/coach-invite-copy";

// AG-WEB-READY-10-P14 — "Invite Golfer" on My Golfers. Pressing it opens a panel and asks the server, once, for the signed-in
// coach's own existing invite code (lib/coach-invite.ts): the page never carries the code on load, in a URL or in a log. With the
// code, the panel tells the golfer where to enter it (My Lessons -> Connect with your coach).
//
// Copying: "Copied" is shown only after the browser's clipboard confirms the write. Without a clipboard (or when the write is
// refused), the code stays on screen as selectable text, the panel selects it where the browser allows, and says to copy it by hand.
//
// Account changes: the request carries the account the dashboard was rendered for, and the server refuses another one. The
// dashboard's session boundary removes this whole page (and with it this panel's state) once it confirms the sign-in ended or
// changed. This panel does not wait for that confirmation: while a code is shown, it reads the browser's stored session locally
// (as the boundary's own press guard does; no request) whenever the page regains focus or visibility, is restored, Copy is
// pressed or any copy starts, and before it shows an answer. If that session no longer names the rendered account, the code is
// cleared at once and any copy in progress is cancelled. Closing the panel also clears the code; opening it again asks again.

const PRIMARY =
  "inline-flex items-center justify-center gap-2 min-h-11 min-w-11 px-4 rounded-xl bg-golf-green text-golf-dark text-xs font-black uppercase tracking-widest hover:bg-[#22C55E] aria-disabled:opacity-50 aria-disabled:cursor-not-allowed disabled:opacity-50 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const SECONDARY =
  "inline-flex items-center justify-center gap-2 min-h-11 min-w-11 px-4 rounded-xl border border-white/15 text-sm font-semibold text-gray-200 hover:bg-white/5 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

type CopyState = "idle" | "copied" | "manual" | "failed";

/** Whose session the browser now stores (a local read; no request): an account, none at all, or a state that cannot be read
 *  (an ambiguous or unusable stored session, or a failed read), which is never mistaken for a sign-out. */
type Holder = { readonly kind: "account"; readonly id: string } | { readonly kind: "none" } | { readonly kind: "unknown" };
function storedHolder(): Holder {
  try {
    const stored = readStoredSession();
    if (stored.kind === "absent") return { kind: "none" };
    if (stored.kind !== "present") return { kind: "unknown" };
    const sub = jwtClaims(stored.envelope.accessToken).sub;
    return typeof sub === "string" && sub.length > 0 ? { kind: "account", id: sub } : { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}

export default function InviteGolfer() {
  // the account the dashboard layout was rendered for (server-verified): the only account this panel asks for
  const rendered = useRenderedSession();
  const ownerId = rendered?.ownerId ?? null;
  const [open, setOpen] = useState(false);
  const [isPending, startRequest] = useTransition();
  const [result, setResult] = useState<InviteResult | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [copy, setCopy] = useState<CopyState>("idle");
  const [hydrated, setHydrated] = useState(false);
  const inFlight = useRef(false);
  const generation = useRef(0); // an answer for an earlier opening (closed or superseded since) changes nothing
  const openerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const codeRef = useRef<HTMLParagraphElement>(null);
  const reopenRef = useRef<HTMLAnchorElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const signInRef = useRef<HTMLAnchorElement>(null);
  const focusOnOpen = useRef(false);
  const refocusAfterRetry = useRef(false);
  const refocusAfterDrop = useRef(false);
  const ownerRefused = result !== null && INVITE_OWNER_REFUSALS.has(result.outcome);

  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false;
      headingRef.current?.focus();
    }
  }, [open]);
  /** Whether keyboard focus belongs to this control (in the panel, on its opener, or lost with a removed control): only then is
   *  it moved, so a change noticed while the coach is elsewhere on the page never pulls focus into the panel. */
  function focusIsOurs(): boolean {
    if (typeof document === "undefined") return false;
    const a = document.activeElement;
    return !a || a === document.body || a === openerRef.current || !!panelRef.current?.contains(a);
  }
  // the controls that had focus are removed with the code: focus moves to the one control that can act (after the current event,
  // so a press that started on a removed control cannot take focus back to nothing)
  useEffect(() => {
    if (!ownerRefused) return;
    const t = setTimeout(() => {
      if (focusIsOurs()) reopenRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [ownerRefused]);
  // a retry pressed with the keyboard keeps a place to be: the Copy button once the code arrives, otherwise Try again (if it is
  // still offered) or the panel heading
  useEffect(() => {
    if (isPending || !refocusAfterRetry.current || result === null) return;
    refocusAfterRetry.current = false;
    if (ownerRefused) return;
    (copyRef.current ?? retryRef.current ?? headingRef.current)?.focus();
  }, [isPending, result, ownerRefused]);
  // a code dropped because the sign-in ended: focus goes to Sign in (or the heading), never lost with the removed Copy button
  useEffect(() => {
    if (!refocusAfterDrop.current || result === null) return;
    refocusAfterDrop.current = false;
    if (ownerRefused) return;
    const t = setTimeout(() => {
      if (focusIsOurs()) (signInRef.current ?? retryRef.current ?? headingRef.current)?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [result, ownerRefused]);

  function clearCode() {
    setCode(null);
    setCopy("idle");
  }

  /** Whether the browser still holds the rendered account's sign-in; when it does not, the code is dropped and the reason shown. */
  function holderStillRendered(): boolean {
    const holder = storedHolder();
    if (holder.kind === "account" && ownerId !== null && holder.id === ownerId) return true;
    generation.current += 1;
    inFlight.current = false;
    clearCode();
    // no stored sign-in: it ended; another account: it changed; a stored session that cannot be read: it is not confirmed (the
    // code is hidden all the same, and Try again asks the server, which verifies the sign-in itself)
    const outcome = holder.kind === "none" ? "session_ended" : holder.kind === "unknown" ? "sign_in_unconfirmed" : "account_changed";
    refocusAfterDrop.current = true;
    setResult({ outcome, message: INVITE_COPY[outcome] });
    return false;
  }

  // while a code is on screen: drop it as soon as the stored sign-in is no longer the rendered account's (local reads only)
  useEffect(() => {
    if (code === null) return;
    const recheck = () => {
      holderStillRendered();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") recheck();
    };
    const onCopyEvent = (event: ClipboardEvent) => {
      const holder = storedHolder();
      if (holder.kind === "account" && ownerId !== null && holder.id === ownerId) return;
      event.preventDefault(); // nothing is placed on the clipboard from a view whose sign-in has gone
      recheck();
    };
    // (no pointer or key listener: dropping the code in the middle of a press would remove the pressed control; the boundary's
    // press guard and copyCode cover presses, and the copy event covers keyboard and menu copies)
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", recheck);
    window.addEventListener("focus", recheck);
    document.addEventListener("copy", onCopyEvent, true);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", recheck);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("copy", onCopyEvent, true);
    };
    // holderStillRendered only reads refs, the owner and stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, ownerId]);

  function request() {
    if (inFlight.current) return;
    clearCode();
    const payload = buildInvitePayload(ownerId);
    if (payload === null) {
      setResult({ outcome: "page_out_of_date", message: INVITE_COPY.page_out_of_date });
      return;
    }
    inFlight.current = true;
    // the earlier answer (and its Try again button, which may hold focus) stays until the new one arrives
    refocusAfterRetry.current = typeof document !== "undefined" && document.activeElement !== null && document.activeElement === retryRef.current;
    const mine = ++generation.current;
    startRequest(async () => {
      let answer: InviteResult | null = null;
      try {
        answer = asInviteResult(await revealInviteCode(payload));
      } catch {
        answer = null;
      }
      if (mine !== generation.current) return; // closed, reopened or dropped meanwhile: this answer is not shown
      inFlight.current = false;
      const shown: InviteResult = answer ?? { outcome: "unreadable", message: INVITE_COPY.unreadable };
      // an answer that arrives after the browser's sign-in changed is never shown
      if (shown.outcome === "revealed" && !holderStillRendered()) return;
      setCode(shown.outcome === "revealed" && shown.code ? shown.code : null);
      setResult({ outcome: shown.outcome, message: shown.message });
    });
  }

  function openPanel() {
    focusOnOpen.current = true;
    setOpen(true);
    request();
  }

  function closePanel() {
    // a request still in flight is superseded: its answer is ignored, and opening again asks again
    generation.current += 1;
    inFlight.current = false;
    clearCode();
    setResult(null);
    setOpen(false);
    openerRef.current?.focus();
  }

  function selectCode() {
    const el = codeRef.current;
    if (!el || typeof window === "undefined" || typeof window.getSelection !== "function") return;
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function copyCode() {
    if (code === null) return;
    // refuse a copy from a view whose sign-in has gone: the code is cleared, never copied (the boundary then ends the view)
    if (!holderStillRendered()) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      setCopy("manual");
      selectCode();
      return;
    }
    const value = code;
    const mine = generation.current;
    setCopy("idle");
    clipboard.writeText(value).then(
      () => {
        if (mine === generation.current) setCopy("copied");
      },
      () => {
        if (mine !== generation.current) return;
        setCopy("failed");
        selectCode();
      },
    );
  }

  function onPanelKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel();
    }
  }

  const statusText = isPending
    ? INVITE_UI.loading
    : copy === "copied"
      ? INVITE_UI.copiedStatus
      : copy === "manual"
        ? INVITE_UI.copyUnavailable
        : copy === "failed"
          ? INVITE_UI.copyFailed
          : result
            ? result.message
            : "";
  const tone = isPending
    ? "text-gray-300"
    : copy === "manual" || copy === "failed" || (result !== null && result.outcome !== "revealed")
      ? "text-amber-200"
      : "text-golf-green";

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        disabled={!hydrated}
        aria-expanded={open}
        aria-controls="invite-golfer-panel"
        onClick={() => (open ? closePanel() : openPanel())}
        className={PRIMARY}
      >
        <UserPlus size={14} aria-hidden="true" />
        {INVITE_UI.open}
      </button>
      {open && (
        <section
          ref={panelRef}
          id="invite-golfer-panel"
          aria-labelledby="invite-golfer-heading"
          aria-busy={isPending}
          onKeyDown={onPanelKeyDown}
          className="basis-full w-full bg-golf-surface border border-white/10 rounded-4xl p-6"
        >
          <h2
            id="invite-golfer-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-black text-white rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {INVITE_UI.heading}
          </h2>
          {code !== null && (
            <div role="group" aria-labelledby="invite-code-label" className="mt-4 rounded-2xl border border-white/10 bg-black/30 px-4 py-4">
              <p id="invite-code-label" className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400">{INVITE_UI.codeLabel}</p>
              <p
                id="invite-code"
                ref={codeRef}
                translate="no"
                className="mt-2 font-mono text-3xl font-black tracking-[0.3em] text-white select-all break-all"
              >
                {code}
              </p>
            </div>
          )}
          <p id="invite-golfer-status" role="status" aria-live="polite" className={statusText ? `mt-4 text-sm ${tone}` : "sr-only"}>
            {statusText}
          </p>
          {ownerRefused ? (
            // guidance: the session boundary lets its own controls act, so this area holds ONLY one full-page-load GET link: the
            // server renders My Golfers for the account signed in now. Focus moves here; the link carries the reason.
            <div data-rendered-session-guidance="coach-golfers" className="mt-3">
              <a ref={reopenRef} href="/coach/golfers" aria-describedby="invite-golfer-status" className={PRIMARY}>{INVITE_UI.reopen}</a>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-3">
              {code !== null && (
                <button ref={copyRef} type="button" onClick={copyCode} aria-describedby="invite-golfer-status" className={PRIMARY}>
                  {copy === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copy === "copied" ? INVITE_UI.copied : INVITE_UI.copy}
                </button>
              )}
              {result !== null && INVITE_RETRYABLE.has(result.outcome) && (
                <button ref={retryRef} type="button" onClick={request} aria-disabled={isPending} aria-describedby="invite-golfer-status" className={SECONDARY}>
                  {isPending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                  {INVITE_UI.tryAgain}
                </button>
              )}
              {result?.outcome === "session_ended" && (
                <a ref={signInRef} href="/login" aria-describedby="invite-golfer-status" className={SECONDARY}>{INVITE_UI.signIn}</a>
              )}
              <button type="button" onClick={closePanel} className={SECONDARY}>{INVITE_UI.close}</button>
            </div>
          )}
          {code !== null && (
            <div className="mt-5 border-t border-white/5 pt-4">
              <p className="text-sm text-gray-300">{INVITE_UI.intro}</p>
              <ol className="mt-3 space-y-1 list-decimal list-inside text-sm text-gray-300">
                {INVITE_UI.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}
    </>
  );
}
