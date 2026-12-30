import NearbyServices from "@/components/dashboard/NearbyServices";
import { getServerSession } from "@/utils/supabase/server";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { BookOpen, ChevronRight } from "lucide-react";
import { readCoachConnections } from "@/lib/coach-connect";
import { LESSON_COPY, formatDueDate, readLessonPlans } from "@/lib/lesson-plans";
import CoachConnect, { LessonPlansArea } from "./CoachConnect";

export const dynamic = "force-dynamic";
export const metadata = { title: "My Lessons — SwingProAI" };

// AG-WEB-READY-10-P11: My Lessons carries "Connect with your coach". Opening or refreshing the page only reads; an invite is
// submitted solely by the golfer's deliberate action in the form.
//
// The lesson list reads explicit columns. The earlier read embedded `users!coach_id`, but lesson_plans.coach_id references
// auth.users, so PostgREST refused every request (PGRST200) and every golfer saw the empty state. Coach names now come from a
// separate `users` read that RLS answers only for coaches the golfer is actively connected to; otherwise "your coach".
// A failed lesson read is shown as such, never as "No lesson plans yet". Each row shows its whole description.
//
// AG-WEB-READY-10-P11-A1: each lesson links to its original `/lessons/{id}` URL again, now served by the private, read-only
// detail page (./[id]/page.tsx). The title is the link; it covers the whole card, so the card is one touch target, and the
// link's accessible name stays the lesson title. The list read moved to lib/lesson-plans.ts (same query; shared with the
// detail). The status badge sits under the title, so only the chevron takes width on the right at phone widths.

export default async function LessonsPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const supabase = await createClient();

  const [lessons, connections] = await Promise.all([
    readLessonPlans(supabase, session.user.id),
    readCoachConnections(supabase, session.user.id),
  ]);

  return (
    <div className="max-w-3xl mx-auto px-6 py-10">
      {/* P21: the heading keeps its 36px size at every width. A word breaks only where it is wider than the whole line (at 200%
          zoom on the narrowest phones), instead of running past the page's padding (the italic lean of a line's last letter falls into that padding,
          which no edge clips) */}
      <h1 className="text-4xl font-black italic tracking-tighter text-white uppercase mb-2 break-words">My Lessons</h1>
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400 mb-10">
        Lesson plans from your coach
      </p>

      <CoachConnect connections={connections} />

      <NearbyServices show="coach" />

      <LessonPlansArea readable={lessons.ok}>
      {!lessons.ok ? null : lessons.plans.length === 0 ? (
        <div className="bg-golf-surface border border-white/5 rounded-5xl py-20 text-center">
          <BookOpen size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
          <p className="text-gray-400 text-[10px] font-mono uppercase tracking-widest">
            No lesson plans yet
          </p>
          <p className="text-gray-400 text-xs mt-2">Lesson plans your coach shares will appear here.</p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Lesson plans">
          {lessons.plans.map((plan) => {
            const due = formatDueDate(plan.due_date);
            return (
            // P21: below 256px (200% zoom on phones) the card's padding narrows and the text takes the whole line, the chevron
            // moving under it, so the title, the coach's name and the status chip fit inside the card; a name wider than the line
            // wraps. The chip's letter-spacing and padding narrow there too ("completed" is about 83px in an 86px column at 160px
            // in the fallback face), and it wraps inside the column only if it still cannot fit. Type sizes are unchanged.
            <li key={plan.id} className="relative bg-golf-surface border border-white/5 rounded-4xl p-3 min-[256px]:p-5 sm:p-6 hover:border-golf-green/20 transition-colors group">
              <div className="flex flex-wrap min-[256px]:flex-nowrap items-start gap-3 sm:gap-4">
                <div className="hidden sm:flex w-10 h-10 bg-golf-green/10 rounded-2xl items-center justify-center shrink-0">
                  <BookOpen size={16} className="text-golf-green" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 max-[255.98px]:basis-full">
                  <Link
                    href={`/lessons/${plan.id}`}
                    className="font-black text-white break-words focus:outline-none after:absolute after:inset-0 after:rounded-4xl focus-visible:after:ring-2 focus-visible:after:ring-white"
                  >
                    {plan.title}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400">
                    <span className="min-w-0 break-words">
                      From {(plan.coach_id && lessons.names.get(plan.coach_id)) ?? LESSON_COPY.yourCoach}
                      {due && ` · Due ${due}`}
                    </span>
                    {plan.status && (
                      <span className={`max-w-full [overflow-wrap:anywhere] text-[10px] font-black uppercase tracking-normal min-[256px]:tracking-widest px-1.5 min-[256px]:px-2 py-0.5 rounded-full border ${
                        plan.status === "active" ? "text-golf-green bg-golf-green/10 border-golf-green/20"
                        : "text-gray-300 bg-white/5 border-white/10"
                      }`}>{plan.status}</span>
                    )}
                  </div>
                  {plan.description && (
                    <p className="text-sm text-gray-400 mt-2 whitespace-pre-line break-words">{plan.description}</p>
                  )}
                </div>
                <ChevronRight size={16} className="shrink-0 mt-1 max-[255.98px]:mt-0 max-[255.98px]:ml-auto text-gray-400 group-hover:text-golf-green transition-colors" aria-hidden="true" />
              </div>
            </li>
            );
          })}
        </ul>
      )}
      </LessonPlansArea>
    </div>
  );
}
