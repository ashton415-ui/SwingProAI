import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

/** Reads a repo-relative source file, normalized to LF so checks don't
 *  depend on whether this checkout has CRLF or LF line endings. */
function readSource(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n");
}

// Independently transcribed — not read from any page file or shared
// constant — so a regression in the actual pages is caught here rather
// than only self-confirmed against its own source.
// AG-WEB-READY-10-P13: /coach/golfers no longer renders a table (its roster is a wrapping list, asserted separately below), so
// it left this table set.
const TABLE_PAGES: { route: string; file: string; minWidth: string; hasEmptyState: boolean; emptyStateText: string }[] = [
  { route: "/admin/users", file: "app/(dashboard)/admin/users/page.tsx", minWidth: "min-w-[760px]", hasEmptyState: false, emptyStateText: "" },
  { route: "/admin/coaches", file: "app/(dashboard)/admin/coaches/page.tsx", minWidth: "min-w-[680px]", hasEmptyState: true, emptyStateText: "No coaches yet" },
  { route: "/admin/swings", file: "app/(dashboard)/admin/swings/page.tsx", minWidth: "min-w-[760px]", hasEmptyState: true, emptyStateText: "No videos yet" },
  // RW3-S1: Progress Hub keeps the full desktop table at md+ and pairs it with a
  // dedicated phone renderer (asserted separately below).
  { route: "/dashboard", file: "app/(dashboard)/dashboard/page.tsx", minWidth: "min-w-[800px]", hasEmptyState: true, emptyStateText: "Telemetry Array Empty" },
];

/**
 * Minimal balanced-JSX scanner. Given source text and the index of a
 * `<table` occurrence, walks *backward* through the preceding sibling/
 * ancestor `<div className="...">` open-tags to find:
 *  - the nearest wrapper (the intended scroll wrapper), and
 *  - the outer rounded card wrapper (2 levels up in the known page shape).
 *
 * This intentionally does not use a full HTML/JSX parser (none is a
 * project dependency) — instead it extracts every `<div className="...">`
 * tag that appears before the `<table`, in document order, and returns
 * their className strings innermost-first. For the known, flat structure
 * of these four pages (card > [empty-state ternary] > scroll-wrapper >
 * table), the two innermost preceding div tags are exactly the scroll
 * wrapper and the outer card, respectively.
 */
function precedingDivClassNames(source: string, tableIndex: number): string[] {
  const before = source.slice(0, tableIndex);
  const divTagPattern = /<div className="([^"]*)"/g;
  const classNames: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = divTagPattern.exec(before)) !== null) {
    classNames.push(match[1]);
  }
  // innermost (closest to <table) first
  return classNames.reverse();
}

function findSingleTableIndex(source: string): number {
  const pattern = /<table\b/g;
  const indices: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    indices.push(match.index);
  }
  expect(indices.length, `expected exactly one <table in source, found ${indices.length}`).toBe(1);
  return indices[0];
}

describe("responsive page content — table scroll wrappers", () => {
  it.each(TABLE_PAGES)("$route ($file) exists on disk", ({ file }) => {
    expect(existsSync(path.join(repoRoot, file)), `missing file: ${file}`).toBe(true);
  });

  it.each(TABLE_PAGES)("$route contains exactly one live <table element", ({ file }) => {
    const source = readSource(file);
    findSingleTableIndex(source); // throws/asserts internally if not exactly one
  });

  it.each(TABLE_PAGES)("$route table retains w-full and text-left", ({ file }) => {
    const source = readSource(file);
    const tableIdx = findSingleTableIndex(source);
    const tableTagMatch = source.slice(tableIdx).match(/^<table[\s\S]*?>/);
    expect(tableTagMatch, `${file}: could not isolate the <table ...> opening tag`).not.toBeNull();
    const classMatch = tableTagMatch![0].match(/className="([^"]*)"/);
    expect(classMatch, `${file}: <table> has no className`).not.toBeNull();
    const tokens = classMatch![1].split(/\s+/).filter(Boolean);
    expect(tokens, `${file}: <table> missing w-full`).toContain("w-full");
    expect(tokens, `${file}: <table> missing text-left`).toContain("text-left");
  });

  it.each(TABLE_PAGES)("$route table contains its independently expected min-width token", ({ file, minWidth }) => {
    const source = readSource(file);
    const tableIdx = findSingleTableIndex(source);
    const tableTagMatch = source.slice(tableIdx).match(/^<table[\s\S]*?>/);
    expect(tableTagMatch, `${file}: could not isolate the <table ...> opening tag`).not.toBeNull();
    const classMatch = tableTagMatch![0].match(/className="([^"]*)"/);
    const tokens = classMatch![1].split(/\s+/).filter(Boolean);
    expect(tokens, `${file}: expected table min-width token "${minWidth}"`).toContain(minWidth);
  });

  it.each(TABLE_PAGES)("$route table is enclosed by an immediate wrapper with overflow-x-auto and w-full", ({ file }) => {
    const source = readSource(file);
    const tableIdx = findSingleTableIndex(source);
    const precedingDivs = precedingDivClassNames(source, tableIdx);
    expect(precedingDivs.length, `${file}: expected at least one <div> wrapping the table`).toBeGreaterThan(0);

    const innermost = precedingDivs[0];
    const innermostTokens = innermost.split(/\s+/).filter(Boolean);
    expect(innermostTokens, `${file}: innermost wrapper around <table> is missing overflow-x-auto — found "${innermost}"`).toContain("overflow-x-auto");
    expect(innermostTokens, `${file}: innermost wrapper around <table> is missing w-full — found "${innermost}"`).toContain("w-full");

    // Reject a regression where the scroll wrapper's own overflow-x-auto
    // was accidentally applied to the *outer* card instead of a real,
    // separate inner wrapper (i.e. only one preceding div exists and it's
    // reused as both the card and the scroll wrapper).
    expect(precedingDivs.length, `${file}: expected a distinct scroll wrapper AND a distinct outer card div, found only ${precedingDivs.length} preceding <div>`).toBeGreaterThanOrEqual(2);
  });

  it.each(TABLE_PAGES)("$route outer rounded card retains overflow-hidden (not replaced by overflow-x-auto)", ({ file }) => {
    const source = readSource(file);
    const tableIdx = findSingleTableIndex(source);
    const precedingDivs = precedingDivClassNames(source, tableIdx);
    expect(precedingDivs.length, `${file}: expected an outer card <div> before the scroll wrapper`).toBeGreaterThanOrEqual(2);

    // The outer card is the *outermost* of the two divs we care about —
    // walk from the end (furthest from <table>, i.e. declared first in
    // source) looking for the rounded-card signature (overflow-hidden +
    // a rounded-* token), which must NOT be the same div as the scroll
    // wrapper (must not itself carry overflow-x-auto).
    const outerCard = precedingDivs.find((cls) => {
      const tokens = cls.split(/\s+/).filter(Boolean);
      return tokens.includes("overflow-hidden") && tokens.some((t) => t.startsWith("rounded-"));
    });
    expect(outerCard, `${file}: no ancestor <div> found carrying both overflow-hidden and a rounded-* token — has the outer card's overflow behavior been replaced?`).toBeDefined();

    const outerCardTokens = outerCard!.split(/\s+/).filter(Boolean);
    expect(outerCardTokens, `${file}: outer card must not itself carry overflow-x-auto (that belongs only on the inner scroll wrapper)`).not.toContain("overflow-x-auto");
  });

  it.each(TABLE_PAGES.filter((p) => p.hasEmptyState))("$route empty-state text remains present", ({ file, emptyStateText }) => {
    const source = readSource(file);
    expect(source, `${file}: expected empty-state text "${emptyStateText}" to remain present`).toContain(emptyStateText);
  });

  it.each(TABLE_PAGES)("$route: no stray overflow-x-hidden or w-screen was introduced", ({ file }) => {
    const source = readSource(file);
    expect(source, `${file}: unexpected overflow-x-hidden`).not.toContain("overflow-x-hidden");
    expect(source, `${file}: unexpected w-screen`).not.toContain("w-screen");
  });
});

// AG-WEB-READY-10-P13: the coach roster is a list whose rows wrap at phone widths (no wide table to scroll), with a 44px
// "New lesson" action and honest empty and unreadable states.
describe("responsive page content — coach roster list", () => {
  const file = "app/(dashboard)/coach/golfers/page.tsx";
  it("renders no table and no fixed minimum width", () => {
    const source = readSource(file);
    expect(source).not.toContain("<table");
    expect(source).not.toMatch(/min-w-\[\d+px\]/);
    expect(source).not.toContain("overflow-x-hidden");
    expect(source).not.toContain("w-screen");
  });
  it("lists golfers in a labelled list whose rows wrap", () => {
    const source = readSource(file);
    expect(source).toContain('<ul aria-label="Golfers"');
    expect(source).toMatch(/<li key=\{e\.golferId\} className="flex flex-wrap /);
  });
  it("gives the row action a 44px minimum target", () => {
    expect(readSource(file)).toMatch(/const ACTION =\s*"inline-flex[^"]*min-h-11 min-w-11/);
  });
  it("keeps an empty state and a separate unreadable state", () => {
    const source = readSource(file);
    expect(source).toContain("ROSTER_COPY.emptyRoster");
    expect(source).toContain("ROSTER_COPY.rosterUnreadable");
  });
});

// ============================================================================
// VirtualBag — touch-accessible row actions (RW2-S2)
// ============================================================================

// Independently defined — not imported from the component — so a regression
// in VirtualBag.tsx is caught here rather than only self-confirmed against
// its own source.
const VIRTUAL_BAG_FILE = "components/swing/VirtualBag.tsx";

/**
 * Isolates the `ClubRow` function body from the rest of the file: from its
 * `function ClubRow(` declaration through the comment marker that precedes
 * the main `VirtualBag` component. This keeps every VirtualBag assertion
 * below scoped to the one row-level function under test, rather than
 * matching unrelated tokens anywhere else in the file (e.g. the header's
 * own "Add Club" button, which is unrelated to per-row actions).
 */
function isolateClubRowSource(source: string): string {
  const startMarker = "function ClubRow(";
  const endMarker = "// ── Main component";

  const startIdx = source.indexOf(startMarker);
  expect(startIdx, `${VIRTUAL_BAG_FILE}: could not locate "${startMarker}" to isolate ClubRow`).toBeGreaterThanOrEqual(0);

  const endIdx = source.indexOf(endMarker, startIdx);
  expect(endIdx, `${VIRTUAL_BAG_FILE}: could not locate the "${endMarker}" marker after ClubRow to bound the isolation`).toBeGreaterThan(startIdx);

  return source.slice(startIdx, endIdx);
}

/**
 * Within an already-isolated ClubRow source, finds the nearest preceding
 * `<div className="...">` open tag before the `onFitting &&` conditional —
 * i.e. the actual action-row container, identified structurally rather than
 * by searching the whole file for the class string in isolation.
 */
function findActionContainerClassName(clubRowSource: string): string {
  const conditionalMarker = "onFitting &&";
  const conditionalIdx = clubRowSource.indexOf(conditionalMarker);
  expect(conditionalIdx, `${VIRTUAL_BAG_FILE}: could not find "${conditionalMarker}" inside ClubRow`).toBeGreaterThanOrEqual(0);

  const before = clubRowSource.slice(0, conditionalIdx);
  const divTagPattern = /<div className="([^"]*)"/g;
  let lastMatch: RegExpExecArray | null = null;
  let match: RegExpExecArray | null;
  while ((match = divTagPattern.exec(before)) !== null) {
    lastMatch = match;
  }
  expect(lastMatch, `${VIRTUAL_BAG_FILE}: could not find a <div className="..."> preceding "${conditionalMarker}"`).not.toBeNull();
  return lastMatch![1];
}

