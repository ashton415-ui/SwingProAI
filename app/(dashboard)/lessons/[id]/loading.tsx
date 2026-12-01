import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { BACK_LINK_CLASS, LESSON_COPY } from "@/lib/lesson-plans";

// AG-WEB-READY-10-P11-A1 — shown at once when a lesson is opened from My Lessons, while the server reads it (the existing
// app/(dashboard)/bag/loading.tsx pattern). Back to My Lessons already works here. No lesson data: placeholders only.
export default function LessonLoading() {
  return (
    <div className="max-w-3xl mx-auto px-6 py-10">
      <Link href="/lessons" className={BACK_LINK_CLASS}>
        <ChevronLeft size={16} aria-hidden="true" />
        {LESSON_COPY.back}
      </Link>
      <div className="bg-golf-surface border border-white/5 rounded-4xl p-5 sm:p-6" aria-busy="true">
        <p role="status" className="sr-only">{LESSON_COPY.checking}</p>
        {/* the page streams in behind this placeholder and a script shows it: without JavaScript it would never appear */}
        <noscript>
          <p className="mb-4 text-sm text-gray-300">{LESSON_COPY.noScript}</p>
        </noscript>
        <div className="h-6 w-2/3 rounded-lg bg-white/10 animate-pulse" />
        <div className="mt-3 h-3 w-40 rounded bg-white/5 animate-pulse" />
        <div className="mt-6 space-y-2">
          <div className="h-3 w-full rounded bg-white/5 animate-pulse" />
          <div className="h-3 w-5/6 rounded bg-white/5 animate-pulse" />
        </div>
      </div>
    </div>
  );
}
