import { getServerSession } from "@/utils/supabase/server";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Users } from "lucide-react";
import { ROSTER_COPY, readCoachRoster, rosterLabel } from "@/lib/coach-roster";
import { FORM_COPY } from "@/lib/coach-lesson-copy";
import LessonPlanForm from "./LessonPlanForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "New lesson plan — SwingProAI" };

// AG-WEB-READY-10-P13 — New Plan: a coach writes one lesson for a golfer who accepted their invite. Only golfers with an ACTIVE
// accepted invite are offered (lib/coach-roster.ts canSendLesson); legacy-only and pending roster entries are not. The database
// function checks the same thing again at save time, so a list that has gone stale cannot send. `?golfer=` (from My Golfers)
// preselects that golfer only when they are offered. Opening this page only reads; saving goes through ./actions.ts.
//
// AG-WEB-READY-10-P13-A1 — only golfers the coach can tell apart by name are offered (readyToSend), each under its roster label
// (lib/coach-roster.ts: a same-name group is offered only when every member has a distinct full name, added to the label).
// Connected golfers who cannot be identified (a name that reads the same or nearly the same as another's, or no name) are
// not offered, and the page says how many, read with the picker, with a link to My Golfers. A failed name lookup shows its
// own failure state with Try again instead of a list of anonymous choices. The roster is read completely (keyset pages).

const BACK =
  "inline-flex items-center gap-1 min-h-11 min-w-11 -ml-2 px-2 mb-6 rounded-xl text-sm font-semibold text-gray-300 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const SECONDARY =
  "inline-flex items-center justify-center min-h-11 min-w-11 px-4 rounded-xl border border-white/15 text-sm font-semibold text-gray-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const PANEL = "bg-golf-surface border border-white/5 rounded-4xl py-16 px-6 text-center";

export default async function NewLessonPlanPage({ searchParams }: { searchParams?: { golfer?: string | string[] } }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const { data: profile } = await supabase.from("users").select("role").eq("id", session.user.id).single();
  // only a coach can save a lesson (the database requires the coach role), so only a coach gets the form
  if (profile?.role !== "coach") redirect(profile?.role === "admin" ? "/coach/lesson-plans" : "/dashboard");

  const roster = await readCoachRoster(supabase, session.user.id);
  const eligible = roster.ok ? roster.entries.filter((e) => e.canSendLesson) : [];
  const recipients = eligible.filter((e) => e.readyToSend).map((e) => ({ id: e.golferId, name: rosterLabel(e) }));
  const withheld = eligible.filter((e) => !e.readyToSend).length;
  const namesFailed = roster.ok && roster.names === "unavailable" && eligible.length > 0;
  const asked = typeof searchParams?.golfer === "string" ? searchParams.golfer.toLowerCase() : null;
  const initialGolfer = asked && recipients.some((r) => r.id === asked) ? asked : null;
  // the roster's choice is a connected golfer who can't be identified by name: nobody is selected, and the page says why
  const askedWithheld = !!asked && !initialGolfer && eligible.some((e) => e.golferId === asked && !e.readyToSend);
  const retry = `/coach/lesson-plans/new${asked && eligible.some((e) => e.golferId === asked) ? `?golfer=${encodeURIComponent(asked)}` : ""}`;

  return (
    <div className="max-w-2xl mx-auto px-6 py-10">
      <Link href="/coach/lesson-plans" className={BACK}>
        <ChevronLeft size={16} aria-hidden="true" />
        {FORM_COPY.back}
      </Link>
      <h1 className="text-3xl font-black italic tracking-tighter text-white uppercase mb-8">{FORM_COPY.heading}</h1>

      {!roster.ok || namesFailed ? (
        <div className={PANEL}>
          <Users size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
          <p role="status" className="text-sm text-amber-200">{!roster.ok ? ROSTER_COPY.rosterUnreadable : ROSTER_COPY.namesUnreadableNewPlan}</p>
          {/* a full page load reads the roster and names again on the server */}
          <a href={retry} className={`${SECONDARY} mt-4`}>{ROSTER_COPY.tryAgain}</a>
        </div>
      ) : recipients.length === 0 ? (
        <div className={PANEL}>
          <Users size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
          <p className="text-sm font-semibold text-gray-200">{withheld > 0 ? ROSTER_COPY.noIdentifiableRecipients : ROSTER_COPY.noRecipients}</p>
          <p className="text-xs text-gray-400 mt-2">{withheld > 0 ? ROSTER_COPY.withheld(withheld) : ROSTER_COPY.noRecipientsHint}</p>
          <Link href="/coach/golfers" className={`${SECONDARY} mt-4`}>My Golfers</Link>
        </div>
      ) : (
        <>
          {(askedWithheld || withheld > 0) && (
            <div className="mb-4 rounded-2xl border border-amber-300/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-100">
              {/* read with the golfer select too (aria-describedby), so a coach who goes straight to the picker hears it */}
              <p id="lesson-withheld-note">{askedWithheld ? ROSTER_COPY.askedWithheld : ROSTER_COPY.withheld(withheld)}</p>
              <Link href="/coach/golfers" className={`${SECONDARY} mt-3`}>My Golfers</Link>
            </div>
          )}
          <LessonPlanForm recipients={recipients} initialGolfer={initialGolfer} golferNoteId={askedWithheld || withheld > 0 ? "lesson-withheld-note" : undefined} />
        </>
      )}
    </div>
  );
}
