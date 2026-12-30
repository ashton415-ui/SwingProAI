// AG-WEB-READY-10-P13 — the coach's roster and lesson-plan reads (Coach Portal, My Golfers, Lesson Plans, New Plan).
//
// Two relationship stores exist (docs/COACH_MARKETPLACE_ROLLOUT.md, "Relationship stores in the root app"):
//   - coach_student_relationships: written only by link_student_to_coach when a golfer accepts this coach's invite code. An
//     ACTIVE row here is the one thing that makes a golfer eligible for a new lesson (the database function
//     create_coach_lesson_plan checks it again at save time).
//   - coach_golfer_relationships: the legacy roster. Its rows stay readable under their existing policies and keep their
//     statuses, but confer no new right to send a lesson.
// Each golfer appears once, however many stores list them. Active means active in either store; pending means pending in
// either store and active in neither. Other statuses (declined, inactive, removed) are not listed, as before.
//
// Every read uses the caller's own session-scoped client (row-level security applies) with explicit columns and an explicit
// coach filter. Golfer names come from a separate `users` read that RLS answers only for golfers with an active accepted
// invite (users_coach_reads_students); only identifiers and names are requested, never e-mail or billing data. A failed
// relationship or lesson read is reported as a failure, never as an empty roster or list. Nothing here writes, calls an RPC
// or logs.
//
// AG-WEB-READY-10-P13-A1:
//   - Complete reads. Each relationship store is read in pages of ROSTER_PAGE_SIZE rows, ordered by the golfer column (unique
//     per coach) and continued after the last golfer read (keyset paging), with the exact row count from the first page. A
//     server that answers fewer rows per page than asked (its own row cap) is simply read further. Any failed page, a page
//     out of order, a missing count, an end before the counted rows, or more than MAX_PAGES pages makes the whole roster
//     unreadable: a partial roster is never shown as complete. Names are looked up, only for golfers with an active accepted
//     invite, in chunks of NAME_CHUNK identifiers, NAME_PARALLEL at a time.
//   - Identifiable recipients. A lesson can be sent from these pages only to a golfer the coach can tell apart by name. The
//     visible label is the display name (or the full name when there is no display name). Names are compared by nameKey
//     (case, spacing, invisible characters and common look-alike letters ignored). When golfers' names read the same, the
//     group is told apart only if EVERY member has a full name no other member shares (added to each label); otherwise the
//     whole group is withheld. A label that still reads like any other label shown is withheld with its group; a name of
//     nothing visible, or one that reads like the page's own neutral labels, counts as no name. Withheld golfers keep their
//     roster entry with the reason but no send action. A failed name lookup is recoverable: the roster stays, every send
//     action is withheld, and the pages offer Try again.

export const ROSTER_COPY = {
  unnamed: "Unnamed golfer",
  nameUnavailable: "Name not loaded",
  connected: "Connected",
  legacyActive: "On your earlier roster",
  pending: "Pending",
  canSend: "New lesson",
  legacyNote: "To send lessons, ask this golfer to enter your invite code in My Lessons.",
  pendingNote: "Not connected yet. Lessons can be sent once this golfer enters your invite code in My Lessons.",
  sameNameNote: "Another connected golfer's name reads the same or nearly the same, so lessons can't be sent to any of them: you couldn't be sure which one would get it.",
  noNameNote: "This golfer's account has no name, so lessons can't be sent to them: you couldn't be sure who would get it.",
  namesUnreadable: "We couldn't load your golfers' names, so lessons can't be sent from here right now. Nothing has changed. Try again in a moment.",
  namesUnreadableNewPlan:
    "We couldn't load your golfers' names, so you can't choose who gets this lesson yet. Nothing has changed. Try again in a moment.",
  rosterUnreadable: "We couldn't load your golfers right now. Nothing has changed. Try again in a moment.",
  plansUnreadable: "We couldn't load your lesson plans right now. Nothing has changed. Try again in a moment.",
  tryAgain: "Try again",
  emptyRoster: "No golfers yet",
  emptyRosterHint: "Golfers appear here when they enter your invite code in My Lessons.",
  noRecipients: "No connected golfers yet",
  noRecipientsHint: "A golfer can receive lessons after entering your invite code in My Lessons.",
  noIdentifiableRecipients: "No golfer can be chosen",
  withheld: (n: number) =>
    n === 1
      ? "1 connected golfer isn't listed because they can't be told apart by name."
      : `${n} connected golfers aren't listed because they can't be told apart by name.`,
  askedWithheld: "The golfer you picked can't be told apart by name, so no golfer is selected.",
  countUnavailable: "Couldn't load",
} as const;

