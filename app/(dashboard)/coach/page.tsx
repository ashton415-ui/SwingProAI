import { getServerSession } from "@/utils/supabase/server";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Users, Video, BookOpen, MessageSquare } from "lucide-react";
import { ROSTER_COPY, countActiveLessonPlans, readCoachRoster } from "@/lib/coach-roster";

export const dynamic = "force-dynamic";

// AG-WEB-READY-10-P13: "Active Golfers" counts the roster lib/coach-roster.ts reads — each golfer once, active in either
// relationship store (an accepted invite or the legacy roster) — so a golfer who accepted this coach's invite is counted. A
// count that could not be read (golfers, feedback or lessons) shows as unavailable, never as 0.
// AG-WEB-READY-10-P13-A1: the roster is read completely (keyset pages; a failed later page is "Couldn't load", never a partial
// count), and counting needs no names, so none are looked up here.

export default async function CoachDashboardPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const { data: profile } = await supabase.from("users").select("role, full_name").eq("id", session.user.id).single();
  if (profile?.role !== "coach" && profile?.role !== "admin") redirect("/dashboard");

  const [roster, feedback, planCount] = await Promise.all([
    readCoachRoster(supabase, session.user.id, { names: false }),
    supabase.from("coach_feedback").select("*", { count: "exact", head: true })
      .eq("coach_id", session.user.id),
    countActiveLessonPlans(supabase, session.user.id),
  ]);
  const golferCount = roster.ok ? roster.activeCount : null;
  const feedbackCount = feedback.error ? null : feedback.count ?? 0;

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      {/* P21: the heading keeps its 36px size at every width. A word breaks only where it is wider than the whole line (at 200%
          zoom on the narrowest phones), instead of running past the page's padding (the italic lean of a line's last letter falls into that padding,
          which no edge clips) */}
      <h1 className="text-4xl font-black italic tracking-tighter text-white uppercase mb-1 break-words">Coach Portal</h1>
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400 mb-10 break-words">
        Welcome, {profile?.full_name ?? "Coach"}
      </p>

      {/* P21: one column on the narrowest screens and two from 360px (four from tablet width, as before); the cards' padding and
          the labels' letter-spacing narrow with the screen so every label stays whole inside its card */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-4 gap-4 mb-10">
        {[
          { label: "Active Golfers", value: golferCount, icon: <Users size={18} />, href: "/coach/golfers", color: "border-golf-green/20" },
          { label: "Swing Reviews", value: feedbackCount, icon: <Video size={18} />, href: "/coach/reviews", color: "border-white/5" },
          { label: "Lesson Plans", value: planCount, icon: <BookOpen size={18} />, href: "/coach/lesson-plans", color: "border-white/5" },
          { label: "Feedback Given", value: feedbackCount, icon: <MessageSquare size={18} />, href: "/coach/reviews", color: "border-white/5" },
        ].map((s) => (
          <Link key={s.label} href={s.href}
            className={`bg-golf-surface border ${s.color} rounded-4xl p-3 min-[256px]:p-4 min-[360px]:p-5 md:p-6 hover:border-golf-green/30 transition-colors`}>
            <div className="text-golf-green mb-4">{s.icon}</div>
            <p className="text-[9px] font-black uppercase tracking-wide min-[256px]:tracking-widest text-gray-400 mb-2">{s.label}</p>
            {s.value === null ? (
              <p className="text-sm font-semibold text-amber-200" data-count-unavailable="true">{ROSTER_COPY.countUnavailable}</p>
            ) : (
              <p className="text-3xl font-mono font-black text-white">{s.value}</p>
            )}
          </Link>
        ))}
      </div>

      {/* P21: an action tile's text stays beside its icon while it has 7rem there and wraps beside it; on the narrowest screens it
          moves under the icon instead of running past the tile */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Link href="/coach/golfers"
          className="bg-golf-surface border border-white/5 rounded-4xl p-3 min-[256px]:p-6 hover:border-golf-green/30 transition-colors flex flex-wrap items-center gap-4">
          <div className="w-12 h-12 bg-golf-green/10 rounded-2xl flex items-center justify-center shrink-0">
            <Users size={20} className="text-golf-green" />
          </div>
          <div className="min-w-0 flex-1 basis-28">
            <p className="font-black text-white uppercase tracking-tight">My Golfers</p>
            <p className="text-[10px] text-gray-400 mt-0.5">View and manage your roster</p>
          </div>
        </Link>
        <Link href="/coach/lesson-plans"
          className="bg-golf-surface border border-white/5 rounded-4xl p-3 min-[256px]:p-6 hover:border-golf-green/30 transition-colors flex flex-wrap items-center gap-4">
          <div className="w-12 h-12 bg-golf-green/10 rounded-2xl flex items-center justify-center shrink-0">
            <BookOpen size={20} className="text-golf-green" />
          </div>
          <div className="min-w-0 flex-1 basis-28">
            <p className="font-black text-white uppercase tracking-tight">Lesson Plans</p>
            <p className="text-[10px] text-gray-400 mt-0.5">Create and assign training plans</p>
          </div>
        </Link>
      </div>
    </div>
  );
}
