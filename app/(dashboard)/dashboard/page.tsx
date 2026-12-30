import NearbyServices from "@/components/dashboard/NearbyServices";
import { createClient, getServerSession } from "@/utils/supabase/server";
import ProgressHubLoadError from "@/components/dashboard/ProgressHubLoadError";
import {
  PROGRESS_HUB_COUNT_LABEL,
  PROGRESS_HUB_COUNT_SCOPE,
  PROGRESS_HUB_RECENT_LIMIT,
  readList,
  type ListReadResponse,
} from "@/lib/golfer-journey-read-state";

export const dynamic = "force-dynamic";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { SwingAnalysis } from "@/types/database";
import { getHistoricalEquipmentDisplayName } from "@/lib/equipment/historical-equipment-display-name";
import { golferStatusLabel, readGolferJobStates } from "@/lib/analysis-attempt-precedence";
import { Target, TrendingUp, Trophy, Calendar, ChevronRight, Zap, Filter, Activity } from "lucide-react";
import type { CSSProperties } from "react";

/** P21: the desktop table's sideways-scroll cue (the scroll-shadow technique). Two covers in the card's colour move with the
 *  content (attachment local) over two green shadings that stay at the scroller's edges (attachment scroll): a shading shows
 *  only at an edge with more of the table beyond it (at its edge the shading is about 3.4:1 against the card). All four are
 *  backgrounds, so nothing is drawn over the rows' text. */
const TABLE_SCROLL_CUES: CSSProperties = {
  backgroundColor: "#1C1F18",
  backgroundImage: [
    "linear-gradient(to right, #1C1F18 40%, rgba(28, 31, 24, 0))",
    "linear-gradient(to left, #1C1F18 40%, rgba(28, 31, 24, 0))",
    "linear-gradient(to right, rgba(74, 222, 128, 0.5), rgba(74, 222, 128, 0))",
    "linear-gradient(to left, rgba(74, 222, 128, 0.5), rgba(74, 222, 128, 0))",
  ].join(", "),
  backgroundPosition: "left center, right center, left center, right center",
  backgroundSize: "48px 100%, 48px 100%, 20px 100%, 20px 100%",
  backgroundRepeat: "no-repeat",
  backgroundAttachment: "local, local, scroll, scroll",
};

/**
 * EQ5C-C — Progress Hub family safety.
 *
 * `analysis_family` is written by the database from the validated club at
 * insert and is immutable afterwards. Three states exist: "putting",
 * "full_swing", and null for the legacy rows that predate the column.
 *
 * Full-swing-derived numbers test for compatibility as a positive allow-list
 * rather than as "not putting", so an unforeseen family value is left out of
 * the averages instead of quietly counted into them. Legacy null rows remain
 * inside the established full-swing population.
 */
function isFullSwingCompatible(swing: SwingAnalysis): boolean {
  return swing.analysis_family === null || swing.analysis_family === "full_swing";
}

/**
 * An observation exists only where the column holds a real finite number.
 * This rejects null, NaN and Infinity alike — each would otherwise either
 * poison an average or be substituted with a zero the golfer never produced.
 */
