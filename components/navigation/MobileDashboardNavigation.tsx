"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Menu, X, LogOut, CreditCard, Zap } from "lucide-react";
import {
  getBottomTabItems,
  getEffectiveNavItems,
  UPGRADE_CALLOUT,
  PLAN_AND_BILLING,
  SIGN_OUT,
} from "./dashboard-navigation";
import EndSessionForm from "./EndSessionForm";

interface MobileDashboardNavigationProps {
  role: string;
  displayName: string;
  roleLabel: string;
  roleBadgeClassName: string;
  showUpgradeCallout: boolean;
  /** the verified user id this page was rendered for (End Session's account check) */
  userId: string;
  /** the session lineage this page was rendered for (End Session's lineage check; never a token) */
  endSessionLineage: string | null;
}

/** the controls Tab moves between inside the open drawer */
const DRAWER_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** an element that is laid out and visible (a control hidden at this width has no boxes) */
function isShown(el: HTMLElement): boolean {
  return el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
}

/** visible keyboard focus, drawn inside the control so no bar, viewport edge or scrolling drawer can cut it off */
const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-golf-green";

/** forced-colors mode (high contrast) paints the current page's green text and tint in the same system colours as every other
 *  item, so there the current page also gets a mark of its own. Borders and underlines stay visible in that mode (the box size
 *  is unchanged: borders are inside the box). */
const CURRENT_TAB_FORCED = "forced-colors:aria-[current=page]:border-t-2";
const CURRENT_RAIL_FORCED = "forced-colors:aria-[current=page]:border-2";
const CURRENT_DRAWER_FORCED = "forced-colors:aria-[current=page]:underline";

/** P21: in ordinary colours the current page is not told by colour alone either. The phone tab has a short bar along its top
 *  edge, the rail icon a bar at the rail's left edge (a mark beside the icon, never a box like the focus ring) and the drawer
 *  link an underline. The bars are drawn by a pseudo-element and the underline is a text decoration, so no control changes size
 *  or position. The tab's bar is 4px tall, so 2px of it still shows below the 2px inset focus ring when the current tab has focus.
 *  In forced-colors mode (where backgrounds are replaced) both bars are painted in the system text colour as well, alongside the
 *  marks above, so there too the current page differs from a focused one by more than the ring's box. Below 256px the tabs
 *  wrap into two rows (Progress, Analyze and Bag above the fourth tab and More); a tab of the lower row draws its bar along its
 *  bottom edge instead, the bar's outer edge, so the mark never lies on the edge it shares with the tab above it. */
const CURRENT_TAB_CUE = "before:absolute before:top-0 before:inset-x-2 before:h-1 before:rounded-b-full before:bg-golf-green forced-colors:before:forced-color-adjust-none forced-colors:before:bg-[color:CanvasText]";
const CURRENT_TAB_CUE_LOWER_ROW = "max-[255.98px]:before:top-auto max-[255.98px]:before:bottom-0 max-[255.98px]:before:rounded-b-none max-[255.98px]:before:rounded-t-full";
const CURRENT_RAIL_CUE = "before:absolute before:-left-2 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-full before:bg-golf-green forced-colors:before:forced-color-adjust-none forced-colors:before:bg-[color:CanvasText]";
const CURRENT_DRAWER_CUE = "underline decoration-2 underline-offset-4";

/** P21: whether a drawer link's activation closes the drawer where it is instead of navigating: an ordinary activation (a tap, a
 *  primary-button click or Enter, none modified) of a link opened in this tab, not a download, whose URL is exactly the page
 *  already shown (the same path, query and fragment). Such a navigation would change nothing and leave the drawer open; a
 *  modified click (a new tab or window), another target, a download and every other URL are left to the link. */
export function closesInPlace(
  event: { defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
  link: { href: string; target: string; hasAttribute(name: string): boolean },
  currentHref: string,
): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return false;
  return link.href === currentHref;
}

