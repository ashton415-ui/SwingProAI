'use client';

import { useState } from 'react';
import type { ClubDesignation } from '@/types/database';
import { getClubDisplayName as clubDisplayName } from '@/lib/equipment/club-display-name';
import {
  Target,
  Zap,
  Activity,
  TrendingUp,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Trash2,
  Star,
  Wind,
} from 'lucide-react';

// ── Types (mirror Python Pydantic models) ────────────────────────────────────

export type ClubType = 'Driver' | 'Wood' | 'Hybrid' | 'Iron' | 'Wedge' | 'Putter';

export interface ClubRecord {
  id: string;
  club_type: ClubType;
  /**
   * The golfer's own club number for this saved club. Null means not stated or
   * not applicable — always valid, and the only option for Driver and Putter.
   * Shown as secondary metadata only; the primary label stays brand/model.
   */
  club_designation: ClubDesignation | null;
  brand: string | null;
  model: string | null;
  shaft_flex: string | null;
  shaft_weight: number | null;
  loft_deg: number | null;
  custom_club: boolean;
  custom_brand: string | null;
  custom_model: string | null;
  is_primary: boolean;
  created_at: string;
}

export interface TelemetryStat {
  swing_speed_mph: number | null;
  ball_speed_mph: number | null;
  smash_factor: number | null;
  launch_angle_deg: number | null;
  carry_yards: number | null;
  smash_factor_rating: 'excellent' | 'good' | 'average' | 'poor' | '';
  swing_speed_category: 'tour' | 'advanced' | 'average' | 'beginner' | '';
}

export interface VirtualBagProps {
  clubs: ClubRecord[];
  /** Latest telemetry keyed by club ID */
  telemetry?: Record<string, TelemetryStat>;
  onAddClub?: () => void;
  onEditClub?: (clubId: string) => void;
  onRemoveClub?: (clubId: string) => void;
  onGetFitting?: (clubId: string) => void;
}

// ── Constants ────────────────────────────────────────────────────────────────

const CLUB_ORDER: ClubType[] = ['Driver', 'Wood', 'Hybrid', 'Iron', 'Wedge', 'Putter'];

const SMASH_BADGE: Record<string, string> = {
  excellent: 'text-emerald-400 bg-emerald-400/10 ring-emerald-400/20',
  good: 'text-green-400 bg-green-400/10 ring-green-400/20',
  average: 'text-yellow-400 bg-yellow-400/10 ring-yellow-400/20',
  poor: 'text-red-400 bg-red-400/10 ring-red-400/20',
};

const SPEED_COLOR: Record<string, string> = {
  tour: 'text-purple-400',
  advanced: 'text-blue-400',
  average: 'text-sky-400',
  beginner: 'text-slate-400',
};

