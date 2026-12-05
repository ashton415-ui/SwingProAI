// AG-WEB-READY-10-P11-A1 — the golfer's lesson plans: the My Lessons list read (moved here from the P11 page, same query) and
// the private lesson detail page (app/(dashboard)/lessons/[id]/page.tsx). Two display changes from P11: a blank coach name
// falls back to "your coach", and due dates show the calendar day they name ("Dec 15, 2026") in any server time zone.
// Read-only. Every read uses the caller's own session-scoped client, so row-level security ("Golfer can view their lesson plans": auth.uid() = golfer_id) still applies,
// and each read also filters by the verified golfer id. Coach names come from a separate `users` read that RLS answers only
// for coaches the golfer is actively connected to; otherwise "your coach". Nothing here writes, calls an RPC or logs.
//
// No server or browser APIs are imported, so the client retry control can share the copy below.

/** Lesson columns shown to the golfer (explicit: the P11 fix for the PGRST200 embed). */
export const LESSON_LIST_COLUMNS = "id, title, description, due_date, status, coach_id, created_at";
export const LESSON_DETAIL_COLUMNS = "id, golfer_id, title, description, goals, drills, due_date, status, coach_id, created_at";

export type LessonPlan = {
  id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  status: string | null;
  coach_id: string | null;
};

export type LessonDetail = LessonPlan & { golfer_id: string; goals: unknown; drills: unknown; created_at: string | null };

export type LessonListRead = { ok: false } | { ok: true; plans: LessonPlan[]; names: Map<string, string> };

/** A lesson read for one golfer: found; unavailable (missing, someone else's, or not a lesson id — one answer for all); or
 *  unreadable (the read itself failed: an outage, never "unavailable"). */
export type LessonDetailRead =
  | { state: "found"; lesson: LessonDetail; coachName: string | null }
  | { state: "unavailable" }
  | { state: "unreadable" };

export const LESSON_COPY = {
  back: "Back to My Lessons",
  yourCoach: "your coach",
  unavailableHeading: "This lesson isn't available",
  unavailableBody: "It may have been removed, or the link may be for a different account. Your lesson plans are listed in My Lessons.",
  // said for any failed read, so it claims nothing about the lesson itself (it may turn out not to be available)
  unreadableHeading: "We couldn't load this lesson right now",
  unreadableBody: "Opening this page doesn't change anything. Try again in a moment.",
  checking: "Loading this lesson…",
  stillUnreadable: "We still couldn't load this lesson. Try again in a moment.",
  tryAgain: "Try again",
  noScript: "Turn on JavaScript in your browser to see this lesson.",
  goals: "Goals",
  drills: "Drills",
  description: "Coach notes",
  /** entries of a goals/drills list that the page can't show item by item */
  unshown: (n: number, noun: "goal" | "drill", more: boolean) =>
    `${n}${more ? " more" : ""} ${noun}${n === 1 ? "" : "s"} your coach added can't be shown here yet.`,
} as const;

/** "Back to My Lessons" on the lesson page and its loading state: a real link, 44px, visible keyboard focus. */
export const BACK_LINK_CLASS =
  "inline-flex items-center gap-1 min-h-11 min-w-11 -ml-2 px-2 mb-6 rounded-xl text-sm font-semibold text-gray-300 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a route segment can be a lesson id (one canonical UUID). Anything else is never sent to the database. */
export function isLessonId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** A due date (`date`, YYYY-MM-DD) as the calendar day it names ("Dec 15, 2026": unambiguous month), whatever the server's
 *  time zone. */
export function formatDueDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

/** The readable entries of a goals/drills list: text items, or objects with a text title/name/text. `total` counts every
 *  entry, so a list the page can't show item by item still shows how many there are. A non-list is empty. */
export function lessonItems(value: unknown): { items: string[]; total: number } {
  if (!Array.isArray(value)) return { items: [], total: 0 };
  const items: string[] = [];
  for (const entry of value) {
    const text =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object"
          ? [(entry as Record<string, unknown>).title, (entry as Record<string, unknown>).name, (entry as Record<string, unknown>).text]
              .find((v): v is string => typeof v === "string")
          : undefined;
    if (typeof text === "string" && text.trim().length > 0) items.push(text.trim());
  }
  return { items, total: value.length };
}

type ReadResponse = { data?: unknown; error?: unknown };
type Query = PromiseLike<ReadResponse> & Record<string, (...args: unknown[]) => Query>;
/** The subset of the caller-scoped Supabase client these reads use (the real one satisfies it). */
export type LessonReadClient = { from: (table: string) => unknown };
const table = (client: LessonReadClient, name: string) => client.from(name) as Query;

/** Display names of the given coaches, as far as RLS lets this golfer read them; a failed read is simply no names. */
export async function readCoachNames(client: LessonReadClient, coachIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (coachIds.length === 0) return names;
  try {
    const { data, error } = await table(client, "users").select("id, full_name, display_name").in("id", coachIds);
    if (!error && Array.isArray(data)) {
      for (const u of data as { id?: unknown; full_name?: unknown; display_name?: unknown }[]) {
        const name = [u.display_name, u.full_name].find((v): v is string => typeof v === "string" && v.trim().length > 0);
        if (typeof u.id === "string" && name) names.set(u.id, name.trim());
      }
    }
  } catch {
    // names are optional; the lessons still show with "your coach"
  }
  return names;
}

/** The golfer's lesson plans, newest first (the P11 list read). A failed read is `ok: false`, never an empty list. */
export async function readLessonPlans(client: LessonReadClient, golferId: string): Promise<LessonListRead> {
  let plans: LessonPlan[];
  try {
    const { data, error } = await table(client, "lesson_plans")
      .select(LESSON_LIST_COLUMNS)
      .eq("golfer_id", golferId)
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data)) return { ok: false };
    plans = data as LessonPlan[];
  } catch {
    return { ok: false };
  }
  const coachIds = Array.from(new Set(plans.map((p) => p.coach_id).filter((id): id is string => typeof id === "string")));
  return { ok: true, plans, names: await readCoachNames(client, coachIds) };
}

/**
 * One lesson, only if it is this golfer's: filtered by the lesson id AND the verified golfer id, under RLS. A missing lesson
 * and another golfer's lesson both come back as no row, so both are `unavailable` and nothing about either is returned. A
 * route segment that is not a lesson id is `unavailable` without any read. A failed read is `unreadable`.
 */
export async function readLessonForGolfer(client: LessonReadClient, golferId: string, lessonId: unknown): Promise<LessonDetailRead> {
  if (!isLessonId(lessonId)) return { state: "unavailable" };
  let rows: unknown;
  try {
    const { data, error } = await table(client, "lesson_plans")
      .select(LESSON_DETAIL_COLUMNS)
      .eq("id", lessonId)
      .eq("golfer_id", golferId)
      .limit(1);
    if (error || !Array.isArray(data)) return { state: "unreadable" };
    rows = data;
  } catch {
    return { state: "unreadable" };
  }
  const list = rows as LessonDetail[];
  if (list.length === 0) return { state: "unavailable" };
  const lesson = list[0];
  // belt and braces: the row must be the one asked for, for this golfer (RLS and the filters already guarantee it)
  if (!lesson || typeof lesson.id !== "string" || lesson.id.toLowerCase() !== lessonId.toLowerCase() || lesson.golfer_id !== golferId) {
    return { state: "unavailable" };
  }
  const names = typeof lesson.coach_id === "string" ? await readCoachNames(client, [lesson.coach_id]) : new Map<string, string>();
  return { state: "found", lesson, coachName: (lesson.coach_id && names.get(lesson.coach_id)) || null };
}
