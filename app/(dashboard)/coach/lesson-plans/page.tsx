import { getServerSession } from "@/utils/supabase/server";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { BookOpen, Plus } from "lucide-react";
import { ROSTER_COPY, readCoachLessonPlans, readCoachRoster } from "@/lib/coach-roster";
import { formatDueDate } from "@/lib/lesson-plans";

export const dynamic = "force-dynamic";

// AG-WEB-READY-10-P13: the coach's lesson plans are read with explicit columns (the earlier `users!golfer_id` embed could
// never resolve — lesson_plans.golfer_id references auth.users — so every read failed with PGRST200 and the page always said
// "No lesson plans yet"). Golfer names come from a separate read (lib/coach-roster.ts). A failed read says so. New Plan opens
// the lesson form (./new), which is the only way this page leads to a write.
// AG-WEB-READY-10-P13-A1: each golfer is shown under the label the roster and the New Plan picker use (lib/coach-roster.ts, a
// distinct full name added when names collide), so "check Lesson Plans" finds the same golfer the coach chose; a golfer no
// longer on the roster falls back to their name. Names are looked up in bounded chunks; a failed lookup shows "Name not
// loaded", not "Unnamed golfer".

const PRIMARY =
  "inline-flex items-center justify-center gap-2 min-h-11 min-w-11 px-5 bg-golf-green text-golf-dark font-black uppercase tracking-widest rounded-2xl text-[10px] hover:bg-[#22C55E] transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const SECONDARY =
  "inline-flex items-center justify-center min-h-11 min-w-11 px-4 rounded-xl border border-white/15 text-sm font-semibold text-gray-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

export default async function CoachLessonPlansPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const { data: profile } = await supabase.from("users").select("role").eq("id", session.user.id).single();
  if (profile?.role !== "coach" && profile?.role !== "admin") redirect("/dashboard");

  const [read, roster] = await Promise.all([readCoachLessonPlans(supabase, session.user.id), readCoachRoster(supabase, session.user.id)]);
  const rosterLabels = new Map<string, string>();
  if (roster.ok) for (const e of roster.entries) if (e.name) rosterLabels.set(e.golferId, e.name);
  const golferLabel = (golferId: string) =>
    rosterLabels.get(golferId) ?? (read.ok ? read.names.get(golferId) : undefined) ?? (read.ok && read.namesRead ? ROSTER_COPY.unnamed : ROSTER_COPY.nameUnavailable);

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-10">
        <div>
          <h1 className="text-3xl font-black italic tracking-tighter text-white uppercase">Lesson Plans</h1>
          {read.ok && (() => {
            const active = read.plans.filter((p) => p.status === "active").length;
            return (
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400 mt-1">
                {active} active {active === 1 ? "plan" : "plans"}
              </p>
            );
          })()}
        </div>
        {profile?.role === "coach" && (
          <Link href="/coach/lesson-plans/new" className={PRIMARY}>
            <Plus size={14} aria-hidden="true" />New Plan
          </Link>
        )}
      </div>

      <div className="space-y-3">
        {!read.ok ? (
          <div className="bg-golf-surface border border-white/5 rounded-4xl py-16 px-6 text-center">
            <BookOpen size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
            <p role="status" className="text-sm text-amber-200">{ROSTER_COPY.plansUnreadable}</p>
            <a href="/coach/lesson-plans" className={`${SECONDARY} mt-4`}>{ROSTER_COPY.tryAgain}</a>
          </div>
        ) : read.plans.length === 0 ? (
          <div className="bg-golf-surface border border-white/5 rounded-4xl py-16 px-6 text-center">
            <p className="text-gray-300 text-[10px] font-mono uppercase tracking-widest">No lesson plans yet</p>
            {profile?.role === "coach" && <p className="text-xs text-gray-400 mt-2">Select New Plan to write one for a connected golfer.</p>}
          </div>
        ) : (
          <ul aria-label="Lesson plans" className="space-y-3">
            {read.plans.map((plan) => {
              const due = formatDueDate(plan.due_date);
              return (
                <li key={plan.id} className="bg-golf-surface border border-white/5 rounded-4xl p-6 hover:border-golf-green/20 transition-colors">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-4 min-w-0">
                      <div className="hidden sm:flex w-10 h-10 bg-golf-green/10 rounded-2xl items-center justify-center shrink-0 mt-0.5">
                        <BookOpen size={16} className="text-golf-green" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-black text-white break-words">{plan.title}</p>
                        <p className="text-xs text-gray-400 mt-0.5">
                          {golferLabel(plan.golfer_id)}
                          {due && ` · Due ${due}`}
                        </p>
                        {plan.description && (
                          <p className="text-sm text-gray-400 mt-2 line-clamp-2 whitespace-pre-line break-words">{plan.description}</p>
                        )}
                        {(() => {
                          // counts are shown only when a plan has goals or drills (a lesson from New Plan has instructions only)
                          const goals = Array.isArray(plan.goals) ? plan.goals.length : 0;
                          const drills = Array.isArray(plan.drills) ? plan.drills.length : 0;
                          const parts = [goals > 0 && `${goals} ${goals === 1 ? "goal" : "goals"}`, drills > 0 && `${drills} ${drills === 1 ? "drill" : "drills"}`].filter(Boolean);
                          return parts.length === 0 ? null : (
                            <p className="mt-3 text-[9px] font-black uppercase tracking-widest text-gray-400">{parts.join(" · ")}</p>
                          );
                        })()}
                      </div>
                    </div>
                    {plan.status && (
                      <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border shrink-0 ${
                        plan.status === "active"
                          ? "text-golf-green bg-golf-green/10 border-golf-green/20"
                          : "text-gray-400 bg-white/5 border-white/10"
                      }`}>
                        {plan.status}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
