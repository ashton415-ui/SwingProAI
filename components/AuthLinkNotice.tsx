"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, LogIn, UserRound } from "lucide-react";
import ResendConfirmation from "@/components/ResendConfirmation";
import {
  AUTH_LINK_COPY,
  AUTH_LINK_SIGN_IN,
  addressWithoutFragment,
  endLinkSession,
  readAuthLinkFragment,
  type AuthLinkOutcome,
} from "@/lib/auth-link-fragment";

// AG-WEB-READY-10-P15 (amended by P15-A1): the landing page is where Auth's e-mail link lands (lib/auth-link-fragment.ts). Nothing is
// rendered by the server or before this effect runs, so the landing is unchanged for every other visit.
// Another kind of e-mail link (recovery, invite, magic link, e-mail change) is left exactly as it arrived for its own handler.
// For the answers handled here, order matters: the fragment leaves the address first, then, for a complete signup return only, the
// session it carried is ended (best effort, nothing waits for it), and only then is the golfer told how to continue. The token is
// never kept in state.
export default function AuthLinkNotice() {
  const [outcome, setOutcome] = useState<AuthLinkOutcome | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let read: ReturnType<typeof readAuthLinkFragment>;
    try {
      read = readAuthLinkFragment(window.location.hash);
    } catch {
      return;
    }
    if (!read.handled) return;
    // One task later: Next's app router installs its history hook in its own effect, which runs after this child's on the
    // first load. Through that hook, a replace with no state of our own keeps Next's history state and makes the clean
    // address the router's own URL, so no later router update can write the fragment back.
    const timer = window.setTimeout(() => {
      try {
        window.history.replaceState(null, "", addressWithoutFragment(window.location.pathname, window.location.search));
      } catch {
        // the address could not be changed; the notice below is still shown
      }
      // Only a complete signup return carries a token to end; error and ambiguous answers end nothing.
      if (read.endSessionToken !== null) void endLinkSession(read.endSessionToken);
      setOutcome(read.outcome);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // When the notice appears and focus is still on the page itself, it moves to the notice's heading so it is read out.
  // If the landing page's intro dialog is open, that happens once it has closed and handed focus back.
  useEffect(() => {
    if (outcome === null) return;
    const focusIfOnPage = () => {
      const active = document.activeElement;
      if (!active || active === document.body) headingRef.current?.focus();
    };
    const intro = document.querySelector("dialog[open]");
    if (intro === null) {
      focusIfOnPage();
      return;
    }
    let timer: number | undefined;
    const onClose = () => {
      timer = window.setTimeout(focusIfOnPage, 0);
    };
    intro.addEventListener("close", onClose, { once: true });
    return () => {
      intro.removeEventListener("close", onClose);
      window.clearTimeout(timer);
    };
  }, [outcome]);

  if (outcome === null) return null;
  const copy = AUTH_LINK_COPY[outcome];
  // Neutral styling for the sign-in guidance (review round 2): no success colour or mark, since nothing is known about the account.
  const unusable = outcome === "link_unusable";
  const Icon = unusable ? AlertCircle : UserRound;
  return (
    <section aria-labelledby="auth-link-heading" className="px-4 sm:px-6 pt-8">
      <div
        className={`max-w-md mx-auto bg-golf-surface border rounded-3xl p-6 text-center ${
          unusable ? "border-amber-400/50" : "border-white/10"
        }`}
      >
        <Icon aria-hidden="true" size={28} className={`mx-auto mb-3 ${unusable ? "text-amber-400" : "text-gray-300"}`} />
        <h2
          ref={headingRef}
          id="auth-link-heading"
          tabIndex={-1}
          className="text-xl font-black tracking-tight text-white rounded-lg focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-golf-green"
        >
          {copy.heading}
        </h2>
        <p className="mt-3 text-sm text-gray-300">{copy.body}</p>
        <Link
          href="/login"
          className="mt-6 w-full min-h-11 py-4 bg-golf-green text-golf-dark font-black uppercase tracking-widest rounded-2xl hover:bg-[#22C55E] transition-all flex items-center justify-center gap-2 text-sm shadow-[0_0_20px_rgba(74,222,128,0.15)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <LogIn aria-hidden="true" size={16} />
          {AUTH_LINK_SIGN_IN}
        </Link>
        {/* AG-WEB-READY-10-P16: an expired or used link can mean the account still needs confirming */}
        {unusable && <ResendConfirmation />}
      </div>
    </section>
  );
}