describe("VirtualBag — touch-accessible row actions", () => {
  it("VirtualBag source file exists", () => {
    expect(existsSync(path.join(repoRoot, VIRTUAL_BAG_FILE)), `missing file: ${VIRTUAL_BAG_FILE}`).toBe(true);
  });

  it("ClubRow retains its normal flex-row structure and the group class", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const rootDivMatch = clubRow.match(/<div className="([^"]*)"/);
    expect(rootDivMatch, `${VIRTUAL_BAG_FILE}: could not find ClubRow's root row <div>`).not.toBeNull();
    const tokens = rootDivMatch![1].split(/\s+/).filter(Boolean);
    expect(tokens, `${VIRTUAL_BAG_FILE}: ClubRow root row missing "flex"`).toContain("flex");
    expect(tokens, `${VIRTUAL_BAG_FILE}: ClubRow root row missing "items-center"`).toContain("items-center");
    expect(tokens, `${VIRTUAL_BAG_FILE}: ClubRow root row missing "group"`).toContain("group");
  });

  it("the action container is independently identified as the nearest <div> preceding onFitting &&", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const actionContainerClass = findActionContainerClassName(clubRow);
    expect(actionContainerClass, `${VIRTUAL_BAG_FILE}: action container class unexpectedly empty`).toBeTruthy();
  });

  // AG-WEB-READY-10-P21: below lg (where the row wraps into a compact card) the actions may narrow to the row's width and wrap
  // onto two lines inside it, keeping each 44px button whole (at 160/195px the last button had been pushed past the card's
  // clipping edge); from lg, where the row is one line, they never shrink, as before
  it("the action container contains flex, flex-wrap, items-center, gap-1, ml-1, and shrinks only below lg", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const actionContainerClass = findActionContainerClassName(clubRow);
    const tokens = actionContainerClass.split(/\s+/).filter(Boolean);
    for (const required of ["flex", "flex-wrap", "items-center", "justify-end", "gap-1", "lg:shrink-0", "ml-1"]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: action container missing "${required}" — found "${actionContainerClass}"`).toContain(required);
    }
    expect(tokens, `${VIRTUAL_BAG_FILE}: a bare shrink-0 would keep the actions on one line past the card below lg`).not.toContain("shrink-0");
  });

  it("the action container does not contain opacity-0, invisible, hidden, pointer-events-none, or absolute", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const actionContainerClass = findActionContainerClassName(clubRow);
    const tokens = actionContainerClass.split(/\s+/).filter(Boolean);
    for (const forbidden of ["opacity-0", "invisible", "hidden", "pointer-events-none", "absolute"]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: action container unexpectedly contains "${forbidden}" — found "${actionContainerClass}"`).not.toContain(forbidden);
    }
  });

  it("ClubRow contains no hover-only visibility contract for the action group", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    for (const forbidden of ["group-hover:opacity-100", "group-hover:visible", "group-hover:block", "group-hover:flex"]) {
      expect(clubRow, `${VIRTUAL_BAG_FILE}: ClubRow unexpectedly still contains "${forbidden}"`).not.toContain(forbidden);
    }
    // Sanity check: this test must not reject the unrelated row-background
    // hover affordance, which is expected to remain untouched.
    expect(clubRow, `${VIRTUAL_BAG_FILE}: row background hover class unexpectedly removed`).toContain("hover:bg-white/[0.04]");
  });

  it("the fitting control remains conditional with exact callback wiring", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "{onFitting && ("`).toContain("{onFitting && (");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "onClick={onFitting}"`).toContain("onClick={onFitting}");
  });

  it("the removal control remains conditional with exact callback wiring", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "{onRemove && ("`).toContain("{onRemove && (");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "onClick={onRemove}"`).toContain("onClick={onRemove}");
  });

  // D3-S2: the edit control joins Fit and Remove in the same action group and
  // is held to the same contract — conditional, callback-wired, always visible.
  it("the edit control remains conditional with exact callback wiring", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "{onEdit && ("`).toContain("{onEdit && (");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "onClick={onEdit}"`).toContain("onClick={onEdit}");
  });

  it("the edit button retains its title, accessible label, and icon", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing edit title`).toContain('title="Edit club"');
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing exact edit aria-label`).toContain("aria-label={`Edit ${clubDisplayName(club)}`}");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing Pencil icon on the edit button`).toContain("<Pencil className=");
  });

  // GJ-PARALLEL-02: this control opens swing analysis for the club (/analyze?club_id=…) and performs no fitting,
  // so it is named for what it does; its label is visible at every width (the phone card layout has room for it).
  it("the analysis button retains its title, accessible label, icon and visible text, named for what it does", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing analysis title`).toContain('title="Analyze a swing with this club"');
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing exact analysis aria-label`).toContain("aria-label={`Analyze a swing with ${clubDisplayName(club)}`}");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing Zap icon on the analysis button`).toContain("<Zap className=");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing visible "Analyze" text`).toContain("<span>Analyze</span>");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: the control must not promise a fitting`).not.toMatch(/shaft fitting|>Fit</i);
  });

  it("the removal button retains its title, accessible label, and icon", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing removal title`).toContain('title="Remove from bag"');
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing exact removal aria-label`).toContain("aria-label={`Remove ${clubDisplayName(club)} from bag`}");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing Trash2 icon on the removal button`).toContain("<Trash2 className=");
  });
});

// ============================================================================
// AnalyzePage — responsive height and breakpoint repair (RW2-S3)
// ============================================================================

// Independently defined — not imported from the page — so a regression in
// AnalyzePage's source is caught here rather than only self-confirmed
// against its own layout.
const ANALYZE_PAGE_FILE = "app/(dashboard)/analyze/page.tsx";

/**
 * Locates the three top-level layout class strings in AnalyzePage's render
 * tree — the root split container, the LEFT video-workspace panel, and the
 * RIGHT results-deck panel — by walking a chain of unique source markers
 * (the "Render" section comment, then the LEFT/RIGHT panel comments) rather
 * than searching the whole file for class tokens in isolation. This keeps
 * every AnalyzePage layout assertion below scoped to the actual three
 * panels under test, and immune to unrelated nested `overflow-hidden`/
 * `<div className="...">` usages elsewhere in the file (loading overlays,
 * modals, drill cards, etc.).
 */
function getAnalyzePageLayoutClasses(source: string): { root: string; left: string; right: string } {
  const divPattern = /<div className="([^"]*)"/;

  const renderMarker = "─── Render";
  const renderIdx = source.indexOf(renderMarker);
  expect(renderIdx, `${ANALYZE_PAGE_FILE}: could not locate the "${renderMarker}" marker`).toBeGreaterThanOrEqual(0);

  const returnMarker = "return (";
  const returnIdx = source.indexOf(returnMarker, renderIdx);
  expect(returnIdx, `${ANALYZE_PAGE_FILE}: could not locate "${returnMarker}" after the render marker`).toBeGreaterThan(renderIdx);

  const rootMatch = source.slice(returnIdx).match(divPattern);
  expect(rootMatch, `${ANALYZE_PAGE_FILE}: could not find the root <div className="..."> after "${returnMarker}"`).not.toBeNull();
  const rootIdx = returnIdx + rootMatch!.index!;

  const leftMarker = "LEFT: Video workspace";
  const leftMarkerIdx = source.indexOf(leftMarker, rootIdx);
  expect(leftMarkerIdx, `${ANALYZE_PAGE_FILE}: could not locate the "${leftMarker}" marker after the root tag`).toBeGreaterThan(rootIdx);

  const leftMatch = source.slice(leftMarkerIdx).match(divPattern);
  expect(leftMatch, `${ANALYZE_PAGE_FILE}: could not find a <div className="..."> after the "${leftMarker}" marker`).not.toBeNull();
  const leftIdx = leftMarkerIdx + leftMatch!.index!;

  const rightMarker = "RIGHT: Results deck";
  const rightMarkerIdx = source.indexOf(rightMarker, leftIdx);
  expect(rightMarkerIdx, `${ANALYZE_PAGE_FILE}: could not locate the "${rightMarker}" marker after the left workspace tag`).toBeGreaterThan(leftIdx);

  const rightMatch = source.slice(rightMarkerIdx).match(divPattern);
  expect(rightMatch, `${ANALYZE_PAGE_FILE}: could not find a <div className="..."> after the "${rightMarker}" marker`).not.toBeNull();
  const rightIdx = rightMarkerIdx + rightMatch!.index!;

  // Order sanity — each marker/tag must appear strictly after the previous
  // one, proving the three panels were located in true document order.
  expect(rootIdx, `${ANALYZE_PAGE_FILE}: root tag out of expected order`).toBeLessThan(leftMarkerIdx);
  expect(leftIdx, `${ANALYZE_PAGE_FILE}: left workspace tag out of expected order`).toBeLessThan(rightMarkerIdx);

  return { root: rootMatch![1], left: leftMatch![1], right: rightMatch![1] };
}

describe("AnalyzePage — responsive height and breakpoint repair", () => {
  it("Analyze page source file exists", () => {
    expect(existsSync(path.join(repoRoot, ANALYZE_PAGE_FILE)), `missing file: ${ANALYZE_PAGE_FILE}`).toBe(true);
  });

  it("the layout helper uniquely locates the root, left workspace, and right results-deck class strings in source order", () => {
    const { root, left, right } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    expect(root, `${ANALYZE_PAGE_FILE}: root class unexpectedly empty`).toBeTruthy();
    expect(left, `${ANALYZE_PAGE_FILE}: left workspace class unexpectedly empty`).toBeTruthy();
    expect(right, `${ANALYZE_PAGE_FILE}: right results-deck class unexpectedly empty`).toBeTruthy();
  });

  it("root retains the base stacked flex structure", () => {
    const { root } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    const tokens = root.split(/\s+/).filter(Boolean);
    expect(tokens, `${ANALYZE_PAGE_FILE}: root missing "flex"`).toContain("flex");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root missing "flex-col"`).toContain("flex-col");
  });

  // AG-WEB-READY-10-P24: the two-column Analyze layout (row split, full-height clip, 600px workspace) starts at xl (1280px),
  // not at the shell's lg sidebar breakpoint: between 1024 and 1279px the deck beside a 600px workspace was too narrow for the
  // club selector and the launch monitor panel. An earlier (lg or md) activation is rejected.
  it("root uses the desktop row split only at xl", () => {
    const { root } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    const tokens = root.split(/\s+/).filter(Boolean);
    expect(tokens, `${ANALYZE_PAGE_FILE}: root missing "xl:flex-row"`).toContain("xl:flex-row");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains "lg:flex-row" (two columns before xl)`).not.toContain("lg:flex-row");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains "md:flex-row"`).not.toContain("md:flex-row");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains an unprefixed "flex-row"`).not.toContain("flex-row");
  });

  it("root no longer claims an unconditional full viewport height", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    const { root } = getAnalyzePageLayoutClasses(source);
    const tokens = root.split(/\s+/).filter(Boolean);
    expect(tokens, `${ANALYZE_PAGE_FILE}: root missing "xl:h-screen"`).toContain("xl:h-screen");
    // P25: 100vh is only the fallback; the height that counts is what Safari shows with its bars on screen, less the safe area
    expect(tokens.filter((x) => /^xl:(h|pb)-/.test(x))).toEqual(["xl:h-screen", "xl:h-svh", "xl:pb-[env(safe-area-inset-bottom)]"]);
    expect(tokens.filter((x) => /(^|:)(min-|max-)?h-/.test(x) && !x.startsWith("xl:"))).toEqual([]);
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains "lg:h-screen" (full height before xl)`).not.toContain("lg:h-screen");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains an unprefixed "h-screen"`).not.toContain("h-screen");
    expect(root, `${ANALYZE_PAGE_FILE}: root unexpectedly still contains "h-[calc(100vh-0px)]"`).not.toContain("h-[calc(100vh-0px)]");
    expect(source, `${ANALYZE_PAGE_FILE}: source unexpectedly still contains "h-[calc(100vh-0px)]" anywhere`).not.toContain("h-[calc(100vh-0px)]");
  });

  it("root clips overflow only at desktop (xl), without rejecting legitimate nested overflow-hidden usages", () => {
    const { root } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    const tokens = root.split(/\s+/).filter(Boolean);
    expect(tokens, `${ANALYZE_PAGE_FILE}: root missing "xl:overflow-hidden"`).toContain("xl:overflow-hidden");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains "lg:overflow-hidden" (clipping before xl)`).not.toContain("lg:overflow-hidden");
    expect(tokens, `${ANALYZE_PAGE_FILE}: root unexpectedly contains an unprefixed "overflow-hidden"`).not.toContain("overflow-hidden");
  });

  it("left video workspace takes its fixed width only at the xl two-column breakpoint", () => {
    const { left } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    const tokens = left.split(/\s+/).filter(Boolean);
    expect(tokens, `${ANALYZE_PAGE_FILE}: left workspace missing "w-full"`).toContain("w-full");
    expect(tokens, `${ANALYZE_PAGE_FILE}: left workspace missing exact "xl:w-[600px]"`).toContain("xl:w-[600px]");
    expect(tokens, `${ANALYZE_PAGE_FILE}: left workspace unexpectedly contains "lg:w-[600px]" (fixed width before xl)`).not.toContain("lg:w-[600px]");
    expect(tokens, `${ANALYZE_PAGE_FILE}: left workspace unexpectedly contains "md:w-[600px]"`).not.toContain("md:w-[600px]");
  });

  it("left video workspace preserves its existing structural tokens", () => {
    const { left } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    const tokens = left.split(/\s+/).filter(Boolean);
    for (const required of ["flex", "flex-col", "border-r", "border-white/10", "bg-black", "flex-shrink-0", "relative"]) {
      expect(tokens, `${ANALYZE_PAGE_FILE}: left workspace missing "${required}" — found "${left}"`).toContain(required);
    }
  });

  it("right results deck remains unchanged", () => {
    const { right } = getAnalyzePageLayoutClasses(readSource(ANALYZE_PAGE_FILE));
    expect(right, `${ANALYZE_PAGE_FILE}: right results-deck class changed unexpectedly`).toBe("flex-1 bg-[#12140F] overflow-y-auto");
  });
});

