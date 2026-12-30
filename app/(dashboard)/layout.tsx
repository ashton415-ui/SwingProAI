import { createClient, getServerSession } from "@/utils/supabase/server";
import { sessionLineageId } from "@/utils/supabase/session-cookie-layout";
import { redirect } from "next/navigation";
import Link from "next/link";
import { LogOut, CreditCard, Zap } from "lucide-react";
import {
  getSectionsForRole,
  shouldShowUpgradeCallout,
  UPGRADE_CALLOUT,
  PLAN_AND_BILLING,
  SIGN_OUT,
} from "@/components/navigation/dashboard-navigation";
import MobileDashboardNavigation from "@/components/navigation/MobileDashboardNavigation";
import EndSessionForm from "@/components/navigation/EndSessionForm";
import SessionKeeper from "@/components/navigation/SessionKeeper";
import RenderedSessionBoundary from "@/components/navigation/RenderedSessionBoundary";
import { CHECKOUT_AVAILABLE } from "@/lib/billing/checkout-availability";

export const dynamic = "force-dynamic";

// AG-WEB-READY-10-P18: a name value that shows nothing — empty, whitespace, or only characters that are never drawn
// (Unicode default-ignorable and format characters such as zero-width spaces and joiners, and the fillers drawn as empty
// space), as lib/coach-roster.ts treats a shown name. Constructor form: the TypeScript target predates regex-literal flags.
const NOTHING_SHOWN = new RegExp("^[\\s\\p{Default_Ignorable_Code_Point}\\p{Cf}\\u115f\\u1160\\u2800\\u3164\\uffa0]*$", "u");

/** A verified name value as the account label shows it: trimmed, or "" when it would show nothing. */
function accountLabelText(value: unknown): string {
  return typeof value !== "string" || NOTHING_SHOWN.test(value) ? "" : value.trim();
}

/**
 * P23: one read of the account's own row. Only a row the read actually returned counts: no row, a query error (the client
 * also reports a failed request this way) or a read that throws gives null, so the badge claims no plan. Next.js control
 * flow that escapes the read (an error carrying a string digest, such as a redirect) is rethrown unchanged.
 */