/** runs as part of the commit that shows its values, before any of that commit's passive clean-ups (on the server there is no
 *  commit, so the ordinary effect is used there) */
const useCommitPhaseEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** the inline properties the open drawer holds on the root (the page's scroller) and on body, put back exactly on release:
 *  longhands, so a value set on one axis survives, each with its own priority */
const HELD_ROOT = ["overflow-x", "overflow-y", "overscroll-behavior-y", "scrollbar-gutter"] as const;
const HELD_BODY = ["overflow-x", "overflow-y"] as const;
type Kept = readonly (readonly [name: string, value: string, priority: string])[];
function keep(el: HTMLElement, names: readonly string[]): Kept {
  return names.map((name) => [name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)] as const);
}
function putBack(el: HTMLElement, kept: Kept) {
  for (const [name, value, priority] of kept) {
    if (value) el.style.setProperty(name, value, priority);
    else el.style.removeProperty(name);
  }
}

/**
 * Phone (<768px) and tablet (768px–1023px) navigation for the authenticated
 * dashboard shell. Renders nothing structurally different at >=1024px — the
 * whole component is wrapped in `lg:hidden` so the existing desktop sidebar
 * in app/(dashboard)/layout.tsx remains the sole navigation surface there.
 *
 * All props are plain serializable values (strings/booleans) — no React
 * nodes or functions cross the server->client boundary from the layout.
 *
 * Sizes (the layout's <main> offsets use the same values):
 * - top bar: 3.5rem plus the top safe-area inset from 220px; below 220px the account label and badge take a second row (6rem).
 * - phone tab bar: one row of five 64px-tall tabs from 256px (4rem), the widest role label measured to fit from about 252px
 *   with the tighter letter-spacing used below 320px; below 256px a 3 + 2 grid of 44px-tall tabs (5.5rem). The bottom
 *   safe-area inset is added beneath the tabs. The tab bar stays fixed at the bottom at every phone size.
 * - short phone screens (under 460px tall: landscape phones and zoomed views, where the narrowest layout's two bars would take
 *   more than 40% of the height): the top bar scrolls with the page instead of staying fixed. It keeps its place at the top
 *   of the page, so the content offsets do not change, and the menu stays one tap away as More in the fixed tab bar.
 */