// AG-WEB-READY-10-P24: the launch data controls on the eligible launch monitor panel (layout only). The remove control is a named
// 44px target with a visible focus outline; keyboard focus brings either control clear of the fixed top bar and the phone tabs; the
// hidden file input keeps sr-only and its label places it across the label's full height; the attach label's icon keeps its size and
// its text wraps (below the icon on the narrowest screens) instead of running past the label's border; the attached file's full name
// wraps instead of being cut off; both panel headings wrap so the remove control and the Birdie+ badge stay inside the card. The
// panel's gating, file types and handlers are unchanged.
function isolateLaunchMonitorPanelSource(source: string): { eligible: string; locked: string } {
  const start = source.indexOf("── Launch Monitor Panel ──");
  expect(start, `${ANALYZE_PAGE_FILE}: could not locate the launch monitor panel marker`).toBeGreaterThanOrEqual(0);
  const lockedIdx = source.indexOf("/* Par locked preview */", start);
  expect(lockedIdx, `${ANALYZE_PAGE_FILE}: could not locate the locked preview after the launch monitor panel marker`).toBeGreaterThan(start);
  const end = source.indexOf("</Link>", lockedIdx);
  expect(end, `${ANALYZE_PAGE_FILE}: could not locate the locked preview's upgrade link`).toBeGreaterThan(lockedIdx);
  return { eligible: source.slice(start, lockedIdx), locked: source.slice(lockedIdx, end) };
}

/** the class tokens of the first element whose opening tag starts with `tag` after `from` in the panel (`from` must be unique) */
function launchPanelClassTokens(panel: string, from: string, tag: string, what: string): string[] {
  const at = panel.indexOf(from);
  expect(at, `${ANALYZE_PAGE_FILE}: could not locate ${what} ("${from}") in the launch monitor panel`).toBeGreaterThanOrEqual(0);
  expect(panel.indexOf(from, at + from.length), `${ANALYZE_PAGE_FILE}: "${from}" is not unique in the launch monitor panel`).toBe(-1);
  const open = panel.indexOf(tag, at);
  expect(open, `${ANALYZE_PAGE_FILE}: could not locate ${what}'s ${tag} after "${from}"`).toBeGreaterThanOrEqual(at);
  const cls = panel.indexOf('className="', open);
  expect(cls, `${ANALYZE_PAGE_FILE}: ${what} has no className`).toBeGreaterThan(open);
  expect(panel.slice(open + 1, cls).includes("<"), `${ANALYZE_PAGE_FILE}: ${what}'s className is not on its own element`).toBe(false);
  const value = panel.slice(cls + 'className="'.length, panel.indexOf('"', cls + 'className="'.length));
  return value.split(/\s+/).filter(Boolean);
}

describe("AnalyzePage — AG-WEB-READY-10-P24 launch data controls (layout only)", () => {
  const REMOVE = "<button onClick={() => setLmFile(null)}";

  it("the remove control is a named 44px target with a visible focus outline", () => {
    const { eligible } = isolateLaunchMonitorPanelSource(readSource(ANALYZE_PAGE_FILE));
    expect(eligible, `${ANALYZE_PAGE_FILE}: the remove control lost its accessible name`).toContain(`${REMOVE} aria-label="Remove launch data file"`);
    const tokens = launchPanelClassTokens(eligible, REMOVE, "<button", "the remove control");
    for (const required of ["min-w-11", "min-h-11", "shrink-0", "focus-visible:outline", "focus-visible:outline-2", "focus-visible:-outline-offset-2", "focus-visible:outline-golf-green"]) {
      expect(tokens, `${ANALYZE_PAGE_FILE}: the remove control is missing "${required}"`).toContain(required);
    }
  });

  it("keyboard focus brings either launch data control clear of the fixed top bar and the phone tabs", () => {
    const { eligible } = isolateLaunchMonitorPanelSource(readSource(ANALYZE_PAGE_FILE));
    // each margin is the shell's bar height plus the safe-area inset plus a quarter rem of room (the short-phone, md and lg
    // variants follow the shell's own), so pixel rounding never leaves the control's edge or its focus outline under a bar
    const remove = launchPanelClassTokens(eligible, REMOVE, "<button", "the remove control");
    for (const required of [
      "scroll-mt-[calc(var(--shell-header)+env(safe-area-inset-top)+0.25rem)]",
      "max-md:[@media(max-height:459px)]:scroll-mt-[calc(env(safe-area-inset-top)+0.25rem)]",
      "lg:scroll-mt-[calc(env(safe-area-inset-top)+0.25rem)]",
      "scroll-mb-[calc(var(--shell-nav)+env(safe-area-inset-bottom)+0.25rem)]",
      "md:scroll-mb-[calc(env(safe-area-inset-bottom)+0.25rem)]",
    ]) {
      expect(remove, `${ANALYZE_PAGE_FILE}: the remove control's scroll margin "${required}" is missing`).toContain(required);
    }
    for (const forbidden of ["scroll-mt-[calc(var(--shell-header)+env(safe-area-inset-top))]", "scroll-mb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]"]) {
      expect(remove, `${ANALYZE_PAGE_FILE}: the remove control's scroll margin "${forbidden}" has no room`).not.toContain(forbidden);
    }
    const attach = launchPanelClassTokens(eligible, "<label", "<label", "the attach label");
    for (const required of [
      "[&>input]:scroll-mt-[calc(var(--shell-header)+env(safe-area-inset-top)+0.25rem)]",
      "max-md:[@media(max-height:459px)]:[&>input]:scroll-mt-[calc(env(safe-area-inset-top)+0.25rem)]",
      "lg:[&>input]:scroll-mt-[calc(env(safe-area-inset-top)+0.25rem)]",
      "[&>input]:scroll-mb-[calc(var(--shell-nav)+env(safe-area-inset-bottom)+0.25rem)]",
      "md:[&>input]:scroll-mb-[calc(env(safe-area-inset-bottom)+0.25rem)]",
    ]) {
      expect(attach, `${ANALYZE_PAGE_FILE}: the hidden input's scroll margin "${required}" is missing`).toContain(required);
    }
  });

  it("the attach label is a 44px target and its hidden input keeps sr-only across the label's full height", () => {
    const { eligible } = isolateLaunchMonitorPanelSource(readSource(ANALYZE_PAGE_FILE));
    const attach = launchPanelClassTokens(eligible, "<label", "<label", "the attach label");
    for (const required of ["relative", "min-h-11", "focus-within:ring-2", "[&>input]:top-0", "[&>input]:h-full"]) {
      expect(attach, `${ANALYZE_PAGE_FILE}: the attach label is missing "${required}"`).toContain(required);
    }
    expect(eligible, `${ANALYZE_PAGE_FILE}: the launch data input changed (type, accepted files, sr-only class or Enter handling)`)
      .toContain('<input type="file" accept=".csv,.json" className="sr-only" onKeyDown={openFileChooserOnEnter}');
  });

  it("the attach label's icon keeps its size and its text wraps instead of running past the label's border", () => {
    const { eligible } = isolateLaunchMonitorPanelSource(readSource(ANALYZE_PAGE_FILE));
    expect(launchPanelClassTokens(eligible, "<label", "<label", "the attach label"), `${ANALYZE_PAGE_FILE}: the attach label no longer wraps`).toContain("flex-wrap");
    expect(launchPanelClassTokens(eligible, "<Upload size={14}", "<Upload", "the attach icon"), `${ANALYZE_PAGE_FILE}: the attach icon may shrink again`).toContain("shrink-0");
    const text = launchPanelClassTokens(eligible, "<Upload size={14}", "<span", "the attach text");
    for (const required of ["min-w-0", "flex-1", "basis-[4.5rem]", "[overflow-wrap:anywhere]"]) {
      expect(text, `${ANALYZE_PAGE_FILE}: the attach text is missing "${required}"`).toContain(required);
    }
    for (const forbidden of ["truncate", "whitespace-nowrap"]) {
      expect(text, `${ANALYZE_PAGE_FILE}: the attach text unexpectedly contains "${forbidden}"`).not.toContain(forbidden);
    }
    expect(eligible, `${ANALYZE_PAGE_FILE}: the attach text's wording changed`).toMatch(/<span className="[^"]*">\s*Attach launch data \(optional\)\s*<\/span>/);
  });

  it("the attached file's full name wraps instead of being cut off", () => {
    const { eligible } = isolateLaunchMonitorPanelSource(readSource(ANALYZE_PAGE_FILE));
    expect(launchPanelClassTokens(eligible, "{lmFile ? (", "<div", "the attached file row"), `${ANALYZE_PAGE_FILE}: the attached file row no longer wraps`).toContain("flex-wrap");
    const name = launchPanelClassTokens(eligible, "<FileUp size={14}", "<p", "the attached file name");
    for (const required of ["min-w-0", "flex-1", "basis-24", "[overflow-wrap:anywhere]"]) {
      expect(name, `${ANALYZE_PAGE_FILE}: the attached file name is missing "${required}"`).toContain(required);
    }
    expect(name, `${ANALYZE_PAGE_FILE}: the attached file name is cut off again`).not.toContain("truncate");
    expect(launchPanelClassTokens(eligible, "{lmFile.name}</p>", "<span", "the attached file size"), `${ANALYZE_PAGE_FILE}: the attached file size may shrink`).toContain("shrink-0");
  });

  it("the panel headings wrap so the remove control and the Birdie+ badge stay inside the card", () => {
    const { eligible, locked } = isolateLaunchMonitorPanelSource(readSource(ANALYZE_PAGE_FILE));
    expect(eligible, `${ANALYZE_PAGE_FILE}: the eligible heading row no longer wraps`).toContain('<div className="flex flex-wrap items-center gap-3 mb-3">');
    const heading = launchPanelClassTokens(eligible, "<BarChart2 size={16}", "<div", "the eligible heading");
    for (const required of ["min-w-0", "flex-1", "basis-24"]) {
      expect(heading, `${ANALYZE_PAGE_FILE}: the eligible heading is missing "${required}"`).toContain(required);
    }
    expect(locked, `${ANALYZE_PAGE_FILE}: the locked heading row no longer wraps`).toContain('<div className="flex flex-wrap items-center gap-2 mb-3">');
    const lockedHeading = launchPanelClassTokens(locked, "<Lock size={14}", "<p", "the locked heading");
    for (const required of ["min-w-0", "flex-1", "basis-24"]) {
      expect(lockedHeading, `${ANALYZE_PAGE_FILE}: the locked heading is missing "${required}"`).toContain(required);
    }
    const badge = launchPanelClassTokens(locked, "Launch Monitor Upload — Locked", "<span", "the Birdie+ badge");
    for (const forbidden of ["hidden", "truncate", "whitespace-nowrap", "overflow-hidden"]) {
      expect(badge, `${ANALYZE_PAGE_FILE}: the Birdie+ badge unexpectedly contains "${forbidden}"`).not.toContain(forbidden);
    }
  });

  it("the panel's gating, file types and handlers are unchanged", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    const { eligible, locked } = isolateLaunchMonitorPanelSource(source);
    expect(eligible, `${ANALYZE_PAGE_FILE}: the panel is no longer hidden while capturing a putt`).toContain("{!isPuttingCapture && (");
    expect(eligible, `${ANALYZE_PAGE_FILE}: the launch monitor entitlement check changed`).toContain("{canUseLaunchMonitor(userTier) ? (");
    expect(eligible, `${ANALYZE_PAGE_FILE}: the attach handler changed`).toContain("onChange={(e) => { const f = e.target.files?.[0]; if (f) setLmFile(f); }}");
    expect(eligible, `${ANALYZE_PAGE_FILE}: the remove handler changed`).toContain("onClick={() => setLmFile(null)}");
    expect(locked, `${ANALYZE_PAGE_FILE}: the locked heading changed`).toContain("Launch Monitor Upload — Locked");
    expect(locked, `${ANALYZE_PAGE_FILE}: the locked Birdie+ badge is missing`).toMatch(/<span className="[^"]*">\s*Birdie\+\s*<\/span>/);
    expect(locked, `${ANALYZE_PAGE_FILE}: the locked panel's upgrade link changed`).toContain('<Link href="/upgrade"');
  });
});

// ============================================================================
// Telemetry page — portal header responsive stacking (RW2-S4)
// ============================================================================

// Independently defined — not imported from the page — so a regression in
// the telemetry page's source is caught here rather than only self-confirmed
// against its own layout.
const TELEMETRY_PAGE_FILE = "app/(dashboard)/telemetry/page.tsx";

/**
 * Isolates the telemetry portal header block: from the unique "Portal
 * header" comment marker through the unique "Summary stat bar" comment
 * marker that immediately follows it in source. This keeps every assertion
 * below scoped to the one header under test, rather than matching unrelated
 * `<div className="...">`/`<Link>` elements found later in the file (the
 * summary stat bar, timeline cards, empty states, etc.).
 */
function isolateTelemetryHeaderSource(source: string): string {
  const startMarker = "Portal header";
  const endMarker = "Summary stat bar";

  const startIdx = source.indexOf(startMarker);
  expect(startIdx, `${TELEMETRY_PAGE_FILE}: could not locate the "${startMarker}" marker`).toBeGreaterThanOrEqual(0);

  const endIdx = source.indexOf(endMarker, startIdx);
  expect(endIdx, `${TELEMETRY_PAGE_FILE}: could not locate the "${endMarker}" marker after the portal header`).toBeGreaterThan(startIdx);

  return source.slice(startIdx, endIdx);
}

