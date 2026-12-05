import { getServerSession } from "@/utils/supabase/server";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { BookOpen, Users } from "lucide-react";
import { ROSTER_COPY, readCoachRoster, rosterLabel, type RosterEntry } from "@/lib/coach-roster";
import InviteGolfer from "./InviteGolfer";

export const dynamic = "force-dynamic";

// AG-WEB-READY-10-P13: the roster comes from lib/coach-roster.ts — each golfer once, from the accepted invites
// (coach_student_relationships) and the legacy roster (coach_golfer_relationships), with display names only (no e-mail or plan
// data). A golfer with an active accepted invite gets "New lesson", which opens New Plan with that golfer chosen (the earlier
// row link pointed at a golfer-detail page that does not exist). Legacy-only and pending entries keep their status and say why
// no lesson can be sent yet. A failed read says so, never "No golfers yet". Opening this page only reads.
//
// AG-WEB-READY-10-P13-A1: the roster is read completely (keyset pages). "New lesson" appears only for a connected golfer the
// coach can tell apart by name (readyToSend); a connected golfer with the same name as another, or with no name, stays listed
// as Connected with the reason and no action. A failed name lookup keeps the roster and its counts, withholds every action,
// and says so with Try again.
//
// AG-WEB-READY-10-P14: "Invite Golfer" works. For a coach it opens a panel that asks the server, on that press only, for the
// coach's own existing invite code (InviteGolfer.tsx, lib/coach-invite.ts) and explains where the golfer enters it. This page
// still reads only `role` from the profile, so the code is never part of the roster's own payload. Admins, who this page
// also admits for the roster, have no invite code: the control is not shown to them, and the server refuses anyone but a coach.

const ACTION =
  "inline-flex items-center justify-center gap-2 min-h-11 min-w-11 px-4 rounded-xl bg-golf-green text-golf-dark text-xs font-black uppercase tracking-widest hover:bg-[#22C55E] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const SECONDARY =
  "inline-flex items-center justify-center min-h-11 min-w-11 px-4 rounded-xl border border-white/15 text-sm font-semibold text-gray-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

function statusOf(e: RosterEntry): { label: string; tone: string; note: string | null; withheld: boolean } {
  if (e.canSendLesson) {
    const note = e.identity === "same_name" ? ROSTER_COPY.sameNameNote : e.identity === "no_name" ? ROSTER_COPY.noNameNote : null;
    return { label: ROSTER_COPY.connected, tone: "text-golf-green bg-golf-green/10 border-golf-green/20", note, withheld: note !== null };
  }
  if (e.active) return { label: ROSTER_COPY.legacyActive, tone: "text-gray-200 bg-white/5 border-white/10", note: ROSTER_COPY.legacyNote, withheld: false };
  return { label: ROSTER_COPY.pending, tone: "text-yellow-300 bg-yellow-500/10 border-yellow-500/20", note: ROSTER_COPY.pendingNote, withheld: false };
}

export default async function CoachGolfersPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const { data: profile } = await supabase.from("users").select("role").eq("id", session.user.id).single();
  if (profile?.role !== "coach" && profile?.role !== "admin") redirect("/dashboard");

  const roster = await readCoachRoster(supabase, session.user.id);

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-10">
        <div>
          <h1 className="text-3xl font-black italic tracking-tighter text-white uppercase">My Golfers</h1>
          {roster.ok && (
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400 mt-1">
              {roster.activeCount} active · {roster.pendingCount} pending
            </p>
          )}
        </div>
        {profile?.role === "coach" && <InviteGolfer />}
      </div>

      {!roster.ok ? (
        <div className="bg-golf-surface border border-white/5 rounded-5xl py-16 px-6 text-center">
          <Users size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
          <p role="status" className="text-sm text-amber-200">{ROSTER_COPY.rosterUnreadable}</p>
          {/* a full page load re-reads the roster on the server */}
          <a href="/coach/golfers" className={`${SECONDARY} mt-4`}>{ROSTER_COPY.tryAgain}</a>
        </div>
      ) : roster.entries.length === 0 ? (
        <div className="bg-golf-surface border border-white/5 rounded-5xl py-16 px-6 text-center">
          <Users size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
          <p className="text-sm font-semibold text-gray-200">{ROSTER_COPY.emptyRoster}</p>
          <p className="text-xs text-gray-400 mt-2">{ROSTER_COPY.emptyRosterHint}</p>
        </div>
      ) : (
        <>
          {roster.names === "unavailable" && (
            <div id="roster-names-unavailable" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-amber-500/5 px-4 py-3">
              <p role="status" className="text-sm text-amber-200">{ROSTER_COPY.namesUnreadable}</p>
              {/* a full page load looks the names up again on the server */}
              <a href="/coach/golfers" className={SECONDARY}>{ROSTER_COPY.tryAgain}</a>
            </div>
          )}
          <ul aria-label="Golfers" className="bg-golf-surface border border-white/5 rounded-5xl overflow-hidden divide-y divide-white/5">
            {roster.entries.map((e) => {
              const s = statusOf(e);
              const label = rosterLabel(e);
              return (
                <li key={e.golferId} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                  <div className="min-w-0">
                    <p className="font-bold text-white text-sm break-words">{label}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border ${s.tone}`}>{s.label}</span>
                      {/* a connected golfer without a send action says why in the warning tone, so the row doesn't read as ready */}
                      {s.note && <span className={`text-xs ${s.withheld ? "text-amber-200" : "text-gray-400"}`}>{s.note}</span>}
                    </div>
                  </div>
                  {e.readyToSend && profile?.role === "coach" && (
                    <Link
                      href={`/coach/lesson-plans/new?golfer=${encodeURIComponent(e.golferId)}`}
                      aria-label={`${ROSTER_COPY.canSend} for ${label}`}
                      className={ACTION}
                    >
                      <BookOpen size={14} aria-hidden="true" />
                      {ROSTER_COPY.canSend}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