/** Rows per relationship page (PostgREST's local and hosted default row cap is 1000; a smaller server cap is read further). */
export const ROSTER_PAGE_SIZE = 1000;
/** More pages than this (50,000 relationships per store) is treated as unreadable rather than shown partly. */
export const MAX_PAGES = 50;
/** Identifiers per name lookup (keeps each request's address short). */
export const NAME_CHUNK = 100;
/** Name lookups in flight at once (1,000 golfers: 10 lookups in 3 rounds). */
export const NAME_PARALLEL = 4;

type ReadResponse = { data?: unknown; error?: unknown; count?: unknown };
type Query = PromiseLike<ReadResponse> & Record<string, (...args: unknown[]) => Query>;
/** The subset of the caller-scoped Supabase client these reads use (the real one satisfies it). */
export type RosterReadClient = { from: (table: string) => unknown };
const table = (client: RosterReadClient, name: string) => client.from(name) as Query;

async function settle(run: () => PromiseLike<ReadResponse>): Promise<ReadResponse> {
  try {
    return await run();
  } catch {
    return { data: null, error: { message: "read failed" } };
  }
}

/** How a golfer can be told apart on these pages. Only "named" golfers with an active accepted invite get a send action. */
export type RecipientIdentity = "named" | "same_name" | "no_name" | "names_unavailable";

export interface RosterEntry {
  golferId: string;
  /** the visible label (display name, with a distinct full name added when two golfers read the same), or null */
  name: string | null;
  identity: RecipientIdentity;
  /** status in coach_student_relationships (the accepted invite), or null */
  invite: string | null;
  /** status in coach_golfer_relationships (the legacy roster), or null */
  legacy: string | null;
  active: boolean;
  pending: boolean;
  /** an ACTIVE accepted invite: the only basis for a new lesson (the database checks it again at save time) */
  canSendLesson: boolean;
  /** eligible AND identifiable by name: the only entries these pages offer a send action for */
  readyToSend: boolean;
}

export type RosterRead =
  | { ok: false }
  | { ok: true; entries: RosterEntry[]; activeCount: number; pendingCount: number; names: "read" | "unavailable" | "skipped" };

/** The label shown for an entry: its name, or the neutral label (a failed lookup says the name was not loaded). */
export function rosterLabel(e: Pick<RosterEntry, "name" | "identity">): string {
  return e.name ?? (e.identity === "names_unavailable" ? ROSTER_COPY.nameUnavailable : ROSTER_COPY.unnamed);
}

type Row = { id: unknown; status: unknown };