/** Within the isolated header source, extracts the header's own outer
 *  `<div className="...">` — the first such tag in the isolated block. */
function getTelemetryHeaderClassName(headerSource: string): string {
  const match = headerSource.match(/<div className="([^"]*)"/);
  expect(match, `${TELEMETRY_PAGE_FILE}: could not find the portal header's outer <div className="...">`).not.toBeNull();
  return match![1];
}

describe("Telemetry page — portal header responsive stacking", () => {
  it("Telemetry page source file exists", () => {
    expect(existsSync(path.join(repoRoot, TELEMETRY_PAGE_FILE)), `missing file: ${TELEMETRY_PAGE_FILE}`).toBe(true);
  });

  it("the helper uniquely locates the portal header", () => {
    const headerSource = isolateTelemetryHeaderSource(readSource(TELEMETRY_PAGE_FILE));
    const headerClass = getTelemetryHeaderClassName(headerSource);
    expect(headerClass, `${TELEMETRY_PAGE_FILE}: portal header class unexpectedly empty`).toBeTruthy();
  });

  it("the portal header contains the full required responsive-stacking token set", () => {
    const headerSource = isolateTelemetryHeaderSource(readSource(TELEMETRY_PAGE_FILE));
    const headerClass = getTelemetryHeaderClassName(headerSource);
    const tokens = headerClass.split(/\s+/).filter(Boolean);
    for (const required of ["flex", "flex-col", "md:flex-row", "md:items-center", "justify-between", "gap-4", "mb-8"]) {
      expect(tokens, `${TELEMETRY_PAGE_FILE}: portal header missing "${required}" — found "${headerClass}"`).toContain(required);
    }
  });

  it("the portal header does not regress to a row-only, non-stacking mobile layout", () => {
    const headerSource = isolateTelemetryHeaderSource(readSource(TELEMETRY_PAGE_FILE));
    const headerClass = getTelemetryHeaderClassName(headerSource);
    const tokens = headerClass.split(/\s+/).filter(Boolean);
    expect(tokens, `${TELEMETRY_PAGE_FILE}: portal header unexpectedly contains an unprefixed "flex-row"`).not.toContain("flex-row");
    expect(tokens, `${TELEMETRY_PAGE_FILE}: portal header missing "flex-col" — mobile stacking contract regressed`).toContain("flex-col");
  });

  it("the Range link remains present with its exact existing href and label", () => {
    const headerSource = isolateTelemetryHeaderSource(readSource(TELEMETRY_PAGE_FILE));
    expect(headerSource, `${TELEMETRY_PAGE_FILE}: missing Range link with href="/range"`).toContain('href="/range"');
    expect(headerSource, `${TELEMETRY_PAGE_FILE}: missing unchanged "Range" label`).toContain("/>Range");
  });

  it("the Analyze link remains present with its exact existing href and label", () => {
    const headerSource = isolateTelemetryHeaderSource(readSource(TELEMETRY_PAGE_FILE));
    expect(headerSource, `${TELEMETRY_PAGE_FILE}: missing Analyze link with href="/analyze"`).toContain('href="/analyze"');
    expect(headerSource, `${TELEMETRY_PAGE_FILE}: missing unchanged "Analyze" label`).toContain("/>Analyze");
  });

  it("no clipping workaround was introduced on the telemetry page", () => {
    const source = readSource(TELEMETRY_PAGE_FILE);
    expect(source, `${TELEMETRY_PAGE_FILE}: unexpected overflow-x-hidden`).not.toContain("overflow-x-hidden");
    expect(source, `${TELEMETRY_PAGE_FILE}: unexpected w-screen`).not.toContain("w-screen");
  });
});

// ============================================================================
// Goals / Add Club forms — mobile-safe input text sizing (RW2-S5)
// ============================================================================

// Independently defined — not imported from either form — so a regression
// in the actual source is caught here rather than only self-confirmed
// against its own layout.
const GOALS_FORM_FILE = "app/(dashboard)/goals/GoalsForm.tsx";
const ADD_CLUB_FORM_FILE = "app/(dashboard)/bag/add/AddClubForm.tsx";
const GOALS_PAGE_FILE = "app/(dashboard)/goals/page.tsx";
const ADD_CLUB_PAGE_FILE = "app/(dashboard)/bag/add/page.tsx";

/** Counts occurrences of the local `const inputCls =` declaration, without
 *  scanning the rest of the file for unrelated text-size tokens. */
function countInputClsDeclarations(source: string): number {
  const pattern = /const inputCls =/g;
  let count = 0;
  while (pattern.exec(source) !== null) count++;
  return count;
}

/** Extracts the exact quoted class string assigned to the local `inputCls`
 *  constant. Fails if the declaration is missing or duplicated, and never
 *  scans beyond the declaration's own assigned string. */
function extractInputCls(source: string, fileLabel: string): string {
  const declCount = countInputClsDeclarations(source);
  expect(declCount, `${fileLabel}: expected exactly one "const inputCls =" declaration, found ${declCount}`).toBe(1);

  const declIndex = source.indexOf("const inputCls =");
  expect(declIndex, `${fileLabel}: could not locate the "const inputCls =" declaration`).toBeGreaterThanOrEqual(0);

  const after = source.slice(declIndex);
  const valueMatch = after.match(/const inputCls =\s*"([^"]*)"/);
  expect(valueMatch, `${fileLabel}: could not extract the inputCls quoted class string`).not.toBeNull();
  return valueMatch![1];
}

describe("Goals form — mobile-safe input text sizing", () => {
  it("Goals form source file exists", () => {
    expect(existsSync(path.join(repoRoot, GOALS_FORM_FILE)), `missing file: ${GOALS_FORM_FILE}`).toBe(true);
  });

  it("Goals form contains exactly one inputCls declaration", () => {
    const count = countInputClsDeclarations(readSource(GOALS_FORM_FILE));
    expect(count, `${GOALS_FORM_FILE}: expected exactly one inputCls declaration`).toBe(1);
  });

  it("Goals inputCls contains text-base and lg:text-sm, with no unprefixed text-sm", () => {
    const cls = extractInputCls(readSource(GOALS_FORM_FILE), GOALS_FORM_FILE);
    const tokens = cls.split(/\s+/).filter(Boolean);
    expect(tokens, `${GOALS_FORM_FILE}: inputCls missing "text-base" — found "${cls}"`).toContain("text-base");
    expect(tokens, `${GOALS_FORM_FILE}: inputCls missing "lg:text-sm" — found "${cls}"`).toContain("lg:text-sm");
    expect(tokens, `${GOALS_FORM_FILE}: inputCls unexpectedly retains an unprefixed "text-sm" — found "${cls}"`).not.toContain("text-sm");
  });

  it("Goals inputCls retains all expected non-text-size tokens", () => {
    const cls = extractInputCls(readSource(GOALS_FORM_FILE), GOALS_FORM_FILE);
    const tokens = cls.split(/\s+/).filter(Boolean);
    for (const required of [
      "w-full", "bg-slate-800", "border", "border-white/10", "rounded-xl",
      "px-4", "py-3", "text-white", "placeholder:text-gray-600",
      "focus:outline-none", "focus:ring-1", "focus:ring-golf-green",
    ]) {
      expect(tokens, `${GOALS_FORM_FILE}: inputCls missing "${required}" — found "${cls}"`).toContain(required);
    }
  });

  it("the Goals inputCls constant remains applied to exactly the number input and the textarea", () => {
    const source = readSource(GOALS_FORM_FILE);
    const directUsages = (source.match(/className=\{inputCls\}/g) ?? []).length;
    const textareaUsages = (source.match(/className=\{`\$\{inputCls\} resize-none`\}/g) ?? []).length;
    expect(directUsages, `${GOALS_FORM_FILE}: expected exactly one direct className={inputCls} usage (the number input)`).toBe(1);
    expect(textareaUsages, `${GOALS_FORM_FILE}: expected exactly one className={\`\${inputCls} resize-none\`} usage (the textarea)`).toBe(1);
  });
});

describe("Add Club form — mobile-safe input text sizing", () => {
  it("Add Club form source file exists", () => {
    expect(existsSync(path.join(repoRoot, ADD_CLUB_FORM_FILE)), `missing file: ${ADD_CLUB_FORM_FILE}`).toBe(true);
  });

  it("Add Club form contains exactly one inputCls declaration", () => {
    const count = countInputClsDeclarations(readSource(ADD_CLUB_FORM_FILE));
    expect(count, `${ADD_CLUB_FORM_FILE}: expected exactly one inputCls declaration`).toBe(1);
  });

  it("Add Club inputCls contains text-base and lg:text-sm, with no unprefixed text-sm", () => {
    const cls = extractInputCls(readSource(ADD_CLUB_FORM_FILE), ADD_CLUB_FORM_FILE);
    const tokens = cls.split(/\s+/).filter(Boolean);
    expect(tokens, `${ADD_CLUB_FORM_FILE}: inputCls missing "text-base" — found "${cls}"`).toContain("text-base");
    expect(tokens, `${ADD_CLUB_FORM_FILE}: inputCls missing "lg:text-sm" — found "${cls}"`).toContain("lg:text-sm");
    expect(tokens, `${ADD_CLUB_FORM_FILE}: inputCls unexpectedly retains an unprefixed "text-sm" — found "${cls}"`).not.toContain("text-sm");
  });

  it("Add Club inputCls retains all expected non-text-size tokens", () => {
    const cls = extractInputCls(readSource(ADD_CLUB_FORM_FILE), ADD_CLUB_FORM_FILE);
    const tokens = cls.split(/\s+/).filter(Boolean);
    for (const required of [
      "w-full", "bg-slate-800", "border", "border-white/10", "rounded-xl",
      "px-4", "py-2.5", "text-white", "placeholder:text-gray-600",
      "focus:outline-none", "focus:ring-1", "focus:ring-indigo-500",
    ]) {
      expect(tokens, `${ADD_CLUB_FORM_FILE}: inputCls missing "${required}" — found "${cls}"`).toContain(required);
    }
  });

  // EQC1: the canonical-selection slice split the single reused Brand/Model
  // pair into four distinct controls — two canonical selects and two Custom /
  // Other text inputs — so the true inventory is now eight, not six. The count
  // is re-pinned to the real form rather than evaded with a second class
  // variable; every mobile-safety assertion around it is unchanged.
  //
  // EQDS1 D3-S1: the Club Number / Designation select joins them, taking the
  // inventory to nine. It is protected by the same inputCls as every other
  // control — no exemption, no second class variable — so the count is again
  // re-pinned to the real form rather than relaxed.
  it("the Add Club inputCls constant remains applied to exactly the five selects and four text/number inputs", () => {
    const source = readSource(ADD_CLUB_FORM_FILE);
    const directUsages = (source.match(/className=\{inputCls\}/g) ?? []).length;
    expect(directUsages, `${ADD_CLUB_FORM_FILE}: expected exactly nine className={inputCls} usages (5 selects + 4 text/number inputs)`).toBe(9);
  });

  it("checkbox controls remain separately styled and unaffected by the inputCls change", () => {
    const source = readSource(ADD_CLUB_FORM_FILE);
    const checkboxClass = "w-4 h-4 rounded border-white/20 bg-slate-800 accent-indigo-500";
    const checkboxUsages = (source.match(/type="checkbox"/g) ?? []).length;
    expect(checkboxUsages, `${ADD_CLUB_FORM_FILE}: expected exactly two checkbox controls`).toBe(2);
    expect(
      source.split(checkboxClass).length - 1,
      `${ADD_CLUB_FORM_FILE}: checkbox className unexpectedly changed — expected "${checkboxClass}" to appear exactly twice`
    ).toBe(2);
    expect(checkboxClass, "checkbox className must not reference inputCls").not.toContain("inputCls");
    expect(checkboxClass, "checkbox className must not have gained text-base").not.toContain("text-base");
  });
});

describe("Goals / Add Club forms — no zoom restriction or overflow workaround introduced", () => {
  it("no viewport zoom restriction is introduced in either form or its page", () => {
    for (const file of [GOALS_FORM_FILE, ADD_CLUB_FORM_FILE, GOALS_PAGE_FILE, ADD_CLUB_PAGE_FILE]) {
      const source = readSource(file);
      expect(source, `${file}: unexpected maximumScale`).not.toContain("maximumScale");
      expect(source, `${file}: unexpected maximum-scale`).not.toContain("maximum-scale");
      expect(source, `${file}: unexpected user-scalable=no`).not.toContain("user-scalable=no");
    }
  });

  it("no overflow-x-hidden or w-screen workaround is introduced in either form", () => {
    for (const file of [GOALS_FORM_FILE, ADD_CLUB_FORM_FILE]) {
      const source = readSource(file);
      expect(source, `${file}: unexpected overflow-x-hidden`).not.toContain("overflow-x-hidden");
      expect(source, `${file}: unexpected w-screen`).not.toContain("w-screen");
    }
  });
});

// ============================================================================
// VirtualBag — ClubRow action button minimum touch targets (RW2-S6)
// ============================================================================

// Reuses VIRTUAL_BAG_FILE and isolateClubRowSource, already defined above in
// the RW2-S2 section — no duplicate file constant or isolation helper is
// introduced for the same component.