async function readOwnRow<Response extends { data: unknown; error: unknown }>(
  read: () => PromiseLike<Response>,
): Promise<NonNullable<Response["data"]> | null> {
  try {
    const { data, error } = await read();
    return !error && data !== null && typeof data === "object" ? data : null;
  } catch (failure) {
    if (typeof (failure as { digest?: unknown } | null)?.digest === "string") throw failure;
    return null;
  }
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const user = session.user;
  // The session lineage this page is rendered for (a digest of its Auth session id, never a token): End Session ends
  // only that sign-in, never a newer one in the same browser (components/navigation/EndSessionForm.tsx).
  const endSessionLineage = await sessionLineageId(session.access_token);
  const supabase = await createClient();

  const profile = await readOwnRow(() =>
    supabase
      .from("users")
      .select("full_name, display_name, subscription_status, subscription_tier, role")
      .eq("id", user.id)
      .single(),
  );

  const role = profile?.role ?? "golfer";
  const isActive = profile?.subscription_status === "active" || profile?.subscription_status === "trialing";
  const tier = profile?.subscription_tier ?? "none";
  // P23: the badge claims a plan only from a returned row; a canceled golfer's stored paid tier has ended
  const planKnown = profile !== null;
  const planEnded = profile?.subscription_status === "canceled" && tier !== "none";

  const tierLabel: Record<string, string> = {
    par: "Par", birdie: "Birdie", eagle: "Eagle",
    coach_starter: "Coach", coach_pro: "Coach Pro", none: "Free",
  };

  const roleBadgeColor =
    role === "admin" ? "bg-red-500/10 border-red-500/30 text-red-400" :
    role === "coach" ? "bg-blue-500/10 border-blue-500/30 text-blue-400" :
    isActive ? "bg-golf-green/10 border-golf-green/30 text-golf-green" :
    "bg-white/5 border-white/10 text-gray-400";

  const roleBadgeLabel =
    !planKnown ? "Unknown" :
    role === "admin" ? "Admin" :
    role === "coach" ? tierLabel[tier] :
    planEnded ? "Ended" :
    tierLabel[tier];
  // P18: the account label is the first NONBLANK verified value — the profile's display name, then its full name, then
  // the verified session's email — so a blank display name never hides a valid full name or email (the phone header
  // drops a blank label, and the sidebar showed an empty line). Nothing at all: "" (the header then shows the badge only).
  const displayName = [profile?.display_name, profile?.full_name, user.email].map(accountLabelText).find((label) => label !== "") ?? "";
  // ENT-1D: no "Upgrade Plan" call to action while new memberships are paused;
  // Plan & Billing stays, and the plans page explains the pause.
  const showUpgradeCallout = CHECKOUT_AVAILABLE && shouldShowUpgradeCallout(role, isActive);
  // P23: no upgrade offer when the account's own row could not be read (its plan may already be paid)
  const offerUpgrade = planKnown && showUpgradeCallout;
  const sections = getSectionsForRole(role);

  return (
    <div className="flex min-h-screen bg-golf-dark">
      {/* The browser keeps the session current (the server never refreshes it) */}
      <SessionKeeper />
      {/* F1: the whole account-bearing shell (sidebar, phone/tablet navigation and the page) belongs to the account and
          session lineage this layout was rendered for; when this browser's sign-in is confirmed to no longer be that one,
          the boundary removes it and shows fixed guidance (components/navigation/RenderedSessionBoundary.tsx). */}
      <RenderedSessionBoundary ownerId={user.id} lineage={endSessionLineage}>
      {/* Desktop sidebar — visible only at lg (>=1024px) and wider */}
      <aside className="hidden lg:flex w-64 bg-golf-header border-r border-white/5 flex-col fixed h-full overflow-y-auto">
        {/* Logo */}
        <div className="px-6 py-7 border-b border-white/5">
          <Link href="/" className="flex items-center gap-3 min-h-11">
            <div className="w-9 h-9 bg-golf-green/5 border border-golf-green/20 rounded-xl overflow-hidden shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/swingproai_logo.png" alt="SwingProAI" className="w-full h-full object-contain" />
            </div>
            <span className="text-white font-black italic tracking-tighter uppercase text-lg leading-none">
              Swing<span className="text-golf-green">Pro</span>AI
            </span>
          </Link>
          <div className="mt-4 flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500 truncate">
              {displayName}
            </p>
            <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border shrink-0 ${roleBadgeColor}`}>
              {roleBadgeLabel}
            </span>
          </div>
        </div>

        {/* Nav sections — golfer / coach / admin, shared model */}
        {sections.map((section) => (
          <nav key={section.id} className="p-4 space-y-1 border-b border-white/5">
            {(section.id !== "golfer" || role === "admin") && (
              <p className="text-[9px] font-black uppercase tracking-widest text-gray-700 px-3 pb-1">{section.title}</p>
            )}
            {section.items.map((item) => (
              <NavLink key={item.href} href={item.href} icon={<item.icon size={16} />} label={item.label} />
            ))}
          </nav>
        ))}

        {/* Upgrade — golfer only, no active sub */}
        {offerUpgrade && (
          <div className="px-4 pt-3">
            <Link href={UPGRADE_CALLOUT.href}
              className="flex items-center gap-3 px-3 py-2.5 min-h-11 rounded-2xl text-golf-green font-black uppercase tracking-widest text-[10px] bg-golf-green/10 border border-golf-green/20 hover:bg-golf-green/15 transition-colors">
              <CreditCard size={14} />{UPGRADE_CALLOUT.label}
            </Link>
          </div>
        )}

        {/* Plan & Billing — every role, so subscribers keep a way to Manage billing */}
        <nav className="p-4 mt-auto">
          <NavLink href={PLAN_AND_BILLING.href} icon={<CreditCard size={16} />} label={PLAN_AND_BILLING.label} />
        </nav>

        {/* Sign out */}
        <div className="p-4 border-t border-white/5">
          <EndSessionForm
            expectedUserId={user.id}
            expectedSession={endSessionLineage}
            className="flex items-center gap-3 px-3 py-2.5 w-full min-h-11 rounded-2xl text-gray-600 hover:text-white hover:bg-white/5 transition-colors text-[10px] font-black uppercase tracking-widest">
            <LogOut size={14} />{SIGN_OUT.label}
          </EndSessionForm>
          <div className="flex items-center gap-2 px-3 mt-4">
            <Zap size={9} className="text-golf-green" fill="currentColor" />
            <p className="text-[9px] font-bold uppercase tracking-[0.15em] text-gray-700">AI-Integrated Analysis</p>
          </div>
        </div>
      </aside>

      {/* Phone + tablet navigation — hides itself at lg (>=1024px) */}
      <MobileDashboardNavigation
        role={role}
        displayName={displayName}
        roleLabel={roleBadgeLabel}
        roleBadgeClassName={roleBadgeColor}
        showUpgradeCallout={offerUpgrade}
        userId={user.id}
        endSessionLineage={endSessionLineage}
      />

      {/* The offsets match the navigation's bars (MobileDashboardNavigation): the top bar is 3.5rem from 220px and 6rem below
          (two rows), the phone tab bar 4rem from 256px and 5.5rem below (3 + 2 tabs), each plus its safe-area inset. On short
          phone screens the top bar scrolls with the page instead of staying fixed; it still occupies the same space at the
          top, so these offsets are the same in both modes. */}
      <main
        className="flex-1 min-w-0 min-h-screen [--shell-header:6rem] min-[220px]:[--shell-header:3.5rem] [--shell-nav:5.5rem] min-[256px]:[--shell-nav:4rem] pt-[calc(var(--shell-header)+env(safe-area-inset-top))] pb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))] md:ml-16 md:pb-[env(safe-area-inset-bottom)] lg:ml-64 lg:pt-0 lg:pb-0"
      >
        {/* A3: the pages below send their requests only as the account this layout was rendered for (no token); the
            boundary above provides that account (RenderedSessionProvider) */}
        {children}
      </main>
      </RenderedSessionBoundary>
    </div>
  );
}

function NavLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <Link href={href}
      className="flex items-center gap-3 px-3 py-2.5 min-h-11 rounded-2xl text-gray-500 hover:text-white hover:bg-white/5 transition-colors text-[10px] font-black uppercase tracking-widest">
      <span className="text-golf-green">{icon}</span>
      {label}
    </Link>
  );
}