// invisible and direction-changing characters removed from a shown name (the same set the lesson title refuses)
const SHOWN_NAME_STRIP = /[\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
// P13-A1 (security review): what a name is compared by. Code points are given as numbers so no tool can turn an escape into
// an invisible character in this file; the regular expressions use the constructor form (the TypeScript target predates
// regex-literal flags).
const hex4 = (cp: number) => cp.toString(16).padStart(4, "0");
const classOf = (cps: readonly number[]) => cps.map((cp) => `\\u${hex4(cp)}`).join("");
// code points that never show (Unicode Default_Ignorable_Code_Point: joiners, variation selectors, fillers, ...) and every
// format character, removed when comparing
const IGNORABLE = new RegExp("[\\p{Default_Ignorable_Code_Point}\\p{Cf}]", "gu");
// symbols and fillers drawn as empty space (Hangul choseong/jungseong fillers, braille blank, Hangul filler, halfwidth filler):
// compared as spaces, before the ignorable ones are removed
const BLANKS = new RegExp(`[${classOf([0x115f, 0x1160, 0x2800, 0x3164, 0xffa0])}]`, "g");
// Look-alikes folded when comparing (a common subset, not the full Unicode confusables table), in two stages so both case forms
// are caught. Before case is ignored: Cyrillic and Greek CAPITALS drawn like Latin capitals become those capitals (their lower
// case forms need not look alike). After lower-casing: Cyrillic, Greek and Latin-extension small letters drawn like Latin small
// letters become those letters. Then (in nameKey) the plain-ASCII look-alikes: i, 1 and | (drawn like a capital I or a small l)
// become "l", 0 becomes "o", and the pairs "rn" and "vv" (drawn like "m" and "w") become "m" and "w".
const UPPER_LOOKALIKES: ReadonlyArray<readonly [number, string]> = [
  [0x0410, "A"], [0x0412, "B"], [0x0415, "E"], [0x041a, "K"], [0x041c, "M"], [0x041d, "H"], [0x041e, "O"], [0x0420, "P"], [0x0421, "C"],
  [0x0422, "T"], [0x0423, "Y"], [0x0425, "X"], [0x04ae, "Y"], [0x0406, "I"], [0x04c0, "I"], [0x0408, "J"], [0x0405, "S"], [0x051a, "Q"],
  [0x051c, "W"], [0x04ba, "H"],
  [0x0391, "A"], [0x0392, "B"], [0x0395, "E"], [0x0396, "Z"], [0x0397, "H"], [0x0399, "I"], [0x039a, "K"], [0x039c, "M"], [0x039d, "N"],
  [0x039f, "O"], [0x03a1, "P"], [0x03a4, "T"], [0x03a5, "Y"], [0x03a7, "X"],
];
const LOWER_LOOKALIKES: ReadonlyArray<readonly [number, string]> = [
  [0x0430, "a"], [0x0435, "e"], [0x043a, "k"], [0x043e, "o"], [0x0440, "p"], [0x0441, "c"], [0x0443, "y"], [0x0445, "x"], [0x0456, "i"],
  [0x0458, "j"], [0x0455, "s"], [0x04bb, "h"], [0x04af, "y"], [0x04cf, "l"], [0x0501, "d"], [0x051b, "q"], [0x051d, "w"],
  [0x03b1, "a"], [0x03b9, "i"], [0x03ba, "k"], [0x03bd, "v"], [0x03bf, "o"], [0x03c1, "p"], [0x03c5, "u"], [0x03c7, "x"],
  [0x0131, "i"], [0x0251, "a"], [0x0261, "g"],
];
const folder = (table: ReadonlyArray<readonly [number, string]>) => {
  const map = new Map<string, string>(table.map(([cp, latin]) => [String.fromCharCode(cp), latin]));
  const chars = new RegExp(`[${classOf(table.map(([cp]) => cp))}]`, "g");
  return (s: string) => s.replace(chars, (c) => map.get(c) ?? c);
};
const foldUpper = folder(UPPER_LOOKALIKES);
const foldLower = folder(LOWER_LOOKALIKES);
// right-to-left letters (Hebrew, Arabic and their presentation forms): a combined label isolates such a part so the two parts
// keep their order on screen
const RTL = new RegExp(`[${[[0x0590, 0x08ff], [0xfb1d, 0xfdff], [0xfe70, 0xfefc]].map(([a, b]) => `\\u${hex4(a)}-\\u${hex4(b)}`).join("")}]`);
const isolate = (s: string) => (RTL.test(s) ? `${String.fromCharCode(0x2068)}${s}${String.fromCharCode(0x2069)}` : s);
// sorts entries without a name after every name
const LAST = "\uffff";

/** A name as shown: invisible characters removed, spacing collapsed; null when nothing visible is left. */
export function shownName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(SHOWN_NAME_STRIP, "").replace(/\s+/g, " ").trim();
  return s.length > 0 ? s : null;
}
/**
 * The comparison form of a name: two names with the same key can read the same to a coach. Compatibility forms folded (NFKC:
 * fullwidth letters and brackets, ligatures), blank-drawn symbols as spaces, invisible code points removed, common Cyrillic,
 * Greek and ASCII look-alikes folded (see above), case ignored, and all spacing removed (so a fullwidth bracket's built-in
 * spacing, or a doubled space, cannot make two labels differ). Errs towards "the same": a false match only withholds a send
 * action (and the roster says the names read the same or nearly the same).
 */