/**
 * Within an already-isolated ClubRow source, locates the unique <button>
 * opening tag whose onClick handler is the given callback marker (e.g.
 * "onClick={onFitting}"), and returns the complete opening tag text (from
 * "<button" through its closing ">"). Scoped to the actual interactive
 * <button> element — not its parent action-container <div> — by walking
 * backward from the unique callback marker to the nearest preceding
 * "<button", then forward to the tag's closing ">".
 *
 * None of the attribute values on these buttons (title, aria-label,
 * className) contain a literal ">" character, so the first ">" after the
 * callback marker is guaranteed to be the opening tag's own closer.
 */
function extractButtonOpeningTag(clubRowSource: string, callbackMarker: string, fileLabel: string): string {
  const markerOccurrences = clubRowSource.split(callbackMarker).length - 1;
  expect(markerOccurrences, `${fileLabel}: expected exactly one "${callbackMarker}" marker, found ${markerOccurrences}`).toBe(1);

  const markerIdx = clubRowSource.indexOf(callbackMarker);
  const tagStart = clubRowSource.lastIndexOf("<button", markerIdx);
  expect(tagStart, `${fileLabel}: could not find a preceding "<button" for "${callbackMarker}"`).toBeGreaterThanOrEqual(0);

  const tagEnd = clubRowSource.indexOf(">", markerIdx);
  expect(tagEnd, `${fileLabel}: could not find the closing ">" of the <button> opening tag for "${callbackMarker}"`).toBeGreaterThan(tagStart);

  return clubRowSource.slice(tagStart, tagEnd + 1);
}

/** Extracts the className value from an already-isolated <button> opening tag. */
function extractButtonClassName(buttonOpeningTag: string, fileLabel: string): string {
  const match = buttonOpeningTag.match(/className="([^"]*)"/);
  expect(match, `${fileLabel}: could not extract className from the <button> opening tag`).not.toBeNull();
  return match![1];
}

describe("VirtualBag — ClubRow action button minimum touch targets", () => {
  it("the Fit button opening tag is uniquely located via its onFitting callback", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onFitting}", VIRTUAL_BAG_FILE);
    expect(tag, `${VIRTUAL_BAG_FILE}: Fit button opening tag unexpectedly empty`).toBeTruthy();
  });

  it("the Remove button opening tag is uniquely located via its onRemove callback", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onRemove}", VIRTUAL_BAG_FILE);
    expect(tag, `${VIRTUAL_BAG_FILE}: Remove button opening tag unexpectedly empty`).toBeTruthy();
  });

  it("the Edit button opening tag is uniquely located via its onEdit callback", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onEdit}", VIRTUAL_BAG_FILE);
    expect(tag, `${VIRTUAL_BAG_FILE}: Edit button opening tag unexpectedly empty`).toBeTruthy();
  });

  it("the Edit button carries min-h-11 and min-w-11 directly, alongside its full existing token set", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onEdit}", VIRTUAL_BAG_FILE);
    const tokens = extractButtonClassName(tag, VIRTUAL_BAG_FILE).split(/\s+/).filter(Boolean);
    for (const required of [
      "inline-flex", "min-h-11", "min-w-11", "items-center", "justify-center",
    ]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: Edit button missing "${required}"`).toContain(required);
    }
  });

  it("the Fit button carries min-h-11 and min-w-11 directly, alongside its full existing token set", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onFitting}", VIRTUAL_BAG_FILE);
    const cls = extractButtonClassName(tag, VIRTUAL_BAG_FILE);
    const tokens = cls.split(/\s+/).filter(Boolean);
    for (const required of [
      "flex", "min-h-11", "min-w-11", "items-center", "justify-center",
      "gap-1", "px-2", "py-1", "bg-indigo-600", "hover:bg-indigo-500",
      "text-white", "text-xs", "font-medium", "rounded-lg", "transition-colors",
    ]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: Fit button missing "${required}" — found "${cls}"`).toContain(required);
    }
  });

  it("the Remove button carries min-h-11 and min-w-11 directly, alongside its full existing token set", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onRemove}", VIRTUAL_BAG_FILE);
    const cls = extractButtonClassName(tag, VIRTUAL_BAG_FILE);
    const tokens = cls.split(/\s+/).filter(Boolean);
    for (const required of [
      "inline-flex", "min-h-11", "min-w-11", "items-center", "justify-center",
      "p-1.5", "text-slate-400", "hover:text-red-400", "transition-colors",
      "rounded-lg", "hover:bg-red-400/10",
    ]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: Remove button missing "${required}" — found "${cls}"`).toContain(required);
    }
  });

  // GJ-PARALLEL-02: renamed for what it does (opens swing analysis); the label is now visible at every width.
  it("the Fit (analysis) button retains its exact title, aria-label, Zap icon size, and visible Analyze label", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onFitting}", VIRTUAL_BAG_FILE);
    expect(tag, `${VIRTUAL_BAG_FILE}: Fit button title changed`).toContain('title="Analyze a swing with this club"');
    expect(tag, `${VIRTUAL_BAG_FILE}: Fit button aria-label changed`).toContain("aria-label={`Analyze a swing with ${clubDisplayName(club)}`}");

    const tagEndIdx = clubRow.indexOf(tag) + tag.length;
    const body = clubRow.slice(tagEndIdx, tagEndIdx + 200);
    expect(body, `${VIRTUAL_BAG_FILE}: Zap icon size changed`).toContain('<Zap className="w-3 h-3" />');
    expect(body, `${VIRTUAL_BAG_FILE}: the visible Analyze label changed`).toContain("<span>Analyze</span>");
  });

  it("the Remove button retains its exact title, aria-label, and Trash2 icon size", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const tag = extractButtonOpeningTag(clubRow, "onClick={onRemove}", VIRTUAL_BAG_FILE);
    expect(tag, `${VIRTUAL_BAG_FILE}: Remove button title changed`).toContain('title="Remove from bag"');
    expect(tag, `${VIRTUAL_BAG_FILE}: Remove button aria-label changed`).toContain("aria-label={`Remove ${clubDisplayName(club)} from bag`}");

    const tagEndIdx = clubRow.indexOf(tag) + tag.length;
    const body = clubRow.slice(tagEndIdx, tagEndIdx + 100);
    expect(body, `${VIRTUAL_BAG_FILE}: Trash2 icon size changed`).toContain('<Trash2 className="w-3.5 h-3.5" />');
  });

  it("neither button opening tag introduces hidden, invisible, opacity-0, or hover-gated visibility", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const fitTag = extractButtonOpeningTag(clubRow, "onClick={onFitting}", VIRTUAL_BAG_FILE);
    const editTag = extractButtonOpeningTag(clubRow, "onClick={onEdit}", VIRTUAL_BAG_FILE);
    const removeTag = extractButtonOpeningTag(clubRow, "onClick={onRemove}", VIRTUAL_BAG_FILE);
    for (const tag of [fitTag, editTag, removeTag]) {
      for (const forbidden of ["hidden", "invisible", "opacity-0", "group-hover:"]) {
        expect(tag, `${VIRTUAL_BAG_FILE}: unexpected "${forbidden}" on a button opening tag — found "${tag}"`).not.toContain(forbidden);
      }
    }
  });

  it("the action wrapper retains its exact class contract and did not receive the target-size classes", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    const wrapperClass = findActionContainerClassName(clubRow);
    const tokens = wrapperClass.split(/\s+/).filter(Boolean);
    // AG-WEB-READY-10-P21: shrink-0 applies from lg only (below lg the actions wrap inside the row; see above)
    for (const required of ["flex", "flex-wrap", "items-center", "gap-1", "lg:shrink-0", "ml-1"]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: action wrapper missing "${required}" — found "${wrapperClass}"`).toContain(required);
    }
    for (const forbidden of ["min-h-11", "min-w-11"]) {
      expect(tokens, `${VIRTUAL_BAG_FILE}: minimum-target classes were incorrectly applied to the wrapper instead of the buttons`).not.toContain(forbidden);
    }
  });

  it("both buttons remain conditionally rendered with unchanged callback wiring", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "{onFitting && ("`).toContain("{onFitting && (");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "onClick={onFitting}"`).toContain("onClick={onFitting}");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "{onRemove && ("`).toContain("{onRemove && (");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "onClick={onRemove}"`).toContain("onClick={onRemove}");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "{onEdit && ("`).toContain("{onEdit && (");
    expect(clubRow, `${VIRTUAL_BAG_FILE}: missing "onClick={onEdit}"`).toContain("onClick={onEdit}");
  });

  it("no confirmation dialog or new deletion-confirmation flow was introduced", () => {
    const clubRow = isolateClubRowSource(readSource(VIRTUAL_BAG_FILE));
    for (const forbidden of ["confirm(", "window.confirm", "<Dialog", "<Modal"]) {
      expect(clubRow, `${VIRTUAL_BAG_FILE}: unexpected "${forbidden}" — a confirmation flow must not be introduced in this slice`).not.toContain(forbidden);
    }
  });
});

// ============================================================================
// AnalyzePage — fail-closed browser preprocessing contract
//
// These are SOURCE/STATIC CONTRACT assertions. They prove the shape of the
// preprocessing code on the reachable /analyze route. They do NOT and cannot
// prove real browser behaviour — MediaRecorder/captureStream availability,
// mobile video decode, and physical device rendering remain separate
// real-device verification work.
// ============================================================================

/** Isolates the `getTrimmedBlob` implementation so assertions below cannot be
 *  satisfied (or tripped) by unrelated code elsewhere in the 800-line page. The
 *  body runs from the declaration to the start of the next top-level member,
 *  `dbRowToResult`, which immediately follows it in source order. */
function isolateGetTrimmedBlobSource(source: string): string {
  const startMarker = "const getTrimmedBlob";
  const startIdx = source.indexOf(startMarker);
  expect(startIdx, `${ANALYZE_PAGE_FILE}: could not locate "${startMarker}"`).toBeGreaterThanOrEqual(0);

  const endMarker = "function dbRowToResult";
  const endIdx = source.indexOf(endMarker, startIdx);
  expect(endIdx, `${ANALYZE_PAGE_FILE}: could not locate "${endMarker}" after "${startMarker}"`).toBeGreaterThan(startIdx);

  return source.slice(startIdx, endIdx);
}

/** Isolates the executable `preprocessingRequired` predicate — the parenthesized
 *  expression only, with `//` line comments stripped — so capability assertions
 *  test code rather than surrounding explanatory prose. */
function isolatePreprocessingRequiredPredicate(source: string): string {
  const block = isolateGetTrimmedBlobSource(source);
  const match = block.match(/const preprocessingRequired = !\(([\s\S]*?)\);/);
  expect(match, `${ANALYZE_PAGE_FILE}: could not locate the "const preprocessingRequired = !( … );" predicate`).not.toBeNull();
  return match![1]
    .split("\n")
    .map((line) => (line.indexOf("//") === -1 ? line : line.slice(0, line.indexOf("//"))))
    .join("\n")
    .trim();
}

/** Isolates the `cleanup` helper inside `getTrimmedBlob` so terminal-lifecycle
 *  assertions cannot be satisfied by the separate success/failure code paths. */
function isolateCleanupSource(source: string): string {
  const block = isolateGetTrimmedBlobSource(source);
  const startMarker = "const cleanup = () => {";
  const startIdx = block.indexOf(startMarker);
  expect(startIdx, `${ANALYZE_PAGE_FILE}: could not locate "${startMarker}"`).toBeGreaterThanOrEqual(0);

  const endMarker = "const succeed";
  const endIdx = block.indexOf(endMarker, startIdx);
  expect(endIdx, `${ANALYZE_PAGE_FILE}: could not locate "${endMarker}" after the cleanup helper`).toBeGreaterThan(startIdx);

  return block.slice(startIdx, endIdx);
}

/** Isolates the `seeked` handler, including the `video.play().then(...)`
 *  continuation it schedules. */
function isolateSeekedHandlerSource(source: string): string {
  const block = isolateGetTrimmedBlobSource(source);
  const startMarker = "const onSeeked = () => {";
  const startIdx = block.indexOf(startMarker);
  expect(startIdx, `${ANALYZE_PAGE_FILE}: could not locate "${startMarker}"`).toBeGreaterThanOrEqual(0);

  const endMarker = 'video.addEventListener("seeked"';
  const endIdx = block.indexOf(endMarker, startIdx);
  expect(endIdx, `${ANALYZE_PAGE_FILE}: could not locate "${endMarker}" after the seeked handler`).toBeGreaterThan(startIdx);

  return block.slice(startIdx, endIdx);
}

/** Isolates `startAnalysis` so ordering assertions are scoped to the real
 *  submission flow rather than to similar strings elsewhere in the file. */
function isolateStartAnalysisSource(source: string): string {
  const startMarker = "const startAnalysis";
  const startIdx = source.indexOf(startMarker);
  expect(startIdx, `${ANALYZE_PAGE_FILE}: could not locate "${startMarker}"`).toBeGreaterThanOrEqual(0);

  const endMarker = "const setTime";
  const endIdx = source.indexOf(endMarker, startIdx);
  expect(endIdx, `${ANALYZE_PAGE_FILE}: could not locate "${endMarker}" after "${startMarker}"`).toBeGreaterThan(startIdx);

  return source.slice(startIdx, endIdx);
}

