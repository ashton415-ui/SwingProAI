"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BookOpen } from "lucide-react";
import { LESSON_COPY } from "@/lib/lesson-plans";

// AG-WEB-READY-10-P11-A1 — the lesson detail's read state, kept mounted across a retry (the P11 LessonPlansArea pattern): a
// failed read is shown as such (never as "unavailable") with Try again. A retry re-reads on the server (router.refresh: a
// read, never a write). When it recovers, focus moves to the page heading (#lesson-heading, rendered by the server in
// `children`); when it fails again, that is announced and the button keeps focus. The button is aria-disabled while a retry
// runs, so keyboard focus is never dropped.

const SECONDARY =
  "inline-flex items-center justify-center min-h-11 min-w-11 px-4 rounded-xl border border-white/15 text-sm font-semibold text-gray-200 hover:bg-white/5 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

export default function LessonDetailArea({ readable, children }: { readable: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [stillFailing, setStillFailing] = useState(false);
  const requested = useRef(false);

  useEffect(() => {
    if (isPending || !requested.current) return;
    requested.current = false;
    if (readable) {
      setStillFailing(false);
      document.getElementById("lesson-heading")?.focus();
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

  if (readable) return <>{children}</>;
  const status = isPending ? LESSON_COPY.checking : stillFailing ? LESSON_COPY.stillUnreadable : "";
  return (
    <section aria-labelledby="lesson-unreadable-heading" className="bg-golf-surface border border-white/5 rounded-5xl py-16 px-6 text-center">
      <BookOpen size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
      <h1 id="lesson-unreadable-heading" className="text-lg font-black text-amber-200">{LESSON_COPY.unreadableHeading}</h1>
      <p className="text-sm text-gray-300 mt-2">{LESSON_COPY.unreadableBody}</p>
      <p id="lesson-detail-status" role="status" aria-live="polite" className={status ? "mt-2 text-xs text-gray-300" : "sr-only"}>
        {status}
      </p>
      <button type="button" aria-disabled={isPending} onClick={retry} className={`${SECONDARY} mt-4`}>
        {LESSON_COPY.tryAgain}
      </button>
    </section>
  );
}