export function nameKey(name: string): string {
  const folded = foldLower(foldUpper(name.normalize("NFKC").replace(BLANKS, " ").replace(IGNORABLE, "")).toLocaleLowerCase("en-US"));
  return folded.replace(/\s+/g, "").replace(/[i1|]/g, "l").replace(/0/g, "o").replace(/rn/g, "m").replace(/vv/g, "w");
}

export type GolferNames = { display: string | null; full: string | null };
export type NamesRead = { ok: true; names: ReadonlyMap<string, GolferNames> } | { ok: false };
const PLACEHOLDER_KEYS: ReadonlySet<string> = new Set([nameKey(ROSTER_COPY.unnamed), nameKey(ROSTER_COPY.nameUnavailable)]);

/** Labels and identity for the given golfers (pure; exported for tests). */
export function identifyGolfers(ids: readonly string[], read: NamesRead): Map<string, { name: string | null; identity: RecipientIdentity }> {
  const out = new Map<string, { name: string | null; identity: RecipientIdentity }>();
  if (!read.ok) {
    for (const id of ids) out.set(id, { name: null, identity: "names_unavailable" });
    return out;
  }
  const groups = new Map<string, { id: string; primary: string; full: string | null }[]>();
  for (const id of ids) {
    const n = read.names.get(id);
    const primary = n?.display ?? n?.full ?? null;
    // no name, a name of nothing visible, or one that reads like the page's own neutral labels identifies no one
    if (primary === null || nameKey(primary) === "" || PLACEHOLDER_KEYS.has(nameKey(primary))) {
      out.set(id, { name: null, identity: "no_name" });
      continue;
    }
    const full = n?.full && nameKey(n.full) !== nameKey(primary) ? n.full : null;
    const key = nameKey(primary);
    groups.set(key, [...(groups.get(key) ?? []), { id, primary, full }]);
  }
  // each golfer told apart within a same-name group belongs to that group (withheld together below if any label collides)
  const groupOf = new Map<string, string>();
  for (const [key, members] of Array.from(groups.entries())) {
    if (members.length === 1) {
      out.set(members[0].id, { name: members[0].primary, identity: "named" });
      continue;
    }
    for (const m of members) groupOf.set(m.id, `group:${key}`);
    // the same visible name: the group is told apart only when EVERY member has a full name no other member shares; otherwise
    // the whole group is withheld (a coach who means the member without one would otherwise pick the one offered)
    const fullKeys = members.map((m) => (m.full ? nameKey(m.full) : null));
    const allApart = fullKeys.every((k) => k !== null) && new Set(fullKeys).size === members.length;
    for (const m of members) {
      out.set(m.id, allApart && m.full ? { name: `${isolate(m.primary)} (${isolate(m.full)})`, identity: "named" } : { name: m.primary, identity: "same_name" });
    }
  }
  // every label shown (offered or withheld) is compared: an offered label that reads like any other is withheld too — and with it
  // the rest of its same-name group, as the group rule above withholds a group as a whole
  const labelCount = new Map<string, number>();
  for (const v of Array.from(out.values())) if (v.name) labelCount.set(nameKey(v.name), (labelCount.get(nameKey(v.name)) ?? 0) + 1);
  const withhold = new Set<string>();
  for (const [id, v] of Array.from(out.entries())) {
    if (v.identity === "named" && v.name && (labelCount.get(nameKey(v.name)) ?? 0) > 1) withhold.add(groupOf.get(id) ?? `golfer:${id}`);
  }
  for (const [id, v] of Array.from(out.entries())) {
    if (v.identity === "named" && withhold.has(groupOf.get(id) ?? `golfer:${id}`)) out.set(id, { name: v.name, identity: "same_name" });
  }
  return out;
}