function isNumericObservation(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The row's full-swing score, or null when it has none. A putting analysis
 * has no full-swing score, so this is null for a putt even if the full-swing
 * column somehow carries a value: a putt's mechanics are not scored on the
 * full-swing scale, and showing that number would misdescribe the stroke.
 */
function fullSwingScore(swing: SwingAnalysis): number | null {
  if (!isFullSwingCompatible(swing)) return null;
  return isNumericObservation(swing.score) ? swing.score : null;
}

/**
 * Score badge colour. Absent data renders neutral, never the red "poor" band —
 * a measurement that does not exist is not a bad measurement. Real scores keep
 * the established thresholds unchanged.
 */
function scoreBandClassName(swing: SwingAnalysis): string {
  const score = fullSwingScore(swing);
  if (score === null) return "text-gray-600 border-white/5";
  if (score >= 80) return "text-golf-green border-golf-green/20";
  if (score >= 60) return "text-yellow-400 border-yellow-400/20";
  return "text-red-400 border-red-500/20";
}

/**
 * EQ5F-C — the golfer-facing name of an analysis family.
 *
 * Presentation only. `analysis_family` is written by the database at insert and
 * is immutable afterwards; this reads that value and names it. Nothing here
 * derives, repairs, persists or infers a family.
 *
 * The null mapping is deliberate rather than a leftover. A literal null is not
 * merely a legacy row: the shipping router treats it as the valid "no club
 * selected" full-swing capability, so such a row really did receive a
 * full-swing analysis and really is counted in the full-swing averages above.
 * A third golfer-facing label would name a distinction the product does not
 * have, and would misdescribe a null row recorded today.
 */
function analysisFamilyLabel(family: SwingAnalysis["analysis_family"]): "Putting" | "Full Swing" {
  if (family === "putting") return "Putting";
  if (family === "full_swing") return "Full Swing";
  return "Full Swing";
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const session = await getServerSession();
  if (!session) redirect("/login");
  const user = session.user;

  // GJ-PARALLEL-01. A returned error or a thrown read is "unavailable", never
  // an empty history: the stats and the log are withheld and only a read-only
  // Try again is offered. Only a successful read with zero rows is empty.
  const recent = await readList(async () => await supabase
    .from("swing_analysis")
    // ENT-1C. Explicit identity and core columns only: this page renders no
    // result payload, and the payload columns are server-only (ENT-1D).
    .select("id, user_id, status, score, tempo_ratio, created_at, analysis_family, equipment_snapshot, swing_video:swing_videos(club, status, created_at)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(PROGRESS_HUB_RECENT_LIMIT) as ListReadResponse<SwingAnalysis>);

  if (recent.status === "unavailable") {
    return (
      <div className="max-w-7xl mx-auto px-6 py-10">
        <ProgressHubHeader />
        <ProgressHubLoadError />
      </div>
    );
  }
  const swings = recent.rows;
  // AG-WEB-READY-10-P2. Golfer-facing attempt states for the listed swings, on the golfer's own session. A1: a swing
  // whose state could not be read shows "Status unavailable" (a stored completed swing stays Complete), never the
  // stored "pending" as "Not analyzed yet".
  const jobStates = await readGolferJobStates(supabase, (swings ?? []).map((s) => s.id));
  const jobLabel = (swing: SwingAnalysis): string =>
    golferStatusLabel(swing.status ?? "pending", jobStates.get(String(swing.id))).label;

  const totalSwings = swings?.length ?? 0;

  // Each average owns its own eligibility set. score and tempo_ratio are
  // independently nullable, so a shared denominator would let one metric's
  // gaps depress the other. A row that is not full-swing-compatible, or that
  // carries no real observation for this metric, contributes neither a value
  // nor a denominator slot — it is absent, not zero.
  const scoreObservations = (swings ?? []).flatMap((a) =>
    isFullSwingCompatible(a) && isNumericObservation(a.score) ? [a.score] : [],
  );
  const tempoObservations = (swings ?? []).flatMap((a) =>
    isFullSwingCompatible(a) && isNumericObservation(a.tempo_ratio) ? [a.tempo_ratio] : [],
  );

  const avgTempo = tempoObservations.length
    ? (tempoObservations.reduce((total, value) => total + value, 0) / tempoObservations.length).toFixed(1)
    : null;
  const avgScore = scoreObservations.length
    ? (scoreObservations.reduce((total, value) => total + value, 0) / scoreObservations.length).toFixed(0)
    : null;

  return (
    <div className="max-w-7xl mx-auto px-6 py-10">
      <ProgressHubHeader />

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-10">
        <div className="bg-golf-surface p-6 rounded-4xl border border-golf-green/20 relative overflow-hidden shadow-xl shadow-golf-green/5">
          <div className="absolute -top-4 -right-4 opacity-5">
            <Trophy className="w-24 h-24 text-golf-green" />
          </div>
          <p className="text-[9px] font-black text-golf-green uppercase tracking-widest mb-4 flex items-center gap-2">
            <Trophy size={10} className="shrink-0" /> {PROGRESS_HUB_COUNT_LABEL}
          </p>
          <h4 className="text-5xl font-mono font-black italic tracking-tighter text-white">
            {totalSwings}
          </h4>
          <p className="text-[10px] text-gray-400 font-bold uppercase mt-2 tracking-widest">{PROGRESS_HUB_COUNT_SCOPE}</p>
        </div>

        <div className="bg-golf-surface p-6 rounded-4xl border border-white/5">
          <p className="text-[9px] font-black text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
            <TrendingUp size={10} className="shrink-0" /> Avg Tempo Ratio
          </p>
          <h4 className="text-5xl font-mono font-black italic tracking-tighter text-white">
            {avgTempo ?? "—"}
          </h4>
          <p className="text-[9px] text-golf-green font-bold uppercase mt-2 tracking-widest">Target: 3.0 : 1</p>
        </div>

        <div className="bg-golf-surface p-6 rounded-4xl border border-white/5">
          <p className="text-[9px] font-black text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
            <Activity size={10} className="shrink-0" /> Avg Swing Score
          </p>
          <h4 className="text-5xl font-mono font-black italic tracking-tighter text-white">
            {avgScore ?? "—"}
          </h4>
          <div className="w-full bg-white/5 h-1 rounded-full mt-4 overflow-hidden">
            {avgScore && (
              <div
                className="h-full bg-golf-green"
                style={{ width: `${Math.min(parseInt(avgScore), 100)}%` }}
              />
            )}
          </div>
        </div>
      </div>

      <NearbyServices show="both" />

      {/* Telemetry Logs Table */}
      <div className="bg-golf-surface rounded-5xl border border-white/5 overflow-hidden shadow-2xl">
        {/* Filter never shrinks (squeezed, its icon disappeared on phones). The heading takes the rest of the row, its words
            wrapping beside Filter, and Filter moves to its own row only when even the heading's longest word no longer fits
            beside it. Below 320px the row's padding narrows so that both still fit side by side at most widths, and Filter
            reaches only 8px into it so its focus ring stays inside the card; below 256px the heading's decorative icon is
            left out, so the row changes from two rows to one only once as the screen widens. */}
        <div className="px-3 min-[320px]:px-8 py-6 border-b border-white/5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="flex-1 text-[10px] font-black italic tracking-widest text-white uppercase flex items-center gap-2">
            <Zap size={12} className="text-golf-green hidden min-[256px]:block shrink-0" />
            Recent Telemetry Logs
          </h3>
          <button type="button" className="inline-flex items-center justify-center gap-2 min-h-11 min-w-11 shrink-0 px-3 -mr-2 min-[320px]:-mr-3 rounded-xl text-[9px] font-bold text-gray-600 hover:text-white transition-colors uppercase tracking-widest">
            <Filter size={12} />
            Filter
          </button>
        </div>

        {!swings || swings.length === 0 ? (
          <div className="py-20 text-center text-gray-700 font-mono text-[10px] uppercase tracking-[0.3em] italic flex flex-col items-center gap-4">
            <Zap size={32} className="opacity-10" />
            <p>Telemetry Array Empty</p>
            <Link
              href="/analyze"
              className="inline-flex items-center justify-center min-h-11 px-5 py-2.5 bg-golf-green text-golf-dark font-black uppercase tracking-widest rounded-xl text-[9px] hover:bg-[#22C55E] transition-all"
            >
              Upload First Swing
            </Link>
          </div>
        ) : (
          <>
          {/* Phone (<md): purpose-built telemetry records. Carries the same five
              core fields as the table so nothing is reachable only by scrolling. */}
          <ul className="md:hidden divide-y divide-white/5">
            {swings.map((swing) => (
              <li key={swing.id}>
                {/* P21: keyboard focus draws a 2px ring inside the record (the card clips anything outside it), and the last
                    record's lower corners follow the card's (its 40px radius less its 1px border), so that ring is drawn whole
                    there too. When focus scrolls a record into view it stops clear of the fixed top bar and the phone tabs: the
                    scroll margins are the shell's own bar sizes (the layout's --shell-header and --shell-nav, the values its
                    <main> offsets use) plus the safe-area insets. On short phone screens (under 460px tall) the top bar scrolls
                    away with the page instead of staying fixed (the header's own max-md:[@media(max-height:459px)] rule), so
                    there only the top inset is kept clear. */}
                <Link
                  href={`/swings/${swing.id}`}
                  className="block px-3 min-[256px]:px-5 py-4 hover:bg-white/5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-golf-green [li:last-child>&]:rounded-b-[39px] scroll-mt-[calc(var(--shell-header)+env(safe-area-inset-top))] max-md:[@media(max-height:459px)]:scroll-mt-[env(safe-area-inset-top)] scroll-mb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]"
                >
                  {/* the status moves under the timestamp when the two do not fit side by side, so nothing overlaps; below
                      320px it is left-aligned like the three stacked fields, from 320px it keeps to the right edge */}
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-3">
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">Timestamp</p>
                      <div className="flex items-center gap-2 min-w-0">
                        <Calendar size={12} className="text-gray-600 shrink-0" />
                        <span className="text-xs font-mono text-gray-400 break-words">
                          {new Date(swing.created_at).toLocaleDateString("en-US", {
                            month: "short", day: "numeric", year: "numeric",
                          })}
                        </span>
                      </div>
                      <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full bg-white/5 border border-white/5 text-[9px] font-black uppercase tracking-widest text-gray-400">
                        {analysisFamilyLabel(swing.analysis_family)}
                      </span>
                    </div>
                    <div className="shrink-0 max-w-full text-left min-[320px]:text-right min-[320px]:ml-auto">
                      <p className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">Status</p>
                      <span className="inline-block max-w-full px-1 min-[220px]:px-3 py-1 bg-white/5 text-gray-400 rounded-xl text-[9px] font-black uppercase text-center tracking-wide min-[220px]:tracking-widest break-words border border-white/5">
                        {jobLabel(swing) ?? swing.status ?? "pending"}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 min-[320px]:grid-cols-3 gap-3 mt-4">
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">Club</p>
                      <p className="text-sm font-bold text-gray-200 capitalize break-words">
                        {getHistoricalEquipmentDisplayName(swing.equipment_snapshot) ?? swing.swing_video?.club ?? "Unknown"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">Score</p>
                      <div className={`inline-flex items-center justify-center px-3 py-1 rounded-lg bg-black/40 text-xs font-mono font-black border ${scoreBandClassName(swing)}`}>
                        {fullSwingScore(swing) !== null ? `${swing.score} pts` : "—"}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">Tempo</p>
                      <p className="text-xs font-mono font-black text-white">
                        {swing.analysis_family === "putting" ? "—" : swing.tempo_ratio?.toFixed(1) ?? "—"}
                      </p>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          {/* Tablet/desktop (md+): the full semantic table. P21: where the card is narrower than the table it scrolls sideways
              inside the card; the scroller is a named region that takes keyboard focus (the arrow keys then scroll it), and a
              shading at an edge shows while more of the table lies beyond that edge. It is positioned so that the links'
              visually hidden (absolutely positioned) names stay inside it instead of widening the page. */}
          <div className="hidden md:block relative overflow-x-auto w-full rounded-b-[39px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-golf-green"
            role="region" aria-label="Recent telemetry logs table" tabIndex={0} style={TABLE_SCROLL_CUES}>
            <table className="w-full text-left min-w-[800px]">
              <thead>
                <tr className="bg-black/20 text-gray-400 text-[9px] uppercase tracking-[0.3em] font-black">
                  <th className="px-8 py-4">Timestamp</th>
                  <th className="px-8 py-4">Club</th>
                  <th className="px-8 py-4">Score</th>
                  <th className="px-8 py-4">Tempo</th>
                  <th className="px-8 py-4">Status</th>
                  <th className="px-8 py-4"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {swings.map((swing) => (
                  <tr key={swing.id} className="group hover:bg-white/5 transition-colors">
                    <td className="px-8 py-5">
                      <div className="flex items-center gap-2">
                        <Calendar size={12} className="text-gray-600 shrink-0" />
                        <span className="text-xs font-mono text-gray-400" id={`swing-${swing.id}-date`}>
                          {new Date(swing.created_at).toLocaleDateString("en-US", {
                            month: "short", day: "numeric", year: "numeric",
                          })}
                        </span>
                      </div>
                      <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full bg-white/5 border border-white/5 text-[9px] font-black uppercase tracking-widest text-gray-400">
                        {analysisFamilyLabel(swing.analysis_family)}
                      </span>
                    </td>
                    <td className="px-8 py-5">
                      <span className="text-sm font-bold text-gray-200 capitalize" id={`swing-${swing.id}-club`}>
                        {getHistoricalEquipmentDisplayName(swing.equipment_snapshot) ?? swing.swing_video?.club ?? "Unknown"}
                      </span>
                    </td>
                    <td className="px-8 py-5">
                      <div className={`inline-flex items-center justify-center px-3 py-1 rounded-lg bg-black/40 text-xs font-mono font-black border ${scoreBandClassName(swing)}`} id={`swing-${swing.id}-score`}>
                        {fullSwingScore(swing) !== null ? `${swing.score} pts` : "—"}
                      </div>
                    </td>
                    <td className="px-8 py-5">
                      <span className="text-xs font-mono font-black text-white">
                        {swing.analysis_family === "putting" ? "—" : swing.tempo_ratio?.toFixed(1) ?? "—"}
                      </span>
                    </td>
                    <td className="px-8 py-5">
                      <span className="inline-block whitespace-nowrap px-3 py-1 bg-white/5 text-gray-400 rounded-full text-[9px] font-black uppercase tracking-widest border border-white/5" id={`swing-${swing.id}-status`}>
                        {jobLabel(swing) ?? swing.status ?? "pending"}
                      </span>
                    </td>
                    <td className="px-8 py-5 text-right">
                      {/* P21: a 44px target (its negative margin keeps the row's height) named for its own record: "Open swing
                          record" and the row's own date, club, score and status, read from the cells the row shows */}
                      <Link
                        href={`/swings/${swing.id}`}
                        aria-labelledby={`swing-${swing.id}-open swing-${swing.id}-date swing-${swing.id}-club swing-${swing.id}-score swing-${swing.id}-status`}
                        className="-m-2.5 inline-flex items-center justify-center min-h-11 min-w-11 rounded-xl text-gray-400 group-hover:text-golf-green transition-all focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-golf-green"
                      >
                        <span id={`swing-${swing.id}-open`} className="sr-only">Open swing record</span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The page heading and the Analyze link, shared by the normal view and the
 * read-failure view. The heading takes focus after a successful Try again.
 */
function ProgressHubHeader() {
  return (
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-10">
        <div>
          {/* 2.25rem, reduced on screens too narrow for "Progress" at that size (under 281px, such as 200% zoom), so the
              widest word and its italic edge stay inside the page margins; the two words wrap onto separate lines. 4.0625rem
              is the page's side padding (3rem) plus a classic desktop scrollbar's width, which 100vw includes. */}
          <h1 id="progress-hub-heading" tabIndex={-1} className="text-[length:clamp(1.125rem,calc((100vw-4.0625rem)/6),2.25rem)] leading-[1.1] md:text-5xl font-black italic tracking-tighter text-white uppercase focus:outline-none">
            Progress Hub
          </h1>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-500 mt-1">
            Swing &amp; On-Course Intelligence
          </p>
        </div>
        <Link
          href="/analyze"
          className="min-h-11 px-3 min-[256px]:px-6 py-3 bg-golf-green text-golf-dark rounded-2xl font-black flex items-center justify-center gap-2 [&>svg]:shrink-0 hover:bg-[#22C55E] transition-all shadow-[0_0_20px_rgba(74,222,128,0.15)] text-[10px] uppercase tracking-widest"
        >
          <Target size={14} />
          Analyze Swing
        </Link>
      </div>
  );
}