export default function MobileDashboardNavigation({
  role,
  displayName,
  roleLabel,
  roleBadgeClassName,
  showUpgradeCallout,
  userId,
  endSessionLineage,
}: MobileDashboardNavigationProps) {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const pathname = usePathname();
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const headerMenuRef = useRef<HTMLButtonElement>(null);
  const railMenuRef = useRef<HTMLButtonElement>(null);
  /** the control that opened the drawer; focus returns to it when the drawer closes */
  const openerRef = useRef<HTMLElement | null>(null);
  /** set when the golfer closes the drawer where it is (the close control, the backdrop or Escape): the page then returns to the
   *  position it was opened over. A route change, widening to the desktop layout or the end of the account view never sets it. */
  const closedInPlaceRef = useRef(false);
  /** the route and account currently shown, read when the page lock is released (recorded in the commit that shows them, so a
   *  release in that same commit already sees them) */
  const shownRef = useRef({ pathname, userId });

  const bottomTabItems = getBottomTabItems(role);
  const allItems = getEffectiveNavItems(role);

  function openDrawer(event: ReactMouseEvent<HTMLElement>) {
    openerRef.current = event.currentTarget;
    setIsDrawerOpen(true);
  }

  function closeDrawerInPlace() {
    closedInPlaceRef.current = true;
    setIsDrawerOpen(false);
  }

  /** P21: a drawer link activated for the page already shown closes the drawer where it is (see closesInPlace) */
  function closeOnSamePage(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!closesInPlace(event, event.currentTarget, window.location.href)) return;
    event.preventDefault();
    closeDrawerInPlace();
  }

  useCommitPhaseEffect(() => {
    shownRef.current = { pathname, userId };
  }, [pathname, userId]);

  // The user has navigated to a new route — the drawer (if open) should
  // never linger over the page it was opened from.
  useEffect(() => {
    setIsDrawerOpen(false);
  }, [pathname]);

  // Focus moves into the drawer when it opens and back to the control that opened it when it closes (by Escape, the close
  // control, the backdrop or a route change). A control no longer shown at the current width hands focus to the menu control
  // that is (both menu controls stay mounted while the drawer is open; only their visibility changes with the width). At 1024px
  // and wider neither is shown, so focus goes to the desktop sidebar's first control instead of being dropped. When the
  // account view ends, the drawer leaves the page with its openers and the sidebar, none of them is shown and nothing is focused.
  useEffect(() => {
    if (!isDrawerOpen) return;
    const menus = [headerMenuRef.current, railMenuRef.current];
    closeButtonRef.current?.focus();
    return () => {
      const opener = openerRef.current;
      openerRef.current = null;
      const shown = (el: HTMLElement | null): el is HTMLElement => !!el && isShown(el);
      const target = [opener, ...menus].find(shown) ?? Array.from(document.querySelectorAll<HTMLElement>("aside a[href], aside button")).find(shown);
      target?.focus();
    };
  }, [isDrawerOpen]);

  // Escape closes the drawer; Tab and Shift+Tab stay among the drawer's controls while it is open.
  useEffect(() => {
    if (!isDrawerOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        closedInPlaceRef.current = true;
        setIsDrawerOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const drawer = drawerRef.current;
      if (!drawer) return;
      const controls = Array.from(drawer.querySelectorAll<HTMLElement>(DRAWER_FOCUSABLE)).filter(isShown);
      if (controls.length === 0) return;
      const first = controls[0]!;
      const last = controls[controls.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && drawer.contains(active);
      if (e.shiftKey ? !inside || active === first : !inside || active === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDrawerOpen]);

  // At 1024px and wider this navigation is not shown (the desktop sidebar is), so an open drawer closes rather than staying as
  // an unseen overlay that keeps the page from scrolling.
  useEffect(() => {
    if (!isDrawerOpen) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    function onChange() {
      if (desktop.matches) setIsDrawerOpen(false);
    }
    onChange();
    // older Safari and WebViews have only the original listener methods
    if (typeof desktop.addEventListener === "function") {
      desktop.addEventListener("change", onChange);
      return () => desktop.removeEventListener("change", onChange);
    }
    desktop.addListener(onChange);
    return () => desktop.removeListener(onChange);
  }, [isDrawerOpen]);

  // The page stays where it is behind the open drawer. It scrolls on the root element (document.scrollingElement, <html>), not
  // on <body>, so both are held: a wheel, touch or keyboard scroll over the backdrop, or past either end of the drawer (which
  // scrolls on its own and does not chain), leaves the page in place, and a downward drag over the backdrop at the top of the
  // page does not pull to refresh it. A root that shows a classic scrollbar keeps its gutter, so nothing shifts sideways. On
  // release the inline values that were there before are put back exactly. After a close in place the page is back at the
  // position it was opened over, at once (never animated past other records); a new route, a new account or a different width
  // (where that position would point at other content) keeps the position the browser gives it.
  useEffect(() => {
    if (!isDrawerOpen) return;
    const before = {
      rootStyle: document.documentElement.getAttribute("style"),
      bodyStyle: document.body.getAttribute("style"),
      root: keep(document.documentElement, HELD_ROOT),
      body: keep(document.body, HELD_BODY),
      x: window.scrollX,
      y: window.scrollY,
      width: window.innerWidth,
      shown: shownRef.current,
    };
    closedInPlaceRef.current = false;
    if (window.innerWidth > document.documentElement.clientWidth) document.documentElement.style.scrollbarGutter = "stable";
    document.documentElement.style.overflow = "hidden";
    document.documentElement.style.overscrollBehaviorY = "none";
    document.body.style.overflow = "hidden";
    return () => {
      putBack(document.documentElement, before.root);
      putBack(document.body, before.body);
      // an element that had no style attribute is left without one, not with an empty one
      if (before.rootStyle === null && document.documentElement.getAttribute("style") === "") document.documentElement.removeAttribute("style");
      if (before.bodyStyle === null && document.body.getAttribute("style") === "") document.body.removeAttribute("style");
      const inPlace = closedInPlaceRef.current;
      closedInPlaceRef.current = false;
      const now = shownRef.current;
      const samePage = now.pathname === before.shown.pathname && now.userId === before.shown.userId && window.innerWidth === before.width;
      if (inPlace && samePage && (window.scrollX !== before.x || window.scrollY !== before.y)) {
        window.scrollTo({ left: before.x, top: before.y, behavior: "instant" });
      }
    };
  }, [isDrawerOpen]);

  return (
    <div className="lg:hidden">
      {/* ── Top bar (phone + tablet) ── on short phone screens it is placed at the top of the page (absolute) and scrolls away */}
      <header className="fixed max-md:[@media(max-height:459px)]:absolute top-0 inset-x-0 z-40 flex flex-wrap min-[220px]:flex-nowrap content-center items-center justify-between gap-x-3 gap-y-1 bg-golf-header border-b border-white/5 px-4 pt-[env(safe-area-inset-top)] h-[calc(6rem+env(safe-area-inset-top))] min-[220px]:h-[calc(3.5rem+env(safe-area-inset-top))]">
        <Link href="/" className="flex items-center gap-2 min-w-0 min-h-11">
          {/* below 320px the logo alone is the brand link; its right margin keeps the link a 44px target with the logo
              lined up with the account label below it */}
          <div className="w-8 h-8 mr-3 min-[320px]:mr-0 bg-golf-green/5 border border-golf-green/20 rounded-lg overflow-hidden shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/swingproai_logo.png" alt="SwingProAI" className="w-full h-full object-contain" />
          </div>
          {/* The full wordmark from 320px (below that it cannot fit beside the account and the menu; the logo's alt text
              names the link). pr-1: the italic wordmark leans past its box, and truncate's overflow clipping otherwise
              cuts the final letter. */}
          <span className="hidden min-[320px]:block text-white font-black italic tracking-tighter uppercase text-sm leading-none truncate pr-1">
            Swing<span className="text-golf-green">Pro</span>AI
          </span>
        </Link>

        {/* flex-1 (zero basis): this group takes only the room the brand link leaves, so a long account label never
            squeezes the wordmark. Its 8.25rem floor (the widest badge, "Coach Pro", beside the 44px menu control) fits beside
            the brand from 220px. Below 220px the group's box is dropped (contents): the menu control stays on the first row
            with the brand and the label with its badge takes the whole second row. */}
        <div className="contents min-[220px]:flex flex-1 items-center justify-end gap-2 min-w-[8.25rem]">
          {/* The signed-in account, shown with the menu closed at every width below lg: the layout's verified label
              (display name, else full name, else the account's email) above the plan/role badge. A long label is
              truncated visually; its full text stays in the accessibility tree. A blank label is not shown. */}
          <div className="order-last basis-full min-[220px]:order-none min-[220px]:basis-auto flex flex-col items-start min-[220px]:items-end gap-0.5 min-w-0 max-w-[16rem]">
            {typeof displayName === "string" && displayName.trim() !== "" && (
              <p className="max-w-full truncate text-[11px] font-semibold leading-4 text-gray-200">
                <span className="sr-only">Signed in as </span>
                {displayName}
              </p>
            )}
            <span
              className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border shrink-0 ${roleBadgeClassName}`}
            >
              {roleLabel}
            </span>
          </div>
          <button
            ref={headerMenuRef}
            type="button"
            onClick={openDrawer}
            aria-expanded={isDrawerOpen}
            aria-controls="mobile-nav-drawer"
            aria-label="Open navigation menu"
            className={`flex items-center justify-center w-11 h-11 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-colors shrink-0 ${FOCUS_RING}`}
          >
            <Menu size={20} />
          </button>
        </div>
      </header>

      {/* ── Phone bottom-tab bar — hidden at tablet width and above ──
          The home-indicator inset is added beneath the tabs, never taken out of the height the tabs need. The bar's height
          is exactly its tabs plus that inset (its top line is an inset shadow, not a border; in forced-colors mode, where
          shadows are not drawn, an outline that takes no space draws it), matching <main>'s offset. */}
      <nav
        aria-label="Primary"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-golf-header shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] forced-colors:outline forced-colors:outline-1 grid grid-cols-6 min-[256px]:flex items-stretch pb-[env(safe-area-inset-bottom)]"
      >
        {bottomTabItems.map((item, index) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              className={`${index < 3 ? "col-span-2" : "col-span-3"} relative flex-1 flex flex-col items-center justify-center gap-1 min-w-[44px] min-h-11 min-[256px]:min-h-16 text-[8px] font-black uppercase tracking-wide min-[320px]:tracking-widest transition-colors ${FOCUS_RING} ${CURRENT_TAB_FORCED} ${
                active ? `text-golf-green ${index < 3 ? "" : CURRENT_TAB_CUE_LOWER_ROW} ${CURRENT_TAB_CUE}` : "text-gray-400 hover:text-white"
              }`}
            >
              <Icon size={18} />
              <span className="truncate max-w-full px-0 min-[320px]:px-1">{item.tabLabel ?? item.label}</span>
            </Link>
          );
        })}
        {/* The accessible name starts with the visible word, so "More" works by voice; the rest keeps the purpose and tells it
            apart from the icon-only menu controls in the header and the tablet rail. */}
        <button
          type="button"
          onClick={openDrawer}
          aria-expanded={isDrawerOpen}
          aria-controls="mobile-nav-drawer"
          aria-label="More, open full navigation menu"
          className={`col-span-3 flex-1 flex flex-col items-center justify-center gap-1 min-w-[44px] min-h-11 min-[256px]:min-h-16 text-[8px] font-black uppercase tracking-wide min-[320px]:tracking-widest text-gray-400 hover:text-white transition-colors ${FOCUS_RING}`}
        >
          <Menu size={18} />
          <span>More</span>
        </button>
      </nav>

      {/* ── Tablet icon rail — 768px through 1023px only ── */}
      <nav
        aria-label="Primary"
        className="hidden md:flex lg:hidden fixed left-0 top-[calc(3.5rem+env(safe-area-inset-top))] bottom-0 z-30 w-16 bg-golf-header border-r border-white/5 flex-col items-center pt-4 pb-4 gap-2"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {bottomTabItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              className={`relative flex items-center justify-center w-11 h-11 rounded-xl transition-colors ${FOCUS_RING} ${CURRENT_RAIL_FORCED} ${
                active ? `text-golf-green bg-golf-green/10 ${CURRENT_RAIL_CUE}` : "text-gray-400 hover:text-white hover:bg-white/5"
              }`}
            >
              <Icon size={20} />
            </Link>
          );
        })}
        <button
          ref={railMenuRef}
          type="button"
          onClick={openDrawer}
          aria-expanded={isDrawerOpen}
          aria-controls="mobile-nav-drawer"
          aria-label="Open full navigation menu"
          className={`flex items-center justify-center w-11 h-11 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-colors mt-auto ${FOCUS_RING}`}
        >
          <Menu size={20} />
        </button>
      </nav>

      {/* ── Complete overflow drawer — every authorized navigation item ──
          It scrolls on its own, so every control (Plan & Billing and End Session included) is reachable at any zoom, and a
          scroll that reaches either end stays inside it (overscroll-contain); below 220px its spacing narrows so each label
          fits whole. */}
      {isDrawerOpen && (
        <>
          <div
            role="presentation"
            onClick={closeDrawerInPlace}
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm"
          />
          <div
            ref={drawerRef}
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Full navigation menu"
            className="fixed inset-y-0 right-0 z-50 w-[85vw] max-w-sm bg-golf-header border-l border-white/5 flex flex-col overflow-y-auto overscroll-contain"
            style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
          >
            <div className="flex items-center justify-between gap-2 px-3 min-[220px]:px-5 py-4 border-b border-white/5">
              <p className="min-w-0 text-[10px] font-black uppercase tracking-widest text-gray-400 truncate">{displayName}</p>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={closeDrawerInPlace}
                aria-label="Close navigation menu"
                className={`flex items-center justify-center w-11 h-11 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-colors shrink-0 ${FOCUS_RING}`}
              >
                <X size={20} />
              </button>
            </div>

            <nav aria-label="Full" className="flex-1 p-2 min-[220px]:p-4 space-y-1">
              {allItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={closeOnSamePage}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2 min-[220px]:gap-3 px-2 min-[220px]:px-3 py-3 rounded-2xl min-h-[44px] text-[10px] font-black uppercase tracking-widest transition-colors ${FOCUS_RING} ${CURRENT_DRAWER_FORCED} ${
                      active ? `text-golf-green bg-golf-green/10 ${CURRENT_DRAWER_CUE}` : "text-gray-400 hover:text-white hover:bg-white/5"
                    }`}
                  >
                    <span className="text-golf-green shrink-0">
                      <Icon size={16} />
                    </span>
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            {showUpgradeCallout && (
              <div className="px-2 min-[220px]:px-4 pt-2">
                <Link
                  href={UPGRADE_CALLOUT.href}
                  onClick={closeOnSamePage}
                  className={`flex items-center gap-2 min-[220px]:gap-3 px-2 min-[220px]:px-3 py-3 min-h-[44px] rounded-2xl text-golf-green font-black uppercase tracking-widest text-[10px] bg-golf-green/10 border border-golf-green/20 hover:bg-golf-green/15 transition-colors ${FOCUS_RING}`}
                >
                  <CreditCard size={14} className="shrink-0" />
                  {UPGRADE_CALLOUT.label}
                </Link>
              </div>
            )}

            {/* Plan & Billing — every role, matching the desktop sidebar */}
            <div className="px-2 min-[220px]:px-4 pt-2 mt-auto">
              <Link
                href={PLAN_AND_BILLING.href}
                aria-current={pathname === PLAN_AND_BILLING.href ? "page" : undefined}
                onClick={closeOnSamePage}
                className={`flex items-center gap-2 min-[220px]:gap-3 px-2 min-[220px]:px-3 py-3 rounded-2xl min-h-[44px] text-[10px] font-black uppercase tracking-widest transition-colors ${FOCUS_RING} ${CURRENT_DRAWER_FORCED} ${
                  pathname === PLAN_AND_BILLING.href ? `text-golf-green bg-golf-green/10 ${CURRENT_DRAWER_CUE}` : "text-gray-400 hover:text-white hover:bg-white/5"
                }`}
              >
                <span className="text-golf-green shrink-0">
                  <CreditCard size={16} />
                </span>
                {PLAN_AND_BILLING.label}
              </Link>
            </div>

            <div className="p-2 min-[220px]:p-4 border-t border-white/5">
              <EndSessionForm
                expectedUserId={userId}
                expectedSession={endSessionLineage}
                className={`flex items-center gap-2 min-[220px]:gap-3 px-2 min-[220px]:px-3 py-3 w-full min-h-[44px] rounded-2xl text-left text-gray-400 hover:text-white hover:bg-white/5 transition-colors text-[10px] font-black uppercase tracking-widest ${FOCUS_RING}`}
              >
                <LogOut size={14} className="shrink-0" />
                {SIGN_OUT.label}
              </EndSessionForm>
              <div className="flex items-center gap-2 px-1 min-[220px]:px-3 mt-4">
                <Zap size={9} className="text-golf-green shrink-0" fill="currentColor" />
                <p className="text-[9px] font-bold uppercase tracking-[0.15em] text-gray-400">AI-Integrated Analysis</p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