/** Merges both stores into one entry per golfer, with labels and send readiness (pure; exported for tests). */
export function mergeRoster(invites: Row[], legacy: Row[], names: NamesRead): RosterEntry[] {
  const byGolfer = new Map<string, { invite: string | null; legacy: string | null }>();
  const take = (rows: Row[], key: "invite" | "legacy") => {
    for (const r of rows) {
      if (typeof r.id !== "string" || typeof r.status !== "string") continue;
      const e = byGolfer.get(r.id) ?? { invite: null, legacy: null };
      e[key] = r.status;
      byGolfer.set(r.id, e);
    }
  };
  take(invites, "invite");
  take(legacy, "legacy");
  const listed: { golferId: string; invite: string | null; legacy: string | null; active: boolean; pending: boolean }[] = [];
  for (const [golferId, s] of Array.from(byGolfer.entries())) {
    const active = s.invite === "active" || s.legacy === "active";
    const pending = !active && (s.invite === "pending" || s.legacy === "pending");
    if (active || pending) listed.push({ golferId, invite: s.invite, legacy: s.legacy, active, pending });
  }
  const ids = identifyGolfers(listed.map((e) => e.golferId), names);
  const entries: RosterEntry[] = listed.map((e) => {
    const who = ids.get(e.golferId) ?? { name: null, identity: "no_name" as const };
    const canSendLesson = e.invite === "active";
    return { ...e, name: who.name, identity: who.identity, canSendLesson, readyToSend: canSendLesson && who.identity === "named" };
  });
  const rank = (e: RosterEntry) => (e.canSendLesson ? 0 : e.active ? 1 : 2);
  return entries.sort((a, b) => rank(a) - rank(b) || (a.name ?? LAST).localeCompare(b.name ?? LAST) || a.golferId.localeCompare(b.golferId));
}

/**
 * Every row of one relationship store for this coach, in keyset pages ordered by the golfer column; null when any page fails,
 * comes back out of order, the exact count is missing, the read ends with fewer rows than counted, or there are more than
 * MAX_PAGES pages (never a partial list). A row added between pages after the count was taken may be left for the next read.
 */
async function readAllPages(client: RosterReadClient, store: string, golferColumn: string, coachId: string, pageSize: number): Promise<Row[] | null> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  let total: number | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const after: string | null = cursor;
    const r = await settle(() => {
      let q = table(client, store).select(`${golferColumn}, status`, ...(page === 0 ? [{ count: "exact" }] : [])).eq("coach_id", coachId);
      if (after !== null) q = q.gt(golferColumn, after);
      return q.order(golferColumn, { ascending: true }).limit(pageSize);
    });
    if (r.error || !Array.isArray(r.data)) return null;
    // the exact count is always asked for: without it completeness can't be checked, so the roster is unreadable
    if (page === 0) {
      if (typeof r.count !== "number") return null;
      total = r.count;
    }
    const data = r.data as Record<string, unknown>[];
    for (const d of data) {
      const id = d[golferColumn];
      if (typeof id !== "string") return null;
      const key = id.toLowerCase();
      // strictly after the previous golfer read: a server that ignored the order or the continuation is never trusted
      if (cursor !== null && !(key > cursor)) return null;
      cursor = key;
      rows.push({ id, status: d.status });
    }
    if (total !== null && rows.length >= total) return rows;
    // the end was reached with fewer rows than counted (a short or empty answer, or rows removed meanwhile): never shown as
    // complete; Try again reads it afresh
    if (data.length === 0) return null;
  }
  return null;
}

/**
 * Names of the given accounts as far as RLS lets this coach read them, looked up in chunks of `chunk` identifiers, at most
 * NAME_PARALLEL chunks at a time; any failed chunk fails the whole lookup (never a partly named roster).
 */