describe("AnalyzePage — small/untrimmed direct-file fast path is preserved", () => {
  it("retains all three fast-path conditions", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    for (const condition of [
      "trimStart === 0",
      "Math.abs(trimEnd - duration) < 0.1",
      "file.size <= MAX_ANALYSIS_VIDEO_BYTES",
    ]) {
      expect(block, `${ANALYZE_PAGE_FILE}: fast-path condition "${condition}" was removed or altered`).toContain(condition);
    }
  });

  it("still returns the original File directly for the fast path", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: the direct "return file;" fast path must be preserved`).toContain("return file;");
  });

  it("does not gate the fast path on any transcoding capability", () => {
    // Assert against the EXECUTABLE predicate, not raw source before the fast
    // path — the latter also spans explanatory comment prose, which legitimately
    // names the capabilities the fast path must not depend on.
    const predicate = isolatePreprocessingRequiredPredicate(readSource(ANALYZE_PAGE_FILE));
    for (const gate of ["MediaRecorder", "captureStream", "getContext"]) {
      expect(predicate, `${ANALYZE_PAGE_FILE}: "${gate}" must not gate the small/untrimmed fast path — predicate is "${predicate}"`).not.toContain(gate);
    }
  });

  it("evaluates the fast path before any preprocessing capability is touched", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    const order: [string, number][] = [
      ["const preprocessingRequired", block.indexOf("const preprocessingRequired")],
      ["if (!preprocessingRequired)", block.indexOf("if (!preprocessingRequired)")],
      ["return file;", block.indexOf("return file;")],
      ["setIsTrimming(true)", block.indexOf("setIsTrimming(true)")],
      ["captureStream", block.indexOf("(canvas as any).captureStream")],
      ["new MediaRecorder", block.indexOf("new MediaRecorder")],
    ];
    for (const [label, idx] of order) {
      expect(idx, `${ANALYZE_PAGE_FILE}: getTrimmedBlob is missing "${label}"`).toBeGreaterThanOrEqual(0);
    }
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1][1],
        `${ANALYZE_PAGE_FILE}: "${order[i - 1][0]}" must appear before "${order[i][0]}"`,
      ).toBeLessThan(order[i][1]);
    }
  });

  it("keeps the 15-second requested-segment guard unchanged", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    expect(source, `${ANALYZE_PAGE_FILE}: MAX_SEGMENT_SECONDS must remain 15`).toContain("const MAX_SEGMENT_SECONDS = 15;");
  });
});

describe("AnalyzePage — required preprocessing fails closed", () => {
  it("contains no silent resolve-original-file fallback", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: a silent "resolve(file)" fallback would upload a different clip than the one requested`).not.toContain("resolve(file)");
  });

  it("exposes an explicit rejection path for preprocessing failure", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: the preprocessing promise must be rejectable`).toMatch(/new Promise<Blob>\(\s*\(resolve,\s*reject\)/);
    expect(block, `${ANALYZE_PAGE_FILE}: missing a reject(...) failure path`).toContain("reject(");
  });

  it("routes every synchronous failure branch through the fail-closed helper", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    for (const branch of ["if (!ctx) { fail(); return; }", "if (!stream) { fail(); return; }", "catch { fail(); }"]) {
      expect(block, `${ANALYZE_PAGE_FILE}: expected failure branch "${branch}"`).toContain(branch);
    }
  });

  it("provides an asynchronous MediaRecorder error terminal path", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: missing recorder.onerror terminal path`).toContain("recorder.onerror");
  });

  it("cannot leave the preprocessing promise unsettled", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: missing single-settlement guard`).toContain("let settled = false;");
    expect(block, `${ANALYZE_PAGE_FILE}: missing absolute watchdog backstop`).toContain("watchdog = setTimeout(fail");
  });

  it("clears the trimming busy state on every exit", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: cleanup must clear isTrimming`).toContain("setIsTrimming(false);");
  });

  // ── Terminal lifecycle: nothing may keep running after settlement ────────
  it("cleanup owns the pending seeked listener and removes it", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    const cleanup = isolateCleanupSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: missing a cleanup-visible seeked-handler holder`).toContain("let seekedHandler");
    expect(cleanup, `${ANALYZE_PAGE_FILE}: cleanup must remove the pending seeked listener`).toContain('video.removeEventListener("seeked", seekedHandler)');
  });

  it("removes the seeked listener before restoring currentTime", () => {
    const cleanup = isolateCleanupSource(readSource(ANALYZE_PAGE_FILE));
    const removeIdx = cleanup.indexOf('removeEventListener("seeked"');
    const restoreIdx = cleanup.indexOf("currentTime = trimStart");
    expect(removeIdx, `${ANALYZE_PAGE_FILE}: cleanup does not remove the seeked listener`).toBeGreaterThanOrEqual(0);
    expect(restoreIdx, `${ANALYZE_PAGE_FILE}: cleanup does not restore currentTime`).toBeGreaterThanOrEqual(0);
    expect(removeIdx, `${ANALYZE_PAGE_FILE}: the seeked listener must be removed before currentTime restoration, otherwise cleanup can re-trigger it`).toBeLessThan(restoreIdx);
  });

  it("cleanup terminates preprocessing playback before restoring state", () => {
    const cleanup = isolateCleanupSource(readSource(ANALYZE_PAGE_FILE));
    const pauseIdx = cleanup.indexOf("video.pause()");
    const restoreIdx = cleanup.indexOf("playbackRate = 1");
    expect(pauseIdx, `${ANALYZE_PAGE_FILE}: cleanup must pause the video`).toBeGreaterThanOrEqual(0);
    expect(restoreIdx, `${ANALYZE_PAGE_FILE}: cleanup does not restore playbackRate`).toBeGreaterThanOrEqual(0);
    expect(pauseIdx, `${ANALYZE_PAGE_FILE}: playback must be paused before playback state is restored`).toBeLessThan(restoreIdx);
  });

  it("cleanup can stop an active recorder, guarded by state and exception containment", () => {
    const block = isolateGetTrimmedBlobSource(readSource(ANALYZE_PAGE_FILE));
    const cleanup = isolateCleanupSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: missing a cleanup-visible recorder holder`).toContain("let activeRecorder");
    expect(block, `${ANALYZE_PAGE_FILE}: the recorder holder is never assigned`).toContain("activeRecorder = recorder;");
    expect(cleanup, `${ANALYZE_PAGE_FILE}: cleanup must check recorder state before stopping`).toContain('activeRecorder.state !== "inactive"');
    expect(cleanup, `${ANALYZE_PAGE_FILE}: cleanup must stop an active recorder`).toContain("activeRecorder.stop()");
    expect(cleanup, `${ANALYZE_PAGE_FILE}: the cleanup recorder.stop() must be exception-contained`).toMatch(/try\s*\{\s*activeRecorder\.stop\(\);\s*\}\s*catch/);
  });

  it("guards the seeked callback against an already-settled operation", () => {
    const handler = isolateSeekedHandlerSource(readSource(ANALYZE_PAGE_FILE));
    const guardIdx = handler.indexOf("if (settled) return;");
    const playIdx = handler.indexOf("video.play()");
    expect(guardIdx, `${ANALYZE_PAGE_FILE}: the seeked callback must bail out when already settled`).toBeGreaterThanOrEqual(0);
    expect(playIdx, `${ANALYZE_PAGE_FILE}: the seeked callback no longer calls video.play()`).toBeGreaterThanOrEqual(0);
    expect(guardIdx, `${ANALYZE_PAGE_FILE}: the settlement guard must precede video.play()`).toBeLessThan(playIdx);
  });

  it("guards the play().then continuation before starting the recorder or timers", () => {
    const handler = isolateSeekedHandlerSource(readSource(ANALYZE_PAGE_FILE));
    const thenIdx = handler.indexOf("video.play().then(");
    expect(thenIdx, `${ANALYZE_PAGE_FILE}: missing the video.play().then continuation`).toBeGreaterThanOrEqual(0);
    const continuation = handler.slice(thenIdx);

    const guardIdx = continuation.indexOf("if (settled) return;");
    const startIdx = continuation.indexOf("recorder.start(");
    const intervalIdx = continuation.indexOf("setInterval(");
    const timeoutIdx = continuation.indexOf("timeout = setTimeout(");

    expect(guardIdx, `${ANALYZE_PAGE_FILE}: the play() continuation must bail out when already settled`).toBeGreaterThanOrEqual(0);
    for (const [label, idx] of [["recorder.start(", startIdx], ["setInterval(", intervalIdx], ["timeout = setTimeout(", timeoutIdx]] as [string, number][]) {
      expect(idx, `${ANALYZE_PAGE_FILE}: the play() continuation is missing "${label}"`).toBeGreaterThanOrEqual(0);
      expect(guardIdx, `${ANALYZE_PAGE_FILE}: the settlement guard must precede "${label}"`).toBeLessThan(idx);
    }
  });

  it("surfaces an actionable user-facing message without naming an unsupported browser", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    expect(source, `${ANALYZE_PAGE_FILE}: missing the preprocessing failure message constant`).toContain("PREPROCESSING_FAILED_MESSAGE");
    for (const forbidden of ["Safari", "Chrome", "iOS", "Android", "not supported", "unsupported"]) {
      expect(source, `${ANALYZE_PAGE_FILE}: the failure message must not claim a specific browser/platform is unsupported ("${forbidden}")`).not.toContain(forbidden);
    }
  });
});

describe("AnalyzePage — submission ordering is unchanged", () => {
  it("obtains the blob before any Storage upload, DB insert, or analysis call", () => {
    const block = isolateStartAnalysisSource(readSource(ANALYZE_PAGE_FILE));

    const blobIdx = block.indexOf("await getTrimmedBlob()");
    const uploadIdx = block.indexOf("await transferSelection("); // A1: the V1 signed transfer
    const videosIdx = block.indexOf('sendAppRequest("finalize"');
    // Analysis request authority closure: the pending analysis row is created by
    // the trusted server doorway, which occupies the old browser insert's step.
    const analysisIdx = block.indexOf('sendAppRequest("analyses"');
    const apiIdx = block.indexOf('sendAppRequest("analyze"');

    for (const [label, idx] of [
      ["await getTrimmedBlob()", blobIdx],
      ["await transferSelection(", uploadIdx],
      ['sendAppRequest("finalize"', videosIdx],
      ['sendAppRequest("analyses"', analysisIdx],
      ['sendAppRequest("analyze"', apiIdx],
    ] as [string, number][]) {
      expect(idx, `${ANALYZE_PAGE_FILE}: startAnalysis is missing "${label}"`).toBeGreaterThanOrEqual(0);
    }

    expect(blobIdx, `${ANALYZE_PAGE_FILE}: preprocessing must complete before Storage upload`).toBeLessThan(uploadIdx);
    expect(uploadIdx, `${ANALYZE_PAGE_FILE}: Storage upload must precede the swing_videos insert`).toBeLessThan(videosIdx);
    expect(videosIdx, `${ANALYZE_PAGE_FILE}: swing_videos must precede swing_analysis`).toBeLessThan(analysisIdx);
    expect(analysisIdx, `${ANALYZE_PAGE_FILE}: the analysis row must exist before the API call`).toBeLessThan(apiIdx);
  });

  it("keeps the analysis request body limited to the analysis id", () => {
    const block = isolateStartAnalysisSource(readSource(ANALYZE_PAGE_FILE));
    expect(block, `${ANALYZE_PAGE_FILE}: the API request body must remain unchanged in this slice`).toContain("JSON.stringify({ analysisId: analysisRow.id })");
    expect(block, `${ANALYZE_PAGE_FILE}: MediaPipe metrics must not be wired into the active path in this slice`).not.toContain("mediapipeMetrics");
  });

  it("guards the final blob only with the analysis route's own limit, never a local copy of it", () => {
    // ENT-1D D1 made the deferred guard necessary: the route now refuses a
    // video over its limit instead of analysing without it, so the page stops
    // such a clip before upload, using the one shared constant.
    const source = readSource(ANALYZE_PAGE_FILE);
    for (const forbidden of ["20 * 1024 * 1024", "20 * 1_048_576", "MAX_INLINE_VIDEO_BYTES"]) {
      expect(source, `${ANALYZE_PAGE_FILE}: no local copy of the analysis limit ("${forbidden}")`).not.toContain(forbidden);
    }
    expect(source).toContain("if (blob.size > MAX_ANALYSIS_VIDEO_BYTES) throw new Error(CLIP_TOO_LARGE_MESSAGE);");
  });

  it("does not change the upload architecture to XHR progress in this slice", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    for (const forbidden of ["XMLHttpRequest", "upload.onprogress", "createSignedUploadUrl"]) {
      expect(source, `${ANALYZE_PAGE_FILE}: upload-progress rework is deferred ("${forbidden}")`).not.toContain(forbidden);
    }
  });
});

