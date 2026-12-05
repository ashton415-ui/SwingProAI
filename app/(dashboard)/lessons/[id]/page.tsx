import { getServerSession } from "@/utils/supabase/server";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { BookOpen, ChevronLeft } from "lucide-react";
import { BACK_LINK_CLASS, LESSON_COPY, formatDueDate, lessonItems, readLessonForGolfer } from "@/lib/lesson-plans";
import LessonDetailArea from "./LessonDetailArea";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lesson — SwingProAI" };

// AG-WEB-READY-10-P11-A1 — one lesson plan, for the golfer it was written for. Read-only: opening, reloading or leaving this
// page never writes, never calls an RPC and never submits anything.
//
// The lesson is read with the verified golfer's own session-scoped client, filtered by BOTH the lesson id and that golfer's id,
// under the existing row-level security (lib/lesson-plans.ts readLessonForGolfer). A missing lesson, another golfer's lesson
// and a URL that is not a lesson id all get the same "isn't available" answer, which shows nothing about any lesson. A read
// that failed is shown as such and can be retried. A signed-out visit goes to sign-in (as every dashboard page does).
// "Back to My Lessons" is a real link (keyboard and touch, 44px) on every state, and in the loading state (./loading.tsx).

export default async function LessonDetailPage({ params }: { params: { id: string } }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const read = await readLessonForGolfer(supabase, session.user.id, params.id);

  return (
    <div className="max-w-3xl mx-auto px-6 py-10">
      <Link href="/lessons" className={BACK_LINK_CLASS}>
        <ChevronLeft size={16} aria-hidden="true" />
        {LESSON_COPY.back}
      </Link>

      <LessonDetailArea readable={read.state !== "unreadable"}>
        {read.state === "found" ? <LessonView lesson={read.lesson} coachName={read.coachName} /> : read.state === "unavailable" ? <Unavailable /> : null}
      </LessonDetailArea>
    </div>
  );
}

function Unavailable() {
  return (
    <section aria-labelledby="lesson-heading" className="bg-golf-surface border border-white/5 rounded-5xl py-16 px-6 text-center">
      <BookOpen size={32} className="text-gray-700 mx-auto mb-4" aria-hidden="true" />
      <h1 id="lesson-heading" tabIndex={-1} className="text-lg font-black text-white rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
        {LESSON_COPY.unavailableHeading}
      </h1>
      <p className="text-sm text-gray-300 mt-2">{LESSON_COPY.unavailableBody}</p>
    </section>
  );
}

type Found = Extract<Awaited<ReturnType<typeof readLessonForGolfer>>, { state: "found" }>;

function LessonView({ lesson, coachName }: { lesson: Found["lesson"]; coachName: string | null }) {
  const due = formatDueDate(lesson.due_date);
  const goals = lessonItems(lesson.goals);
  const drills = lessonItems(lesson.drills);
  return (
    <article aria-labelledby="lesson-heading" className="bg-golf-surface border border-white/5 rounded-4xl p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <div className="hidden sm:flex w-10 h-10 bg-golf-green/10 rounded-2xl items-center justify-center shrink-0">
          <BookOpen size={16} className="text-golf-green" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 id="lesson-heading" tabIndex={-1} className="text-xl sm:text-2xl font-black text-white break-words rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
            {lesson.title}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-300">
            <span>
              From {coachName ?? LESSON_COPY.yourCoach}
              {due && ` · Due ${due}`}
            </span>
            {lesson.status && (
              <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border ${
                lesson.status === "active" ? "text-golf-green bg-golf-green/10 border-golf-green/20" : "text-gray-300 bg-white/5 border-white/10"
              }`}>{lesson.status}</span>
            )}
          </div>
        </div>
      </div>

      {lesson.description && (
        <section aria-labelledby="lesson-description-heading" className="mt-6">
          <h2 id="lesson-description-heading" className="text-[11px] font-bold uppercase tracking-[0.2em] text-gray-400 mb-2">{LESSON_COPY.description}</h2>
          <p className="text-sm text-gray-200 whitespace-pre-line break-words">{lesson.description}</p>
        </section>
      )}
      <ItemList id="lesson-goals-heading" heading={LESSON_COPY.goals} noun="goal" list={goals} />
      <ItemList id="lesson-drills-heading" heading={LESSON_COPY.drills} noun="drill" list={drills} />
    </article>
  );
}

function ItemList({ id, heading, noun, list }: { id: string; heading: string; noun: "goal" | "drill"; list: { items: string[]; total: number } }) {
  if (list.total === 0) return null;
  const unshown = list.total - list.items.length;
  return (
    <section aria-labelledby={id} className="mt-6">
      <h2 id={id} className="text-[11px] font-bold uppercase tracking-[0.2em] text-gray-400 mb-2">{heading}</h2>
      {list.items.length > 0 && (
        <ul className="list-disc pl-5 space-y-1 text-sm text-gray-200">
          {list.items.map((item, i) => (
            <li key={i} className="break-words">{item}</li>
          ))}
        </ul>
      )}
      {unshown > 0 && <p className="text-xs text-gray-300 mt-1">{LESSON_COPY.unshown(unshown, noun, list.items.length > 0)}</p>}
    </section>
  );
}