export async function readGolferNames(client: RosterReadClient, ids: readonly string[], chunk = NAME_CHUNK): Promise<NamesRead> {
  const names = new Map<string, GolferNames>();
  const parts: string[][] = [];
  const size = Math.max(1, Math.floor(chunk) || 1); // never a zero or fractional step
  for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
  for (let g = 0; g < parts.length; g += NAME_PARALLEL) {
    const answers = await Promise.all(parts.slice(g, g + NAME_PARALLEL).map((part) => settle(() => table(client, "users").select("id, display_name, full_name").in("id", part))));
    for (const r of answers) {
      if (r.error || !Array.isArray(r.data)) return { ok: false };
      for (const u of r.data as { id?: unknown; display_name?: unknown; full_name?: unknown }[]) {
        if (typeof u.id !== "string") continue;
        const display = shownName(u.display_name), full = shownName(u.full_name);
        if (display !== null || full !== null) names.set(u.id, { display, full });
      }
    }
  }
  return { ok: true, names };
}

/**
 * The coach's complete roster from both stores, one entry per golfer. Either store failing on any page makes the roster
 * unreadable. Names are looked up only for golfers with an active accepted invite: the only ones the users policy lets a
 * coach read (users_coach_reads_students), so legacy and pending entries cost no lookups and keep the neutral label.
 * `names: false` (Coach Portal) counts without looking names up. `pageSize` is for tests.
 */
export async function readCoachRoster(
  client: RosterReadClient,
  coachId: string,
  options: { names?: boolean; pageSize?: number } = {},
): Promise<RosterRead> {
  const pageSize = options.pageSize ?? ROSTER_PAGE_SIZE;
  const [invites, legacy] = await Promise.all([
    readAllPages(client, "coach_student_relationships", "student_id", coachId, pageSize),
    readAllPages(client, "coach_golfer_relationships", "golfer_id", coachId, pageSize),
  ]);
  if (invites === null || legacy === null) return { ok: false };
  const listed = mergeRoster(invites, legacy, { ok: false });
  const counts = { activeCount: listed.filter((e) => e.active).length, pendingCount: listed.filter((e) => e.pending).length };
  if (options.names === false) return { ok: true, entries: listed, ...counts, names: listed.length === 0 ? "read" : "skipped" };
  const eligible = listed.filter((e) => e.canSendLesson).map((e) => e.golferId);
  const read: NamesRead = eligible.length > 0 ? await readGolferNames(client, eligible) : { ok: true, names: new Map() };
  return { ok: true, entries: mergeRoster(invites, legacy, read), ...counts, names: read.ok ? "read" : "unavailable" };
}

/** Lesson-plan columns the coach's list shows (explicit: no embedded profile, which PostgREST cannot resolve). */
export const COACH_LESSON_COLUMNS = "id, golfer_id, title, description, goals, drills, due_date, status, created_at";

export type CoachLessonPlan = {
  id: string;
  golfer_id: string;
  title: string;
  description: string | null;
  goals: unknown;
  drills: unknown;
  due_date: string | null;
  status: string | null;
};

export type CoachLessonsRead = { ok: false } | { ok: true; plans: CoachLessonPlan[]; names: Map<string, string>; namesRead: boolean };

/** The coach's own lesson plans, newest first, with the golfers' names where readable. A failed read is `ok: false`. */
export async function readCoachLessonPlans(client: RosterReadClient, coachId: string): Promise<CoachLessonsRead> {
  const r = await settle(() => table(client, "lesson_plans").select(COACH_LESSON_COLUMNS).eq("coach_id", coachId).order("created_at", { ascending: false }));
  if (r.error || !Array.isArray(r.data)) return { ok: false };
  const plans = r.data as CoachLessonPlan[];
  const read = await readGolferNames(client, Array.from(new Set(plans.map((p) => p.golfer_id).filter((id): id is string => typeof id === "string"))));
  const names = new Map<string, string>();
  if (read.ok) {
    for (const [id, n] of Array.from(read.names.entries())) {
      const shown = n.display ?? n.full;
      if (shown) names.set(id, shown);
    }
  }
  return { ok: true, plans, names, namesRead: read.ok };
}

/** The coach's active lesson-plan count (Coach Portal), or null when the count could not be read. */
export async function countActiveLessonPlans(client: RosterReadClient, coachId: string): Promise<number | null> {
  const r = await settle(() => table(client, "lesson_plans").select("id", { count: "exact", head: true }).eq("coach_id", coachId).eq("status", "active"));
  return r.error || typeof r.count !== "number" ? null : r.count;
}