describe("AnalyzePage — dormant pipeline remains unwired", () => {
  it("does not import SwingUploader or upload-actions", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    for (const forbidden of ["SwingUploader", "./upload-actions", "upload-actions"]) {
      expect(source, `${ANALYZE_PAGE_FILE}: the dormant submission pipeline must not be wired in this slice ("${forbidden}")`).not.toContain(forbidden);
    }
  });

  it("does not wire client MediaPipe extraction into the active route", () => {
    const source = readSource(ANALYZE_PAGE_FILE);
    for (const forbidden of ["extractSwingMetrics", "@/lib/biometrics"]) {
      expect(source, `${ANALYZE_PAGE_FILE}: MediaPipe wiring is out of scope for this slice ("${forbidden}")`).not.toContain(forbidden);
    }
  });
});

// ============================================================================
// Progress Hub — phone telemetry renderer + desktop table (RW3-S1)
// ============================================================================

// Independently defined here — not imported from the page — so a regression
// that silently drops a field from the phone renderer is caught rather than
// only self-confirmed against the page's own source.
const PROGRESS_HUB_FILE = "app/(dashboard)/dashboard/page.tsx";
const TELEMETRY_LOG_FIELDS = ["Timestamp", "Club", "Score", "Tempo", "Status"];

/**
 * Isolates the phone-only telemetry list: from the `md:hidden` <ul ...> open
 * tag through its closing </ul>.
 */
function isolateProgressHubMobileList(source: string): string {
  const startIdx = source.search(/<ul className="[^"]*md:hidden[^"]*"/);
  expect(
    startIdx,
    `${PROGRESS_HUB_FILE}: could not locate a phone-only (md:hidden) <ul> telemetry renderer`
  ).toBeGreaterThanOrEqual(0);
  const endIdx = source.indexOf("</ul>", startIdx);
  expect(
    endIdx,
    `${PROGRESS_HUB_FILE}: could not locate the closing </ul> of the phone telemetry renderer`
  ).toBeGreaterThan(startIdx);
  return source.slice(startIdx, endIdx);
}

function desktopTableWrapperClassName(source: string): string {
  const tableIdx = findSingleTableIndex(source);
  const precedingDivs = precedingDivClassNames(source, tableIdx);
  expect(
    precedingDivs.length,
    `${PROGRESS_HUB_FILE}: expected a wrapper <div> immediately before the table`
  ).toBeGreaterThan(0);
  return precedingDivs[0];
}

describe("Progress Hub — phone telemetry renderer and desktop table", () => {
  it("Progress Hub source file exists", () => {
    expect(existsSync(path.join(repoRoot, PROGRESS_HUB_FILE)), `missing file: ${PROGRESS_HUB_FILE}`).toBe(true);
  });

  it("exposes a phone-only (md:hidden) telemetry renderer", () => {
    const list = isolateProgressHubMobileList(readSource(PROGRESS_HUB_FILE));
    expect(list.length, `${PROGRESS_HUB_FILE}: phone telemetry renderer is unexpectedly empty`).toBeGreaterThan(0);
  });

  it.each(TELEMETRY_LOG_FIELDS)("phone renderer labels the %s field", (field) => {
    const list = isolateProgressHubMobileList(readSource(PROGRESS_HUB_FILE));
    expect(
      list,
      `${PROGRESS_HUB_FILE}: phone telemetry renderer no longer surfaces "${field}" — the full log dataset must stay reachable without horizontal scrolling`
    ).toContain(field);
  });

  it("phone renderer preserves the desktop value and fallback semantics", () => {
    const list = isolateProgressHubMobileList(readSource(PROGRESS_HUB_FILE));
    expect(list, "Timestamp must come from the same created_at value").toContain("swing.created_at");
    // EQ5F-A. The club identity now comes from the immutable equipment snapshot
    // first, with the legacy video string and the "Unknown" floor unchanged
    // beneath it. Asserting the whole expression keeps both halves pinned: the
    // phone renderer cannot quietly drop back to the legacy value alone, and it
    // cannot lose the final fallback either.
    expect(list, "Club identity must read the equipment snapshot before the legacy video club").toContain(
      'getHistoricalEquipmentDisplayName(swing.equipment_snapshot) ?? swing.swing_video?.club ?? "Unknown"',
    );
    expect(list, "Score must come from the same score value").toContain("swing.score");
    expect(list, "Tempo formatting/fallback must be unchanged").toContain('swing.tempo_ratio?.toFixed(1) ?? "—"');
    expect(list, "Status fallback must be unchanged").toContain('swing.status ?? "pending"');
  });

  it("phone renderer keeps each record linked to its swing detail route", () => {
    const list = isolateProgressHubMobileList(readSource(PROGRESS_HUB_FILE));
    expect(list, `${PROGRESS_HUB_FILE}: phone records must still reach the swing detail route`).toContain("/swings/${swing.id}");
  });

  it("phone renderer does not rely on a horizontal scroller or a width floor", () => {
    const list = isolateProgressHubMobileList(readSource(PROGRESS_HUB_FILE));
    expect(list, "the phone renderer must not reintroduce sideways scrolling").not.toContain("overflow-x-auto");
    expect(list, "the phone renderer must not impose a fixed width floor").not.toContain("min-w-[");
    expect(list, "the phone renderer must not be viewport-width sized").not.toContain("w-screen");
  });

  it("phone and desktop renderers read the one existing swings collection", () => {
    const source = readSource(PROGRESS_HUB_FILE);
    expect(
      (source.match(/swings\.map\(/g) ?? []).length,
      `${PROGRESS_HUB_FILE}: expected exactly two renderers mapping the same swings array`
    ).toBe(2);
    expect(
      (source.match(/await supabase/g) ?? []).length,
      `${PROGRESS_HUB_FILE}: the dual renderer must not add a second query`
    ).toBe(1);
    expect(
      (source.match(/\.from\("swing_analysis"\)/g) ?? []).length,
      `${PROGRESS_HUB_FILE}: swing_analysis must be queried exactly once`
    ).toBe(1);
  });

  it("desktop table is hidden below md and shown from md up", () => {
    const tokens = desktopTableWrapperClassName(readSource(PROGRESS_HUB_FILE)).split(/\s+/).filter(Boolean);
    expect(tokens, `${PROGRESS_HUB_FILE}: desktop table wrapper must be hidden on phones`).toContain("hidden");
    expect(tokens, `${PROGRESS_HUB_FILE}: desktop table wrapper must appear from md up`).toContain("md:block");
    expect(tokens, `${PROGRESS_HUB_FILE}: desktop table must keep its own local scroll container`).toContain("overflow-x-auto");
  });

  it.each(TELEMETRY_LOG_FIELDS)("desktop table retains the %s column header", (field) => {
    const source = readSource(PROGRESS_HUB_FILE);
    expect(
      source,
      `${PROGRESS_HUB_FILE}: desktop table lost its "${field}" column`
    ).toContain(`<th className="px-8 py-4">${field}</th>`);
  });

  it("desktop table retains its detail-link column", () => {
    const source = readSource(PROGRESS_HUB_FILE);
    expect(source, `${PROGRESS_HUB_FILE}: desktop detail link column missing`).toContain("/swings/${swing.id}");
    expect(source, `${PROGRESS_HUB_FILE}: desktop table lost its trailing chevron column`).toContain('<th className="px-8 py-4"></th>');
  });
});

// ============================================================================
// AG-WEB-READY-10-P20. Progress Hub at 200% zoom (160 and 195 CSS px wide)
// ============================================================================
//
// At 160x284 and 195x422 CSS px the heading's widest word ("Progress", 205px at 36px) ran past the page margin, Analyze Swing
// and the history heading clipped, the stat-card label icons were squeezed to nothing, Try again lost its icon, and the phone
// history records overlapped (195-220px) or clipped (160px); Filter's icon was squeezed at every phone width up to about 370px.
// The fixes are narrow-width variants: from 281px wide the heading keeps its 36px size (its line height is now 1.1, 39.6px,
// against text-4xl's 40px), and the other layout changes take effect below 320px, 256px or 220px. The icon rules (stat cards,
// Analyze Swing, Try again, Filter), the history heading's growth and Analyze Swing's centring hold at every width but change
// nothing while a label fits on one line or a row has room. The work order's browser evidence measures the painted text
// (whole, italic edge inside the page, icons whole and beside their labels, no avoidable mid-word breaks) at every listed
// width; these checks keep the source protections and the preserved structure.

/** the class tokens of the first opening tag matching `open` in `source` (a JSX className="…" string) */
function jsxClassTokens(source: string, open: RegExp, what: string): string[] {
  const tag = open.exec(source);
  expect(tag, `${PROGRESS_HUB_FILE}: ${what} not found`).not.toBeNull();
  const cls = tag![0].match(/className="([^"]*)"/);
  expect(cls, `${PROGRESS_HUB_FILE}: ${what} has no className`).not.toBeNull();
  return cls![1].split(/\s+/).filter(Boolean);
}