const TYPE_ACCENT: Record<ClubType, string> = {
  Driver: 'text-violet-400',
  Wood: 'text-blue-400',
  Hybrid: 'text-cyan-400',
  Iron: 'text-emerald-400',
  Wedge: 'text-amber-400',
  Putter: 'text-rose-400',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmt(n: number | null | undefined, decimals = 0): string {
  if (n == null) return '—';
  return n.toFixed(decimals);
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SmashBadge({ rating }: { rating: string }) {
  if (!rating) return null;
  const cls = SMASH_BADGE[rating] ?? 'text-slate-400 bg-slate-400/10 ring-slate-400/20';
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ring-1 ${cls}`}>
      {rating}
    </span>
  );
}

function StatPill({ label, value, colorClass = 'text-slate-300' }: { label: string; value: string; colorClass?: string }) {
  return (
    <div className="lg:text-right">
      <div className={`text-sm font-semibold tabular-nums ${colorClass}`}>{value}</div>
      <div className="text-[10px] text-slate-400 uppercase tracking-wide">{label}</div>
    </div>
  );
}

function ClubRow({
  club,
  stat,
  onEdit,
  onRemove,
  onFitting,
}: {
  club: ClubRecord;
  stat?: TelemetryStat;
  onEdit?: () => void;
  onRemove?: () => void;
  onFitting?: () => void;
}) {
  const accentClass = TYPE_ACCENT[club.club_type];
  const name = clubDisplayName(club);

  // GJ-PARALLEL-02: below `lg` the row wraps into a compact card — name and
  // shaft details on the first line, telemetry on a full-width second line,
  // actions on a third — so nothing is squeezed or hidden under the 44px actions
  // on phones and tablets. From `lg` up it is one row. Names wrap at every
  // width; they are never truncated. P21: on the narrowest screens (below 220px: zoomed phones) the row's padding narrows,
  // the name and shaft details take a full line of their own under the type icon (the telemetry then starts at the same
  // edge), and the actions wrap onto as many lines as they need inside the row rather than running past the card's edge. Nothing is hidden.
  return (
    <div className="flex flex-wrap lg:flex-nowrap items-center gap-x-3 gap-y-2 px-3 min-[256px]:px-4 py-3 hover:bg-white/[0.04] transition-colors rounded-xl group">
      {/* Type icon */}
      <div className="shrink-0 w-7 h-7 rounded-lg bg-white/5 flex items-center justify-center">
        <Target className={`w-3.5 h-3.5 ${accentClass}`} />
      </div>

      {/* Club identity */}
      <div className="min-w-0 flex-1 max-[219.98px]:basis-full">
        <div className="flex items-start gap-1.5">
          <span title={name} className="min-w-0 text-sm font-medium text-white leading-tight break-words">
            {name}
          </span>
          {club.is_primary && (
            <Star className="w-3 h-3 text-amber-400 shrink-0 fill-amber-400" />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
          {club.shaft_flex && (
            <span className="text-[11px] text-slate-400">{club.shaft_flex} flex</span>
          )}
          {club.loft_deg != null && (
            <span className="text-[11px] text-slate-400">{club.loft_deg}°</span>
          )}
          {club.shaft_weight != null && (
            <span className="text-[11px] text-slate-400">{club.shaft_weight}g</span>
          )}
        </div>
      </div>

      {/* Telemetry stats */}
      {stat ? (
        <div className="w-full lg:w-auto pl-0 min-[220px]:pl-10 lg:pl-0 flex flex-wrap items-center gap-x-4 gap-y-1 shrink-0">
          {stat.swing_speed_mph != null && (
            <StatPill
              label="swing"
              value={`${fmt(stat.swing_speed_mph)} mph`}
              colorClass={SPEED_COLOR[stat.swing_speed_category] ?? 'text-slate-300'}
            />
          )}
          {stat.carry_yards != null && (
            <StatPill label="carry" value={`${fmt(stat.carry_yards)} yds`} />
          )}
          {stat.smash_factor_rating && (
            <SmashBadge rating={stat.smash_factor_rating} />
          )}
        </div>
      ) : (
        <span className="w-full lg:w-auto pl-0 min-[220px]:pl-10 lg:pl-0 text-xs text-slate-400 italic shrink-0">No data</span>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-end gap-1 lg:shrink-0 ml-1 max-lg:ml-auto">
        {onFitting && (
          // GJ-PARALLEL-02: this opens swing analysis for the club (/analyze?club_id=…);
          // it does not perform a fitting, so it is named for what it does.
          <button
            onClick={onFitting}
            title="Analyze a swing with this club"
            aria-label={`Analyze a swing with ${clubDisplayName(club)}`}
            className="flex min-h-11 min-w-11 items-center justify-center gap-1 px-2 py-1 [&_svg]:shrink-0 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
          >
            <Zap className="w-3 h-3" />
            <span>Analyze</span>
          </button>
        )}
        {onEdit && (
          <button
            onClick={onEdit}
            title="Edit club"
            aria-label={`Edit ${clubDisplayName(club)}`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-slate-400 hover:text-indigo-400 transition-colors rounded-lg hover:bg-indigo-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {onRemove && (
          <button
            onClick={onRemove}
            title="Remove from bag"
            aria-label={`Remove ${clubDisplayName(club)} from bag`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-slate-400 hover:text-red-400 transition-colors rounded-lg hover:bg-red-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function VirtualBag({
  clubs,
  telemetry = {},
  onAddClub,
  onEditClub,
  onRemoveClub,
  onGetFitting,
}: VirtualBagProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<ClubType>>(new Set());

  const grouped = CLUB_ORDER.reduce<Record<string, ClubRecord[]>>((acc, type) => {
    const group = clubs.filter((c) => c.club_type === type);
    if (group.length > 0) acc[type] = group;
    return acc;
  }, {});

  function toggleGroup(type: ClubType) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }

  const totalClubs = clubs.length;
  const trackedCount = clubs.filter((c) => !!telemetry[c.id]).length;

  return (
    <div className="bg-slate-900 rounded-2xl border border-white/10 overflow-hidden">
      {/* Header. P21: when the heading and Add Club no longer fit side by side, Add Club moves below the heading (and its
          padding narrows on the narrowest screens), so it stays inside the card */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-3 px-3 min-[256px]:px-5 py-4 border-b border-white/10">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white tracking-tight">Virtual Bag</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {totalClubs} club{totalClubs !== 1 ? 's' : ''} · {trackedCount} tracked
          </p>
        </div>
        <div className="flex items-center gap-3 max-w-full">
          {totalClubs > 0 && (
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400">
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>{trackedCount}/{totalClubs}</span>
            </div>
          )}
          {onAddClub && (
            <button
              onClick={onAddClub}
              className="flex min-h-11 min-w-11 max-w-full items-center gap-1.5 px-2 min-[256px]:px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Add Club
            </button>
          )}
        </div>
      </div>

      {/* Empty state */}
      {totalClubs === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 px-3 min-[256px]:px-6 text-center">
          <div className="w-14 h-14 rounded-2xl bg-white/5 flex items-center justify-center mb-4">
            <Wind className="w-7 h-7 text-slate-600" />
          </div>
          <p className="text-sm font-medium text-slate-300">Your bag is empty</p>
          <p className="text-xs text-slate-500 mt-1 max-w-xs">
            Add the clubs you play so you can choose one when you analyze a swing.
          </p>
          {onAddClub && (
            <button
              onClick={onAddClub}
              className="mt-5 flex min-h-11 max-w-full items-center gap-2 px-3 min-[256px]:px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-xl transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
            >
              <Plus className="w-4 h-4 shrink-0" />
              Add First Club
            </button>
          )}
        </div>
      ) : (
        /* Club groups */
        <div className="divide-y divide-white/[0.06]">
          {Object.entries(grouped).map(([type, typeClubs]) => {
            const clubType = type as ClubType;
            const collapsed = collapsedGroups.has(clubType);
            const groupTracked = typeClubs.filter((c) => !!telemetry[c.id]).length;

            return (
              <div key={type}>
                {/* Group header */}
                <button
                  onClick={() => toggleGroup(clubType)}
                  aria-expanded={!collapsed}
                  aria-controls={collapsed ? undefined : `bag-group-${type}`}
                  aria-label={`${type}, ${typeClubs.length} club${typeClubs.length !== 1 ? 's' : ''}, ${groupTracked} with swing data`}
                  className="w-full min-h-11 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 min-[256px]:px-5 py-2.5 hover:bg-white/[0.03] transition-colors text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-300"
                >
                  {/* P21: the count moves under the type when both no longer fit on one line */}
                  {collapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  )}
                  <span className={`text-xs font-semibold uppercase tracking-widest ${TYPE_ACCENT[clubType]}`}>
                    {type}
                  </span>
                  <span className="text-xs text-slate-400 ml-0.5">
                    {typeClubs.length} · {groupTracked} tracked
                  </span>
                </button>

                {/* Club rows */}
                {!collapsed && (
                  <div id={`bag-group-${type}`} className="px-0 min-[256px]:px-2 pb-2">
                    {typeClubs.map((club) => (
                      <ClubRow
                        key={club.id}
                        club={club}
                        stat={telemetry[club.id]}
                        onEdit={onEditClub ? () => onEditClub(club.id) : undefined}
                        onRemove={onRemoveClub ? () => onRemoveClub(club.id) : undefined}
                        onFitting={onGetFitting ? () => onGetFitting(club.id) : undefined}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Footer summary */}
      {totalClubs > 0 && trackedCount > 0 && (() => {
        const tracked = clubs.filter((c) => telemetry[c.id]);
        const speeds = tracked.map((c) => telemetry[c.id]?.swing_speed_mph).filter((s): s is number => s != null);
        const avgSpeed = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null;

        return (
          <div className="border-t border-white/10 px-3 min-[256px]:px-5 py-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-white/[0.02]">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              <span>Bag avg swing speed</span>
            </div>
            <span className="text-sm font-semibold text-white tabular-nums">
              {avgSpeed != null ? `${avgSpeed.toFixed(1)} mph` : '—'}
            </span>
          </div>
        );
      })()}
    </div>
  );
}