describe("AG-WEB-READY-10-P20 — Progress Hub at 200% zoom", () => {
  const source = readSource(PROGRESS_HUB_FILE);

  it("the heading keeps its id, focus target and words, and sizes to fit the page margins on narrow screens", () => {
    expect(source).toContain('<h1 id="progress-hub-heading" tabIndex={-1} className=');
    const h1 = jsxClassTokens(source, /<h1 id="progress-hub-heading"[^>]*>/, "the Progress Hub heading");
    expect(source).toMatch(/<h1 id="progress-hub-heading"[^>]*>\s*Progress Hub\s*<\/h1>/);
    const clamp = h1.find((c) => c.startsWith("text-[length:clamp("));
    expect(clamp, "a fluid size, not a fixed one, below md").toBe("text-[length:clamp(1.125rem,calc((100vw-4.0625rem)/6),2.25rem)]");
    // the cap is the previous text-4xl (2.25rem), so ordinary phones are unchanged; md and wider keep text-5xl
    expect(h1).toEqual(expect.arrayContaining(["md:text-5xl", "italic", "font-black", "tracking-tighter", "uppercase", "focus:outline-none"]));
    expect(h1.filter((c) => /^text-(xs|sm|base|lg|xl|\dxl)$/.test(c))).toEqual([]);
    // the width the formula subtracts (4.0625rem) is the page wrapper's horizontal padding (px-6 on each side, 3rem) plus a
    // classic scrollbar (1.0625rem, 17px), which 100vw includes on desktop browsers
    expect((source.match(/<div className="max-w-7xl mx-auto px-6 py-10">/g) ?? []).length).toBe(2);
    // the heading is never clipped or cut short to make it fit
    expect(h1.filter((c) => /^(truncate|overflow-|text-ellipsis|line-clamp-|whitespace-nowrap|max-w-)/.test(c))).toEqual([]);
  });

  it("the subtitle and Analyze Swing keep their copy, route and 44px height; Analyze Swing centres its content and narrows below 256px", () => {
    expect(source).toMatch(/<p className="text-\[10px\] font-bold uppercase tracking-\[0\.2em\] text-gray-500 mt-1">/);
    const header = source.slice(source.indexOf("function ProgressHubHeader()"));
    expect(header).toMatch(/^function ProgressHubHeader\(\)/);
    const analyze = jsxClassTokens(header, /<Link\s+href="\/analyze"\s+className="[^"]*"/, "Analyze Swing in the heading row");
    expect(analyze).toEqual(expect.arrayContaining(["min-h-11", "px-3", "min-[256px]:px-6", "py-3", "flex", "items-center", "justify-center"]));
    // the target icon keeps its 14px when the label wraps at 200% zoom (the icon element itself is pinned unchanged), and the
    // wrapped label's lines start beside the icon rather than being centred away from it
    expect(analyze).toContain("[&>svg]:shrink-0");
    expect(analyze).not.toContain("text-center");
    expect(source).toMatch(/<Target size=\{14\} \/>\s*Analyze Swing\s*<\/Link>/);
  });

  it("the stat cards keep their small label icons whole at every width (they never shrink beside a wrapping label)", () => {
    for (const icon of ["Trophy", "TrendingUp", "Activity"]) expect(source).toContain(`<${icon} size={10} className="shrink-0" />`);
    expect(source).toContain('<Trophy className="w-24 h-24 text-golf-green" />'); // the decorative background trophy is unchanged
  });

  it("Filter never shrinks and moves under the history heading only when it cannot fit beside it; the row narrows its padding below 320px and the decorative icon is left out below 256px", () => {
    const head = jsxClassTokens(source, /<div className="px-3 min-\[320px\]:px-8 py-6 border-b[^"]*"/, "the history heading row");
    expect(head).toEqual(expect.arrayContaining(["flex", "flex-wrap", "items-center", "justify-between", "gap-x-3", "gap-y-1"]));
    // no breakpoint forces one row: a row that cannot hold both wraps instead of squeezing Filter or pushing it past the card
    expect(head.some((c) => /flex-nowrap$/.test(c))).toBe(false);
    // the heading grows from zero, so the row wraps only when its longest word plus Filter no longer fit
    expect(source).toMatch(/<h3 className="flex-1 text-\[10px\] font-black italic tracking-widest text-white uppercase flex items-center gap-2">\s*<Zap /);
    // the decorative icon appears only from 256px, where the heading's longest word, the icon and Filter fit on one row
    expect(source).toContain('<Zap size={12} className="text-golf-green hidden min-[256px]:block shrink-0" />');
    expect(source).toMatch(/Recent Telemetry Logs\s*<\/h3>/);
    // the Filter control keeps its 44px target and never shrinks; below 320px, where the row's padding is 12px, it reaches only
    // 8px into that padding so its focus ring stays inside the card's clipping edge (the base's 12px from 320px)
    expect(source).toMatch(/<button type="button" className="inline-flex items-center justify-center gap-2 min-h-11 min-w-11 shrink-0 px-3 -mr-2 min-\[320px\]:-mr-3 rounded-xl /);
    expect(source).toMatch(/<Filter size=\{12\} \/>\s*Filter\s*<\/button>/);
  });

  it("a phone history record never overlaps: the status wraps under the timestamp when needed and the fields stack below 320px", () => {
    const list = isolateProgressHubMobileList(source);
    expect(list).toMatch(/className="block px-3 min-\[256px\]:px-5 py-4 /);
    expect(list).toContain('<div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-3">');
    // below 320px a wrapped status is left-aligned like the stacked fields; from 320px it keeps to the right edge, as on one row
    // (AG-WEB-READY-10-P20-A1: and it is never wider than the record)
    expect(list).toContain('<div className="shrink-0 max-w-full text-left min-[320px]:text-right min-[320px]:ml-auto">');
    // three columns only from 320px, the base layout at ordinary phone widths (ordinary club names fit their column; a single
    // word wider than a third of the record still breaks inside its column there, as on the base); below 320px the fields
    // stack, so a word as wide as the record fits on its own line
    expect(list).toContain('<div className="grid grid-cols-1 min-[320px]:grid-cols-3 gap-3 mt-4">');
    expect(list).not.toMatch(/"grid grid-cols-3 /);
  });

  it("AG-WEB-READY-10-P20-A1: a long status (\"Not analyzed yet\", \"Status unavailable\") wraps between whole words inside the record at 200% zoom; its type is unchanged", () => {
    const list = isolateProgressHubMobileList(source);
    const chip = list.match(/<p className="[^"]*">Status<\/p>\s*<span className="([^"]*)">/)?.[1]?.split(/\s+/) ?? [];
    // capped at the record's width (the record is 86px wide inside at 160px), so the chip wraps between words instead of
    // running past the card's clipping edge; a word that still cannot fit breaks rather than being cut off
    // (AG-WEB-READY-10-P21: in gray-400, legible at 4.5:1 or more on the chip's composited surface; gray-600 measured 1.9:1)
    expect(chip).toEqual(expect.arrayContaining(["inline-block", "max-w-full", "break-words", "py-1", "border", "border-white/5", "bg-white/5", "text-gray-400"]));
    expect(chip.filter((c) => /^text-gray-[5-9]00$/.test(c))).toEqual([]);
    // below 220px the side padding is 4px and the letter-spacing the tab bar's narrow one, so every status word the resolver
    // returns stays whole (the widest, "Interrupted" and "unavailable", measure about 74px and 73px there in the fallback face,
    // against 76px of room); from 220px the base's 12px padding and widest letter-spacing
    expect(chip).toEqual(expect.arrayContaining(["px-1", "min-[220px]:px-3", "tracking-wide", "min-[220px]:tracking-widest"]));
    expect(chip.filter((c) => /^(px-|tracking-)/.test(c.split(":").pop()!)).sort()).toEqual(["min-[220px]:px-3", "min-[220px]:tracking-widest", "px-1", "tracking-wide"].sort());
    // rounded-xl keeps wrapped lines inside the corners; on one line (23.5px tall) it draws the same curve as rounded-full;
    // wrapped lines are centred in the chip (a single line fills its chip, so it is unchanged)
    expect(chip).toContain("rounded-xl");
    expect(chip).not.toContain("rounded-full");
    expect(chip).toContain("text-center");
    // the same 9px black uppercase type: nothing smaller, no truncation, no single-line forcing or scrolling
    expect(chip).toEqual(expect.arrayContaining(["text-[9px]", "font-black", "uppercase"]));
    expect(chip.filter((c) => /^(truncate|text-ellipsis|text-clip|whitespace-|overflow-|line-clamp|text-\[[0-8](\.\d+)?px\]|text-xs)/.test(c.split(":").pop()!))).toEqual([]);
    expect(list).toMatch(/border border-white\/5">\s*\{jobLabel\(swing\) \?\? swing\.status \?\? "pending"\}\s*<\/span>/);
  });

  it("the load-error panel's icon sits above the message below 220px and Try again keeps its icon; retry and focus handoff are unchanged", () => {
    const panel = readSource("components/dashboard/ProgressHubLoadError.tsx");
    expect(panel).toContain('rounded-4xl px-3 min-[220px]:px-6 py-5 mb-10');
    expect(panel).toContain('<div key={failures} role="alert" className="flex flex-col min-[220px]:flex-row items-start gap-2 min-[220px]:gap-3 flex-1 min-w-0">');
    expect(panel).toContain('className="text-red-400 shrink-0 mt-0.5" aria-hidden="true"');
    expect(panel).toContain('document.getElementById("progress-hub-heading")?.focus();');
    expect(panel).toContain("startTransition(() => router.refresh());");
    // Try again keeps its icon whole: the icon never shrinks, and the label wraps between its words when the panel is narrow,
    // its lines starting beside the icon
    expect(panel).toMatch(/onClick=\{retry\}[\s\S]*className="shrink-0 inline-flex items-center justify-center gap-2 \[&>svg\]:shrink-0 text-left min-h-11 min-w-11 px-1\.5 min-\[220px\]:px-5 /);
    expect(panel).toContain('<RotateCcw size={14} aria-hidden="true" />');
  });
});

// ============================================================================
// Telemetry swing estimates — narrow-screen containment (RW3-S1, S6-R1)
// ============================================================================
//
// S6-R1 removed the Equipment Optimizer (estimates from video cannot support
// shaft, driver or ball advice), so its header containment no longer applies.
// The same narrow-screen intent now covers the estimate cards that replaced
// the metric cards: they wrap rather than clip, shrink without squeezing, and
// truncate nothing.

/** Isolates the EstimateCard component. */
function isolateEstimateCard(source: string): string {
  const startMarker = "function EstimateCard(";
  const startIdx = source.indexOf(startMarker);
  expect(startIdx, `${TELEMETRY_PAGE_FILE}: could not locate "${startMarker}"`).toBeGreaterThanOrEqual(0);
  const endIdx = source.indexOf("\n}\n", startIdx);
  expect(endIdx, `${TELEMETRY_PAGE_FILE}: could not find the end of EstimateCard`).toBeGreaterThan(startIdx);
  return source.slice(startIdx, endIdx);
}

describe("Telemetry swing estimates — narrow-screen containment", () => {
  it("the estimate row wraps instead of clipping", () => {
    const source = readSource(TELEMETRY_PAGE_FILE);
    const row = source.indexOf("{log.estimates.map((metric) => (");
    expect(row, `${TELEMETRY_PAGE_FILE}: could not locate the estimate row`).toBeGreaterThan(0);
    const container = source.slice(source.lastIndexOf("<div", row), row);
    expect(container, "estimate row must be a wrapping flex row").toContain('className="flex flex-wrap gap-3"');
  });

  it("each card shares the row and keeps a readable minimum width", () => {
    const card = isolateEstimateCard(readSource(TELEMETRY_PAGE_FILE));
    expect(card).toContain("flex-1 min-w-[130px]");
  });

  it("an estimate card truncates nothing to fit", () => {
    const card = isolateEstimateCard(readSource(TELEMETRY_PAGE_FILE));
    expect(card).not.toContain("truncate");
    for (const part of ["{metric.display}", "{metric.label}", "{metric.sourceLabel}"]) {
      expect(card, `estimate card lost ${part}`).toContain(part);
    }
  });

  it("the Equipment Optimizer and its derived advice stay removed", () => {
    const source = readSource(TELEMETRY_PAGE_FILE);
    for (const removed of ["function EquipmentOptimizer(", "Equipment Optimizer Insight", "hipSpeedIndex", "HSI", "Shaft Flex", "Driver Config", "Ball Spec"]) {
      expect(source, `${TELEMETRY_PAGE_FILE}: removed optimizer element returned: ${removed}`).not.toContain(removed);
    }
  });
});

// AG-WEB-READY-10-P24-A1, P25: with a clip open from lg, the workspace's preview, action and timeline (and the club row before xl) fit one screen. The drawn
// geometry is measured in a real browser by the work order's evidence run; these checks pin the classes it depends on.
describe("Analyze Swing — tablet preview fits one screen between lg and xl, and the workspace from xl", () => {
  const RANGE = "lg:max-xl:";
  const WIDE = "lg:";
  const classesAt = (source: string, anchor: string): string[] => {
    const at = source.indexOf(anchor);
    expect(at, `${ANALYZE_PAGE_FILE}: could not locate ${anchor}`).toBeGreaterThanOrEqual(0);
    expect(source.indexOf(anchor, at + 1), `${ANALYZE_PAGE_FILE}: ${anchor} is not unique`).toBe(-1);
    const quoted = source.slice(at + anchor.length).match(/className=(?:\{previewUrl \? )?"([^"]*)"/);
    expect(quoted, `${ANALYZE_PAGE_FILE}: no class list after ${anchor}`).not.toBeNull();
    return quoted![1].split(/\s+/).filter(Boolean);
  };
  const ranged = (tokens: string[], range = RANGE) => tokens.filter((x) => x.startsWith(range)).map((x) => x.slice(range.length)).sort();
  const WRAPPER = "wrapper adds no box. */}";
  const PREVIEW = "        ) : (\n          <div className=\"flex-1 relative";
  const source = readSource(ANALYZE_PAGE_FILE).replace(/\r\n/g, "\n");

  it("one wrapper gives the workspace a minimum of the small viewport's height, and no box anywhere else", () => {
    const tokens = classesAt(source, WRAPPER);
    expect(tokens.filter((x) => !x.startsWith(RANGE))).toEqual(["contents"]);
    expect(ranged(tokens)).toEqual(["flex", "flex-col", "min-h-screen", "min-h-svh", "pb-[env(safe-area-inset-bottom)]"]);
    expect(source.slice(source.indexOf(WRAPPER), source.indexOf("EQ4-S1 Mobile Club Context Panel"))).toContain('" : "contents"}>');
  });

  it("the preview takes the space that is left, and may grow past the screen instead of clipping", () => {
    expect(source.split(PREVIEW)).toHaveLength(2);
    expect(ranged(source.split(PREVIEW)[1].split('"')[0].split(/\s+/), WIDE)).toEqual(["basis-0", "overflow-visible"]);
  });

  it("the whole frame is drawn inside that space without cropping", () => {
    const at = source.indexOf(PREVIEW);
    const frame = source.slice(at + PREVIEW.length).match(/<div className="([^"]*)"\n\s*style=\{\{ aspectRatio: videoAspect \?\? "auto" \}\}>/);
    expect(frame).not.toBeNull();
    expect(ranged(frame![1].split(/\s+/), WIDE)).toEqual(["basis-0", "grow", "max-h-none", "min-h-56", "w-full"]);
    const video = classesAt(source, "<video ref={videoRef}");
    expect(video).toContain("object-contain");
    expect(ranged(video, WIDE)).toEqual(["absolute", "h-full", "inset-0", "w-full"]);
  });

  it("the action follows the frame in the flow from lg, and stays an overlay below it", () => {
    const tokens = classesAt(source, "never covers the golfer) */}");
    expect(tokens.filter((x) => !x.startsWith(WIDE))).toEqual(["absolute", "bottom-4", "left-4", "right-4", "z-40"]);
    expect(ranged(tokens, WIDE)).toEqual(["p-4", "shrink-0", "static", "w-full"]);
  });

  it("P25: from xl the telemetry card sits above the video in the flow instead of over it", () => {
    const card = classesAt(source, "so it does not cover the golfer) */}");
    expect(card.filter((x) => !x.startsWith("xl:"))).toEqual(["absolute", "top-4", "left-4", "z-30"]);
    expect(ranged(card, "xl:")).toEqual(["order-first", "p-4", "self-start", "shrink-0", "static"]);
  });

  it("P25: from xl the workspace column scrolls when its content is taller, and the timeline is never squeezed", () => {
    const left = getAnalyzePageLayoutClasses(source).left.split(/\s+/);
    expect(left).toContain("xl:overflow-y-auto");
    expect(left.filter((x) => /overflow-(y-)?(hidden|clip)/.test(x))).toEqual([]);
    const timeline = classesAt(source, "{/* ── Timeline Scrubber ── */}");
    expect(timeline).toEqual(expect.arrayContaining(["h-28", "xl:shrink-0"]));
    // no height is a guess at the browser's bars
    expect(source).not.toMatch(/calc\(100(vh|svh|dvh)|innerHeight|visualViewport/);
  });

  it("the order stays club, preview, action, message, timeline, results", () => {
    const order = [WRAPPER, "EQ4-S1 Mobile Club Context Panel", "<video ref={videoRef}", "{/* Action bar", "<div ref={previewErrorRef}", "Timeline Scrubber ──", "RIGHT: Results deck"].map((x) => source.indexOf(x));
    expect(order.every((x) => x >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
