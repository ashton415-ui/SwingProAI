/**
 * EQ3-S1 — the Analyze saved-club selector.
 *
 * Two kinds of coverage, deliberately separated.
 *
 * BEHAVIOURAL, for the rules that decide what a golfer's analysis records.
 * resolveInitialClubId and isSelectionStillValid are pure functions over an
 * already-fetched SavedClubsResult, so the query-parameter and revalidation
 * rules are exercised directly against real inputs — malformed, unknown,
 * foreign, archived and every non-ok status — rather than inferred from
 * substrings in an 800-line page.
 *
 * STRUCTURAL, for the wiring those rules depend on. Whether Analyze reuses the
 * one saved-club reader, keeps a single managed client, and orders submission
 * correctly cannot be observed without rendering the page, so it is asserted
 * against source — but ordering is asserted inside an isolated startAnalysis
 * body, never by searching the whole file, so adding another session lookup
 * elsewhere can neither break these tests nor quietly make them meaningless.
 *
 * WHAT "FOREIGN" AND "ARCHIVED" MEAN HERE
 * ---------------------------------------
 * Neither can appear in a SavedClubsResult at all: querySavedClubs filters by
 * the caller's user id alongside row-level security and excludes archived rows
 * in the query itself. So both reach these helpers as "an id that is not in the
 * list", which is exactly the case covered below — and exactly why every
 * rejection is indistinguishable to the caller.
 *
 * No database, no network, no Supabase client, no jsdom, no credential.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isPuttingCapturePresentation,
  isSelectionStillValid,
  resolveInitialClubId,
} from "@/lib/equipment/analyze-club-selection";
import type {
  SavedClubsResult,
  SelectableClub,
} from "@/lib/equipment/saved-clubs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

function readSource(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n");
}

const ANALYZE_PAGE = "app/(dashboard)/analyze/page.tsx";
const BAG_CLIENT = "app/(dashboard)/bag/BagPageClient.tsx";
const ANALYZE_API = "app/api/analyze-swing/route.ts";
const DB0_MIGRATION =
  "supabase/migrations/20260830162046_equipment_snapshot_active_guard_eq3_s1_db0.sql";

const analyzeSource = readSource(ANALYZE_PAGE);
const bagClientSource = readSource(BAG_CLIENT);
const analyzeApiSource = readSource(ANALYZE_API);
const db0Source = readSource(DB0_MIGRATION);
/** EQ3-S2 reads this only to prove it was not touched. */
const entitlementsSource = readSource("lib/entitlements.ts");

/**
 * The startAnalysis body, isolated by the same boundaries the other Analyze
 * suites use. Submission ordering is only meaningful inside this region.
 */
function submissionBody(): string {
  const startIdx = analyzeSource.indexOf("const startAnalysis");
  expect(startIdx).toBeGreaterThanOrEqual(0);
  const endIdx = analyzeSource.indexOf("const setTime", startIdx);
  expect(endIdx).toBeGreaterThan(startIdx);
  return analyzeSource.slice(startIdx, endIdx);
}

const submissionSource = submissionBody();

/**
 * The client-authored analysis request, isolated. Analysis request authority
 * closure moved row creation to the trusted `/api/v1/analyses` doorway, so the
 * surface through which the client could carry a database-owned value outward
 * is now that request rather than a direct `swing_analysis` INSERT.
 */
function analysisInsertSource(): string {
  const start = submissionSource.indexOf('sendAppRequest("analyses"');
  expect(start, "expected startAnalysis to request an analysis").toBeGreaterThan(-1);
  const end = submissionSource.indexOf("});", start);
  expect(end, "expected the analysis request to close").toBeGreaterThan(start);
  return submissionSource.slice(start, end);
}

/** The `/api/analyze-swing` request, isolated. */
function analysisRequestSource(): string {
  const start = submissionSource.indexOf('sendAppRequest("analyze"');
  expect(start, "expected startAnalysis to call the analysis API").toBeGreaterThan(-1);
  const end = submissionSource.indexOf("});", start);
  expect(end, "expected the analysis request to close").toBeGreaterThan(start);
  return submissionSource.slice(start, end);
}

/**
 * The two client surfaces that could carry a database-owned value outward: the
 * row the client writes, and the request it sends. EQ5C-D narrowed the old
 * whole-file string bans to these, because the client now legitimately *reads*
 * the family the server returned on a completed row. Reading what the database
 * decided is the opposite of claiming authority over it; authoring one, or
 * sending one, is still forbidden.
 */
function clientAuthoredSurfaces(): { label: string; source: string }[] {
  return [
    { label: "analysis creation request", source: analysisInsertSource() },
    { label: "analysis API request", source: analysisRequestSource() },
  ];
}

/** Everything before startAnalysis: imports, state and the selector load. */
function initializationSource(): string {
  const endIdx = analyzeSource.indexOf("const startAnalysis");
  expect(endIdx).toBeGreaterThan(0);
  return analyzeSource.slice(0, endIdx);
}

const initSource = initializationSource();

// ─── Fixtures, hand-written so no expectation is derived from the reader ──────

function club(id: string, overrides: Partial<SelectableClub> = {}): SelectableClub {
  return {
    id,
    clubType: "Iron",
    displayName: "7i · Titleist T100",
    isPrimary: false,
    ...overrides,
  };
}

const PRIMARY_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
const THIRD_ID = "33333333-3333-4333-8333-333333333333";
/** Not in any fixture list: stands in for unknown, foreign and archived ids. */
const ABSENT_ID = "99999999-9999-4999-8999-999999999999";

const OK_RESULT: SavedClubsResult = {
  status: "ok",
  clubs: [
    club(PRIMARY_ID, {
      clubType: "Driver",
      displayName: "Driver · TaylorMade Qi10",
      isPrimary: true,
    }),
    club(SECOND_ID),
    club(THIRD_ID, { clubType: "Putter", displayName: "Putter · Scotty Cameron" }),
  ],
};

const NON_OK_RESULTS: SavedClubsResult[] = [
  { status: "empty", clubs: [] },
  { status: "auth_error", clubs: [] },
  { status: "database_error", clubs: [] },
  { status: "malformed_data", clubs: [] },
];

// ─── Behavioural: resolveInitialClubId ───────────────────────────────────────

describe("resolveInitialClubId — the query parameter is a hint, never authorization", () => {
  it("returns null when there is no club_id in the URL", () => {
    expect(resolveInitialClubId(OK_RESULT, null)).toBeNull();
  });

  it("returns the exact id when it is present in an active owned result", () => {
    expect(resolveInitialClubId(OK_RESULT, SECOND_ID)).toBe(SECOND_ID);
  });

  it("returns null for an id that is not in the result", () => {
    // Unknown, another golfer's, and archived ids are all this case: none of
    // them can appear in a result the reader already scoped and filtered.
    expect(resolveInitialClubId(OK_RESULT, ABSENT_ID)).toBeNull();
  });

  it("returns null for a malformed id", () => {
    for (const malformed of ["", "not-a-uuid", "../../etc/passwd", "  ", "null", "0"]) {
      expect(resolveInitialClubId(OK_RESULT, malformed)).toBeNull();
    }
  });

  it("never repairs, trims or normalizes the query value", () => {
    // A near-miss stays a miss: matching is exact identity, not resemblance.
    expect(resolveInitialClubId(OK_RESULT, ` ${SECOND_ID} `)).toBeNull();
    expect(resolveInitialClubId(OK_RESULT, SECOND_ID.toUpperCase())).toBeNull();
  });

  it("returns null for every non-ok result, even with a well-formed id", () => {
    for (const result of NON_OK_RESULTS) {
      expect(resolveInitialClubId(result, SECOND_ID)).toBeNull();
    }
  });

  it("does not fall back to the first club", () => {
    expect(resolveInitialClubId(OK_RESULT, ABSENT_ID)).not.toBe(PRIMARY_ID);
    expect(resolveInitialClubId(OK_RESULT, null)).not.toBe(PRIMARY_ID);
  });

  it("does not fall back to the primary club", () => {
    const primaryLast: SavedClubsResult = {
      status: "ok",
      clubs: [club(SECOND_ID), club(PRIMARY_ID, { isPrimary: true })],
    };
    expect(resolveInitialClubId(primaryLast, ABSENT_ID)).toBeNull();
    expect(resolveInitialClubId(primaryLast, null)).toBeNull();
  });

  it("does not auto-select the only club in a one-club bag", () => {
    const single: SavedClubsResult = { status: "ok", clubs: [club(SECOND_ID)] };
    expect(resolveInitialClubId(single, null)).toBeNull();
    expect(resolveInitialClubId(single, ABSENT_ID)).toBeNull();
  });
});

// ─── Behavioural: isSelectionStillValid ──────────────────────────────────────

describe("isSelectionStillValid — submission-time revalidation", () => {
  it("is true only for an exact id present in an ok result", () => {
    expect(isSelectionStillValid(OK_RESULT, SECOND_ID)).toBe(true);
    expect(isSelectionStillValid(OK_RESULT, PRIMARY_ID)).toBe(true);
    expect(isSelectionStillValid(OK_RESULT, THIRD_ID)).toBe(true);
  });

  it("is false for an id that has left the active bag", () => {
    // The archive case: the club was selectable when the page loaded and is
    // simply absent from the fresh result.
    expect(isSelectionStillValid(OK_RESULT, ABSENT_ID)).toBe(false);
  });

  it("is false for every non-ok status", () => {
    for (const result of NON_OK_RESULTS) {
      expect(isSelectionStillValid(result, SECOND_ID)).toBe(false);
    }
  });

  it("fails closed rather than substituting another club", () => {
    // It returns a boolean, never a replacement id, so there is no shape in
    // which it could silently swap equipment.
    expect(typeof isSelectionStillValid(OK_RESULT, ABSENT_ID)).toBe("boolean");
  });
});

// ─── Structural: shared foundations are reused, not reimplemented ────────────

describe("EQ3-S1 Analyze — reuses the shared saved-club foundations", () => {
  it("imports the one saved-club reader rather than querying user_equipment itself", () => {
    expect(analyzeSource).toContain("querySavedClubs");
    expect(analyzeSource).toContain('from "@/lib/equipment/saved-clubs"');
    // No second query implementation may appear in the page.
    expect(analyzeSource).not.toContain("user_equipment");
    expect(analyzeSource).not.toContain("is_archived");
  });

  it("imports the shared ClubSelector rather than building another picker", () => {
    expect(analyzeSource).toContain(
      'import ClubSelector from "@/components/equipment/ClubSelector"'
    );
    expect(analyzeSource).toContain("<ClubSelector");
    expect(analyzeSource).not.toContain("<select");
    expect(analyzeSource).not.toContain("<optgroup");
  });

  it("imports the pure selection helpers", () => {
    expect(analyzeSource).toContain("resolveInitialClubId");
    expect(analyzeSource).toContain("isSelectionStillValid");
    expect(analyzeSource).toContain('from "@/lib/equipment/analyze-club-selection"');
  });

  it("reads the club_id hint through the App Router search params", () => {
    // EQ5C-D added useRouter to the same import. What this protects is that the
    // hint is read through App Router search params — not the exact member list.
    expect(analyzeSource).toMatch(
      /import \{[^}]*\buseSearchParams\b[^}]*\} from "next[/]navigation"/,
    );
    expect(analyzeSource).toContain('searchParams.get("club_id")');
  });
});

// ─── Structural: one stable managed client ───────────────────────────────────

describe("EQ3-S1 Analyze — one stable managed browser client", () => {
  it("creates the client exactly once, lazily, in a ref", () => {
    // AG-WEB-READY-03-R1-A3 (owner-approved amendment): the one client is the
    // managed browser client (its Auth: acquisition, refresh, events) with every
    // data request — the selector's read, the submission re-check, the Storage
    // upload and the swing_videos insert — bound to the account the page was
    // rendered for (lib/drill-hub-session.ts ownerBoundClient). Still created
    // exactly once, lazily, in a ref, so the selector and the submission share it.
    expect(analyzeSource.match(/createClient\(\)/g) ?? []).toHaveLength(1);
    expect(analyzeSource).toContain(
      "return ownerBoundClient(createClient(), ownerId, process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);"
    );
    expect(analyzeSource).toContain("supabaseRef.current = analyzeClientFor(ownerRef.current);");
    expect(analyzeSource).toMatch(/const\s+supabase\s*=\s*supabaseRef\.current/);
  });

  it("A3: binds the selector's read and the re-check to the rendered owner, never the first session the browser shows", () => {
    expect(analyzeSource).toContain('import { confirmOwnerSession, ownerBearer, ownerBoundClient } from "@/lib/drill-hub-session";');
    expect(analyzeSource).toContain("const ownerRef = useRef<string | null>(rendered?.ownerId ?? null);");
    // the selector reads only the rendered owner's bag: another account's session settles the panel, never a read
    const owner = initSource.indexOf("const owner = ownerRef.current;");
    const mismatch = initSource.indexOf("if (clubsUserId !== owner) {");
    const read = initSource.indexOf("querySavedClubs(supabase, { userId: clubsUserId })");
    expect(owner).toBeGreaterThan(-1);
    expect(owner).toBeLessThan(mismatch);
    expect(mismatch).toBeLessThan(read);
    expect(initSource).not.toContain("clubsUserRef");
    // a re-check refused for the owner says why, and still never substitutes a club
    expect(submissionSource).toMatch(/if \(currentClubs\.status === "auth_error"\) \{\s*const notConfirmed = await ownerNoLongerConfirmed\(\);/);
  });

  it("does not use a memo as the owner of that client", () => {
    // A memo is a cache the runtime may discard, which would hand the selector
    // load and the submission two different clients.
    expect(analyzeSource).not.toContain("useMemo");
  });

  it("keeps the managed factory and adds no alternative auth path", () => {
    expect(analyzeSource).toContain('import { createClient } from "@/utils/supabase/client"');
    expect(analyzeSource).not.toContain("@/utils/supabase/server");
    expect(analyzeSource).not.toContain("getServerSession");
    expect(analyzeSource).not.toContain("service_role");
    expect(analyzeSource).not.toContain("SERVICE_ROLE");
  });

  it("loads the selector through that same binding", () => {
    expect(initSource).toContain("querySavedClubs(supabase, { userId: clubsUserId })");
    expect(initSource).toContain("await supabase.auth.getSession()");
  });
});

// ─── Structural: initialization has no auto-selection ────────────────────────

describe("EQ3-S1 Analyze — initialization selects nothing on its own", () => {
  it("starts with a null selection and a loading-distinct clubs state", () => {
    expect(analyzeSource).toMatch(
      /const\s+\[selectedClubId,\s*setSelectedClubId\]\s*=\s*useState<string \| null>\(null\)/
    );
    expect(analyzeSource).toMatch(
      /useState<SavedClubsResult \| null>\(null\)/
    );
  });

  it("applies the URL hint at most once", () => {
    expect(initSource).toContain("clubHintApplied");
    expect(initSource).toMatch(/if\s*\(!clubHintApplied\.current\)/);
    expect(initSource).toContain("clubHintApplied.current = true;");
  });

  it("only ever sets a selection that the helper returned", () => {
    expect(initSource).toContain("resolveInitialClubId(result, searchParams.get(\"club_id\"))");
    expect(initSource).toMatch(/if\s*\(hinted\s*!==\s*null\)\s*setSelectedClubId\(hinted\)/);
  });

  it("contains no primary, first-club or first-group fallback", () => {
    expect(initSource).not.toContain("isPrimary");
    expect(initSource).not.toContain("clubs[0]");
    expect(initSource).not.toContain(".find(");
  });

  it("cancels a stale async load instead of writing to an unmounted page", () => {
    expect(initSource).toContain("let cancelled = false;");
    expect(initSource).toContain("if (cancelled) return;");
    expect(initSource).toContain("cancelled = true;");
  });
});

// ─── Structural: submission ordering, isolated to startAnalysis ──────────────

describe("EQ3-S1 Analyze — submission order and the club revalidation step", () => {
  const anchors = {
    preprocessing: "await getTrimmedBlob()",
    session: "await supabase.auth.getSession()",
    revalidation: "querySavedClubs(supabase, { userId })",
    storage: "await transferSelection(", // A1: the V1 signed transfer
    videos: 'sendAppRequest("finalize"', // P2: finalize writes the swing_videos row
    analysis: 'sendAppRequest("analyses"',
    api: 'sendAppRequest("analyze"',
  } as const;

  function at(anchor: string): number {
    const index = submissionSource.indexOf(anchor);
    expect(index, `expected startAnalysis to contain: ${anchor}`).toBeGreaterThan(-1);
    return index;
  }

  it("runs preprocessing, then session resolution, then the club re-check", () => {
    expect(at(anchors.preprocessing)).toBeLessThan(at(anchors.session));
    expect(at(anchors.session)).toBeLessThan(at(anchors.revalidation));
  });

  it("places the session-failure guard before the club re-check", () => {
    const guard = submissionSource.search(
      /if\s*\(\s*sessionError\s*\|\|\s*!session\s*\|\|\s*!userId\s*\)\s*throw/
    );
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(at(anchors.revalidation));
  });

  it("re-checks the club before Storage and before any row is written", () => {
    const revalidation = at(anchors.revalidation);
    expect(revalidation).toBeLessThan(at(anchors.storage));
    expect(revalidation).toBeLessThan(at(anchors.videos));
    expect(revalidation).toBeLessThan(at(anchors.analysis));
    expect(revalidation).toBeLessThan(at(anchors.api));
  });

  it("preserves Storage, swing_videos, swing_analysis and the API in order", () => {
    expect(at(anchors.storage)).toBeLessThan(at(anchors.videos));
    expect(at(anchors.videos)).toBeLessThan(at(anchors.analysis));
    expect(at(anchors.analysis)).toBeLessThan(at(anchors.api));
  });

  it("only re-checks when a club is actually selected", () => {
    expect(submissionSource).toMatch(/if\s*\(selectedClubId\s*!==\s*null\)/);
  });

  it("throws fixed copy before Storage when the club is gone", () => {
    const failure = submissionSource.indexOf("throw new Error(CLUB_UNAVAILABLE_MESSAGE)");
    expect(failure).toBeGreaterThan(-1);
    expect(failure).toBeLessThan(at(anchors.storage));
    expect(submissionSource).toMatch(
      /if\s*\(!isSelectionStillValid\(currentClubs,\s*selectedClubId\)\)/
    );
  });

  it("never substitutes, clears to primary, or silently continues with no club", () => {
    expect(submissionSource).not.toContain("isPrimary");
    expect(submissionSource).not.toContain("clubs[0]");
    expect(submissionSource).not.toContain("setSelectedClubId");
  });
});

// ─── Structural: what the client writes, and what it must not ────────────────

describe("EQ3-S1 Analyze — the client writes club_id and nothing else the DB owns", () => {
  it("declares validatedClubId as a nullable id that starts null", () => {
    expect(submissionSource).toMatch(
      /let\s+validatedClubId:\s*string\s*\|\s*null\s*=\s*null;/
    );
    expect(submissionSource).toMatch(/validatedClubId\s*=\s*selectedClubId;/);
  });

  it("sends exactly swingVideoId and clubId: validatedClubId to the analysis doorway", () => {
    // Analysis request authority closure: the browser no longer inserts the
    // row. It names the video and the validated club; the server derives the
    // owner and the database defaults the status.
    const request = analysisInsertSource();
    expect(request).toContain("JSON.stringify({ swingVideoId: videoRow.id, clubId: validatedClubId })");
    expect(request).not.toContain("status");
    expect(request).not.toContain("user_id");
    expect(submissionSource).not.toMatch(/\.from\("swing_analysis"\)/);
  });

  it("never writes the DB-authored equipment fields", () => {
    // The property is that the client must not AUTHOR or SEND these, not that
    // it may never name them. An `analysis_family:` property is the authoring
    // shape, in an object literal or a request body alike.
    expect(analyzeSource).not.toMatch(/[\b]?analysis_family[ ]*:/);
    for (const { label, source } of clientAuthoredSurfaces()) {
      expect(source, `${label} must not carry analysis_family`).not.toContain("analysis_family");
      expect(source, `${label} must not carry equipment_snapshot`).not.toContain("equipment_snapshot");
    }
    expect(analyzeSource).not.toContain("equipment_snapshot");
  });

  it("names analysis_family only to read what the server returned", () => {
    const uses = analyzeSource.match(/analysis_family/g) ?? [];
    expect(uses, "the client should reference the family exactly once").toHaveLength(1);
    expect(analyzeSource).toContain('updatedRow.analysis_family === "putting"');
  });

  it("does not send club_id to the analysis API", () => {
    expect(submissionSource).toContain("JSON.stringify({ analysisId: analysisRow.id })");
    const bodyIdx = submissionSource.indexOf("JSON.stringify({ analysisId");
    expect(submissionSource.slice(bodyIdx, bodyIdx + 200)).not.toContain("club_id");
  });

  it("no longer renders raw database text when the analysis insert fails", () => {
    // DB0 can now legitimately refuse this insert during the final archive
    // race, so its reason must not become golfer-facing copy.
    expect(submissionSource).toContain("throw new Error(ANALYSIS_CREATE_FAILED_MESSAGE)");
    expect(analyzeSource).toContain("We couldn't create this analysis. Please try again.");
    expect(submissionSource).not.toContain("Failed to create analysis record: $");
  });
});

// ─── Structural: loading and failure are never an empty bag ──────────────────

describe("EQ3-S1 Analyze — truthful selector states", () => {
  it("renders a loading state instead of an empty club list", () => {
    expect(analyzeSource).toContain("Loading your bag…");
    expect(analyzeSource).toMatch(/savedClubs\s*===\s*null\s*\?/);
  });

  it("distinguishes an auth failure from an empty bag", () => {
    expect(analyzeSource).toContain(
      "We couldn't confirm your session, so your clubs aren't available. You can still analyze without a club."
    );
    expect(analyzeSource).toMatch(/savedClubs\.status\s*===\s*"auth_error"/);
  });

  it("uses one safe message for database and malformed-data failures", () => {
    expect(analyzeSource).toContain(
      "We couldn't load your clubs right now. You can still analyze without a club."
    );
    expect(analyzeSource).toMatch(/savedClubs\.status\s*===\s*"database_error"/);
    expect(analyzeSource).toMatch(/savedClubs\.status\s*===\s*"malformed_data"/);
  });

  it("passes the real club list to the selector, so an empty bag stays truthful", () => {
    expect(analyzeSource).toMatch(/clubs=\{savedClubs\.clubs\}/);
    expect(analyzeSource).not.toMatch(/clubs=\{\[\]\}/);
  });

  it("keeps club selection optional", () => {
    expect(analyzeSource).toContain("Optional");
    expect(analyzeSource).not.toContain("allowEmpty={false}");
  });

  it("places the club panel first inside the right results deck", () => {
    const marker = analyzeSource.indexOf("RIGHT: Results deck");
    expect(marker).toBeGreaterThan(-1);
    const deckDiv = analyzeSource.indexOf(
      '<div className="flex-1 bg-[#12140F] overflow-y-auto">',
      marker
    );
    expect(deckDiv).toBeGreaterThan(marker);
    const clubPanel = analyzeSource.indexOf("Club Context Panel", deckDiv);
    const launchMonitor = analyzeSource.indexOf("Launch Monitor Panel", deckDiv);
    expect(clubPanel).toBeGreaterThan(deckDiv);
    expect(clubPanel).toBeLessThan(launchMonitor);
    // Nothing may sit between the marker and the deck's own opening div.
    expect(analyzeSource.slice(marker, deckDiv)).not.toContain("ClubSelector");
  });
});

// ─── Behavioural: isPuttingCapturePresentation (EQ3-S2) ──────────────────────

describe("isPuttingCapturePresentation — classifies the selection, nothing more", () => {
  it("is false while the bag is still loading, whatever is selected", () => {
    expect(isPuttingCapturePresentation(null, THIRD_ID)).toBe(false);
    expect(isPuttingCapturePresentation(null, PRIMARY_ID)).toBe(false);
    expect(isPuttingCapturePresentation(null, null)).toBe(false);
  });

  it("is false when nothing is selected", () => {
    expect(isPuttingCapturePresentation(OK_RESULT, null)).toBe(false);
  });

  it("is false for every non-Putter club type", () => {
    const nonPutters: SelectableClub["clubType"][] = [
      "Driver",
      "Wood",
      "Hybrid",
      "Iron",
      "Wedge",
    ];
    for (const clubType of nonPutters) {
      const result: SavedClubsResult = {
        status: "ok",
        clubs: [club(SECOND_ID, { clubType })],
      };
      expect(
        isPuttingCapturePresentation(result, SECOND_ID),
        `${clubType} must not produce putting capture presentation`,
      ).toBe(false);
    }
  });

  it("is false for the Driver and Iron already in the shared fixture", () => {
    expect(isPuttingCapturePresentation(OK_RESULT, PRIMARY_ID)).toBe(false);
    expect(isPuttingCapturePresentation(OK_RESULT, SECOND_ID)).toBe(false);
  });

  it("is true only for the exact saved Putter that is selected", () => {
    expect(isPuttingCapturePresentation(OK_RESULT, THIRD_ID)).toBe(true);
  });

  it("is false for an id that is not in the result", () => {
    expect(isPuttingCapturePresentation(OK_RESULT, ABSENT_ID)).toBe(false);
  });

  it("is false for every non-ok result, even when a Putter id is passed", () => {
    for (const result of NON_OK_RESULTS) {
      expect(
        isPuttingCapturePresentation(result, THIRD_ID),
        `${result.status} must never grant putting capture presentation`,
      ).toBe(false);
    }
  });

  it("returns to false when the golfer switches Putter to a non-Putter", () => {
    expect(isPuttingCapturePresentation(OK_RESULT, THIRD_ID)).toBe(true);
    expect(isPuttingCapturePresentation(OK_RESULT, SECOND_ID)).toBe(false);
  });

  it("returns to false when the golfer clears the selection", () => {
    expect(isPuttingCapturePresentation(OK_RESULT, THIRD_ID)).toBe(true);
    expect(isPuttingCapturePresentation(OK_RESULT, null)).toBe(false);
  });

  it("never throws on any combination this page can produce", () => {
    const ids = [null, PRIMARY_ID, SECOND_ID, THIRD_ID, ABSENT_ID];
    const results: (SavedClubsResult | null)[] = [null, OK_RESULT, ...NON_OK_RESULTS];
    for (const result of results) {
      for (const id of ids) {
        expect(typeof isPuttingCapturePresentation(result, id)).toBe("boolean");
      }
    }
  });
});

// ─── Structural: EQ3-S2 desktop putting capture presentation ─────────────────

describe("EQ3-S2 Analyze — putting capture presentation is derived, never routed", () => {
  it("imports the shared classifier rather than re-deriving Putter inline", () => {
    expect(initSource).toContain("isPuttingCapturePresentation");
    expect(initSource).toContain("@/lib/equipment/analyze-club-selection");
    expect(initSource).toContain(
      "isPuttingCapturePresentation(savedClubs, selectedClubId)",
    );
  });

  it("gates capture presentation on there being no result yet", () => {
    // Two layers on purpose: the classifier answers "is a Putter selected",
    // the page answers "may that change the screen". Without the result guard,
    // moving the selector after an analysis would relabel a finished report.
    expect(initSource).toContain("const isPuttingCapture = selectedPutter && result === null;");
  });

  it("keeps every full-swing string exactly as it was", () => {
    expect(analyzeSource).toContain("Import Swing Video");
    expect(analyzeSource).toContain(
      "Use the trim handles in the timeline to isolate just the swing segment before analyzing.",
    );
    expect(analyzeSource).toContain(
      "Upload your swing video, trim to the impact zone, then hit Run Analyzer.",
    );
    expect(analyzeSource).toContain("RUN ANALYZER");
  });

  it("adds the exact putting capture copy", () => {
    expect(analyzeSource).toContain("Import Putting Stroke Video");
    expect(analyzeSource).toContain(
      "Use the trim handles in the timeline to isolate one complete putting stroke.",
    );
    expect(analyzeSource).toContain(
      "Upload your putting stroke video and trim to one complete stroke. Putting analysis is available on eligible plans.",
    );
  });

  it("hides the launch monitor input surface only for putting capture", () => {
    const panelIdx = analyzeSource.indexOf("── Launch Monitor Panel ──");
    const guardIdx = analyzeSource.indexOf("{!isPuttingCapture && (");
    const entitlementIdx = analyzeSource.indexOf("canUseLaunchMonitor(userTier)");
    expect(panelIdx).toBeGreaterThanOrEqual(0);
    expect(guardIdx).toBeGreaterThan(panelIdx);
    expect(entitlementIdx).toBeGreaterThan(guardIdx);
    // The entitlement expression itself is untouched: the panel is hidden, not
    // granted or revoked, and no putting tier rule is introduced.
    expect(analyzeSource).toContain("canUseLaunchMonitor(userTier) ? (");
  });

  it("offers an unentitled Putter no executable analyzer action", () => {
    // EQ5C-D superseded the universal form of this test. The permanent property
    // is that a golfer whose plan excludes putting gets an inert control; what
    // changed is that an entitled golfer now gets a real one.
    const branchIdx = analyzeSource.indexOf(
      "isPuttingCapture && !canUsePuttingAnalysis(userTier) ? (",
    );
    expect(branchIdx, "expected the locked-Putter action branch").toBeGreaterThanOrEqual(0);
    const branch = analyzeSource.slice(branchIdx, analyzeSource.indexOf(") : (", branchIdx));
    expect(branch).toContain("PUTTING NOT IN YOUR PLAN");
    expect(branch).toContain("disabled");
    expect(branch).not.toContain("onClick");
    expect(branch).not.toContain("startAnalysis");
  });

  it("gives an entitled Putter the same executable action as a full swing", () => {
    const branchIdx = analyzeSource.indexOf(
      "isPuttingCapture && !canUsePuttingAnalysis(userTier) ? (",
    );
    const executable = analyzeSource.slice(analyzeSource.indexOf(") : (", branchIdx));
    expect(executable).toContain("onClick={startAnalysis}");
    expect(executable).toContain("RUN PUTTING ANALYSIS");
    expect(executable).toContain("RUN ANALYZER");
  });

  it("decides the locked action through the central entitlement helper", () => {
    expect(analyzeSource).toContain(
      'import {\n  canUseLaunchMonitor,\n  canUsePuttingAnalysis,',
    );
    const branchIdx = analyzeSource.indexOf(
      "isPuttingCapture && !canUsePuttingAnalysis(userTier) ? (",
    );
    const branch = analyzeSource.slice(branchIdx, analyzeSource.indexOf(") : (", branchIdx));
    for (const tier of ["birdie", "eagle", "coach_starter", "coach_pro"]) {
      expect(branch, `the action branch must not restate the ${tier} plan`).not.toContain(tier);
    }
  });

  it("leaves the full-swing analyzer action executable", () => {
    expect(analyzeSource).toContain("onClick={startAnalysis}");
  });
});
// ─── Structural: EQ3-S2 defence in depth ─────────────────────────────────────

describe("EQ3-S2 Analyze — a selected Putter can never enter the full-swing pipeline", () => {
  const guard = "isPuttingCapturePresentation(savedClubs, selectedClubId)";

  function at(anchor: string): number {
    const idx = submissionSource.indexOf(anchor);
    expect(idx, `startAnalysis is missing "${anchor}"`).toBeGreaterThanOrEqual(0);
    return idx;
  }

  it("refuses inside startAnalysis, not only in the rendered action", () => {
    expect(submissionSource).toContain(guard);
    expect(submissionSource).toContain("setError(PUTTING_ANALYSIS_LOCKED_MESSAGE)");
    // The refusal is now conditional: entitlement, asked through the central
    // helper, is what separates a refused putt from an accepted one.
    expect(submissionSource).toContain("!canUsePuttingAnalysis(userTier)");
    for (const tier of ["birdie", "eagle", "coach_starter", "coach_pro"]) {
      expect(submissionSource, `the guard must not restate the ${tier} plan`).not.toContain(tier);
    }
  });

  it("refuses before preprocessing", () => {
    expect(at(guard)).toBeLessThan(at("await getTrimmedBlob()"));
  });

  it("refuses before Storage", () => {
    expect(at(guard)).toBeLessThan(at("await transferSelection(")); // A1: the V1 signed transfer
  });

  it("refuses before both database inserts", () => {
    expect(at(guard)).toBeLessThan(at(String.raw`sendAppRequest("finalize"`)); // P2: the swing_videos row
    expect(at(guard)).toBeLessThan(at(String.raw`sendAppRequest("analyses"`));
  });

  it("refuses before the analysis API call", () => {
    expect(at(guard)).toBeLessThan(at(String.raw`sendAppRequest("analyze"`));
  });

  it("uses fixed golfer-facing copy that explains rather than blames", () => {
    // EQ5C-D replaced the coming-soon refusal: the pipeline exists now, so the
    // only honest reason to refuse is the plan. The wording matches the server
    // 403 exactly so the two boundaries never appear to disagree about why.
    expect(analyzeSource).toContain(
      "Putting analysis isn't included with your current plan.",
    );
    expect(analyzeSource).not.toContain("PUTTING_ANALYSIS_UNAVAILABLE_MESSAGE");
  });
});
// ─── Structural: EQ3-S2 boundaries this slice must not cross ─────────────────

describe("EQ3-S2 — presentation only, no routing and no new surfaces", () => {
  it("never writes a routing field from the client", () => {
    // Narrowed with EQ5C-D to the authoring shape; swing_category stays banned
    // outright because the client has no reason to name it at all.
    expect(analyzeSource).not.toMatch(/[\b]?analysis_family[ ]*:/);
    for (const { label, source } of clientAuthoredSurfaces()) {
      expect(source, `${label} must not carry analysis_family`).not.toContain("analysis_family");
    }
    expect(analyzeSource).not.toContain("swing_category");
  });

  it("keeps the analysis request body limited to the analysis id", () => {
    expect(submissionSource).toContain("JSON.stringify({ analysisId: analysisRow.id })");
  });

  it("keeps the club id on the analysis request and its revalidation", () => {
    expect(submissionSource).toContain("clubId: validatedClubId");
    expect(submissionSource).toContain("validatedClubId");
    expect(submissionSource).toContain("isSelectionStillValid(currentClubs, selectedClubId)");
  });

  it("introduces no canonical catalog query", () => {
    for (const table of [
      "equipment_models",
      "equipment_manufacturers",
      "equipment_putter_model_specs",
      "equipment_model_sources",
    ]) {
      expect(analyzeSource, `${table} must not be queried from Analyze`).not.toContain(table);
    }
  });

  it("keeps EQ4-S2 mobile capture out of the analysis and equipment contracts", () => {
    // EQ4-S2 has since added a mobile camera path, so the original
    // camera-absence ban is obsolete. What still matters is that capture stays
    // a client presentation concern: it must not reach the analysis API or
    // re-derive equipment, which is what this replacement pins.
    expect(analyzeApiSource).not.toContain("getUserMedia");
    expect(analyzeApiSource).not.toContain("MediaRecorder");
    expect(analyzeApiSource).toContain("analysisId: string;");
    expect(analyzeSource).toContain("@/lib/analyze-camera-capture");
  });

  it("leaves the analysis API untouched by putting presentation", () => {
    expect(analyzeApiSource).not.toContain("isPuttingCapturePresentation");
    expect(analyzeApiSource).not.toContain("PUTTING ANALYSIS COMING SOON");
    expect(analyzeApiSource).toContain("analysisId: string;");
  });

  it("leaves entitlement and model routing untouched", () => {
    expect(entitlementsSource).not.toContain("isPuttingCapturePresentation");
    expect(entitlementsSource).not.toContain("Putter");
    expect(analyzeSource).toContain("getAnalysisModeForTier");
  });
});

// ─── Structural: untouched boundaries ────────────────────────────────────────

describe("EQ3-S1 — boundaries this slice must not cross", () => {
  it("leaves the My Bag Get Fitting route exactly as it was", () => {
    expect(bagClientSource).toContain("router.push(`/analyze?club_id=${clubId}`)");
  });

  it("reads database-authored routing context without adding a client equipment contract", () => {
    expect(analyzeApiSource).toContain("analysisId: string;");
    expect(analyzeApiSource).not.toContain("club_id");
    expect(analyzeApiSource).toContain("analysisRow.analysis_family");
    // EQ5B-S1 reads the immutable snapshot for the putting prompt. The route
    // may read it; it may never author or write it.
    expect(analyzeApiSource).toContain("analysisRow.equipment_snapshot");
    expect(analyzeApiSource).not.toMatch(/\bequipment_snapshot\s*:/);
  });

  it("leaves DB0 as the database authority for the archive race", () => {
    expect(db0Source).toContain("and user_equipment.is_archived = false");
    expect(db0Source).toContain("for share;");
  });
});

// ─── Structural: EQ4-S1 mobile club selector placement ──────────────────────
describe("EQ4-S1 Analyze — mobile club selector placement", () => {
  // AG-WEB-READY-10-P24: the row-desktop shell and the panel switch start at xl (1280px); below it the stacked shell and the
  // selector above capture are used (the sidebar's lg breakpoint no longer turns the Analyze layout into two columns).
  const rootClass =
    'flex flex-col xl:h-screen xl:flex-row xl:overflow-hidden xl:h-svh xl:pb-[env(safe-area-inset-bottom)]';
  const leftClass =
    'w-full xl:w-[600px] flex flex-col border-r border-white/10 bg-black flex-shrink-0 relative xl:overflow-y-auto';
  const rightClass =
    'flex-1 bg-[#12140F] overflow-y-auto';
  const mobileMarker = "EQ4-S1 Mobile Club Context Panel";
  const desktopMarker = "{/* ── Club Context Panel ── */}";
  const launchMonitorMarker = "Launch Monitor Panel";
  // sr-only (not hidden) since ENT-1D local acceptance: keyboard-reachable import.
  const importAnchor = '<input type="file" accept="video/*" className="sr-only"';

  function mobileBlock(): string {
    const leftIdx = analyzeSource.indexOf(leftClass);
    expect(leftIdx).toBeGreaterThanOrEqual(0);
    const markerIdx = analyzeSource.indexOf(mobileMarker, leftIdx);
    expect(markerIdx).toBeGreaterThan(leftIdx);
    const importIdx = analyzeSource.indexOf(importAnchor, markerIdx);
    expect(importIdx).toBeGreaterThan(markerIdx);
    return analyzeSource.slice(markerIdx, importIdx);
  }

  function desktopBlock(): string {
    const rightIdx = analyzeSource.indexOf(rightClass);
    expect(rightIdx).toBeGreaterThanOrEqual(0);
    const markerIdx = analyzeSource.indexOf(desktopMarker, rightIdx);
    expect(markerIdx).toBeGreaterThan(rightIdx);
    const launchIdx = analyzeSource.indexOf(launchMonitorMarker, markerIdx);
    expect(launchIdx).toBeGreaterThan(markerIdx);
    return analyzeSource.slice(markerIdx, launchIdx);
  }

  it("preserves the stacked Analyze shell below xl and the row-desktop shell from xl", () => {
    expect(analyzeSource).toContain(`<div className="${rootClass}">`);
    expect(analyzeSource).toContain(`<div className="${leftClass}">`);
    expect(analyzeSource).toContain(`<div className="${rightClass}">`);
    for (const early of ["lg:flex-row", "lg:h-screen", "lg:overflow-hidden", "lg:w-[600px]"]) {
      expect(analyzeSource, `two-column token "${early}" activates before xl`).not.toContain(early);
    }
  });

  it("places the mobile Club Context Panel inside the LEFT workspace before video import", () => {
    const leftIdx = analyzeSource.indexOf(leftClass);
    const mobileIdx = analyzeSource.indexOf(mobileMarker, leftIdx);
    const importIdx = analyzeSource.indexOf(importAnchor, leftIdx);

    expect(leftIdx).toBeGreaterThanOrEqual(0);
    expect(mobileIdx).toBeGreaterThan(leftIdx);
    expect(importIdx).toBeGreaterThan(mobileIdx);
    expect(mobileBlock()).toContain('className="xl:hidden border-b border-white/5 p-4"');
  });

  it("keeps the desktop Club Context Panel in the RIGHT deck and hides it below xl", () => {
    const rightIdx = analyzeSource.indexOf(rightClass);
    const desktopIdx = analyzeSource.indexOf(desktopMarker, rightIdx);
    const launchIdx = analyzeSource.indexOf(launchMonitorMarker, desktopIdx);

    expect(rightIdx).toBeGreaterThanOrEqual(0);
    expect(desktopIdx).toBeGreaterThan(rightIdx);
    expect(launchIdx).toBeGreaterThan(desktopIdx);
    expect(desktopBlock()).toContain(
      'className="hidden xl:block border-b border-white/5 p-4"',
    );
  });

  it("renders exactly two responsive presentations of the shared ClubSelector", () => {
    expect(analyzeSource.match(/<ClubSelector\b/g) ?? []).toHaveLength(2);
    expect(mobileBlock().match(/<ClubSelector\b/g) ?? []).toHaveLength(1);
    expect(desktopBlock().match(/<ClubSelector\b/g) ?? []).toHaveLength(1);
    expect(mobileBlock()).toContain("xl:hidden");
    expect(desktopBlock()).toContain("hidden xl:block");
    expect(mobileBlock(), "the stacked presentation hides at lg (before xl)").not.toContain("lg:hidden");
    expect(desktopBlock(), "the deck presentation shows at lg (before xl)").not.toContain("lg:block");
    expect(analyzeSource).not.toContain("<select");
    expect(analyzeSource).not.toContain("<optgroup");
  });

  it("binds both presentations to the same optional club data and state", () => {
    for (const block of [mobileBlock(), desktopBlock()]) {
      expect(block).toContain("Optional — analyze with or without one");
      expect(block).toContain("clubs={savedClubs.clubs}");
      expect(block).toContain("selectedClubId={selectedClubId}");
      expect(block).toContain("onChange={setSelectedClubId}");
      expect(block).toContain("disabled={isAnalyzing}");
      expect(block).toContain('label="Club used for this swing"');
      expect(block).not.toContain("allowEmpty={false}");
    }
  });

  it("keeps selection and saved-club loading single-owner while preserving submission revalidation", () => {
    expect(
      analyzeSource.match(
        /const\s+\[selectedClubId,\s*setSelectedClubId\]\s*=\s*useState<string \| null>\(null\)/g,
      ) ?? [],
    ).toHaveLength(1);

    expect(
      initSource.match(
        /querySavedClubs\(supabase,\s*\{\s*userId:\s*clubsUserId\s*\}\)/g,
      ) ?? [],
    ).toHaveLength(1);

    expect(
      submissionSource.match(
        /querySavedClubs\(supabase,\s*\{\s*userId\s*\}\)/g,
      ) ?? [],
    ).toHaveLength(1);

    expect(initSource).toContain(
      'resolveInitialClubId(result, searchParams.get("club_id"))',
    );
  });

  it("preserves file import, full-swing copy, putting presentation, and the fail-closed Putter path", () => {
    expect(analyzeSource).toContain(importAnchor);
    expect(analyzeSource).toContain("Import Swing Video");
    expect(analyzeSource).toContain("Import Putting Stroke Video");
    expect(analyzeSource).toContain(
      "Use the trim handles in the timeline to isolate one complete putting stroke.",
    );
    expect(analyzeSource).toContain("PUTTING NOT IN YOUR PLAN");

    const puttingBranchIdx = analyzeSource.indexOf(
      "isPuttingCapture && !canUsePuttingAnalysis(userTier) ? (",
    );
    expect(puttingBranchIdx).toBeGreaterThanOrEqual(0);
    const puttingBranchEnd = analyzeSource.indexOf(") : (", puttingBranchIdx);
    expect(puttingBranchEnd).toBeGreaterThan(puttingBranchIdx);
    const puttingBranch = analyzeSource.slice(puttingBranchIdx, puttingBranchEnd);
    expect(puttingBranch).toContain("disabled");
    expect(puttingBranch).not.toContain("onClick");

    const guard = submissionSource.indexOf(
      "isPuttingCapturePresentation(savedClubs, selectedClubId)",
    );
    const preprocessing = submissionSource.indexOf("await getTrimmedBlob()");
    const storage = submissionSource.indexOf("await transferSelection("); // A1: the V1 signed transfer
    const videos = submissionSource.indexOf('sendAppRequest("finalize"'); // P2: the swing_videos row
    const analysis = submissionSource.indexOf('sendAppRequest("analyses"');
    const api = submissionSource.indexOf('sendAppRequest("analyze"');

    for (const idx of [guard, preprocessing, storage, videos, analysis, api]) {
      expect(idx).toBeGreaterThanOrEqual(0);
    }

    expect(guard).toBeLessThan(preprocessing);
    expect(guard).toBeLessThan(storage);
    expect(guard).toBeLessThan(videos);
    expect(guard).toBeLessThan(analysis);
    expect(guard).toBeLessThan(api);
  });

  it("still never writes the DB-authored routing fields from the client", () => {
    // The camera bans that used to live here retired with EQ4-S2. These two
    // did not: analysis_family and equipment_snapshot are database-authored,
    // and a client write would silently claim authority it does not have.
    expect(analyzeSource).not.toMatch(/[\b]?analysis_family[ ]*:/);
    for (const { label, source } of clientAuthoredSurfaces()) {
      expect(source, `${label} must not carry analysis_family`).not.toContain("analysis_family");
    }
    expect(analyzeSource).not.toContain("equipment_snapshot");
  });
});

// AG-WEB-READY-10-P24-A1: the page's own function runs here against small stand-ins for the two panels. Real rotation, event order
// and the focus ring are measured in a browser by the work order's evidence run.
describe("P24-A1, P25, P25-A1 Analyze — keyboard focus follows the club selector across the two-column breakpoint", () => {
  type FakeSelect = { disabled: boolean; shown: boolean; focused: number; getClientRects: () => unknown[]; focus: () => void };
  const start = analyzeSource.indexOf("function keepClubSelectorFocus(");
  const body = analyzeSource.slice(start, analyzeSource.indexOf("\n}\n", start) + 3);
  const doc: { activeElement: unknown; body: object } = { activeElement: null, body: {} };
  const select = (shown: boolean, disabled = false): FakeSelect => {
    const s: FakeSelect = { disabled, shown, focused: 0, getClientRects: () => (s.shown ? [{}] : []), focus: () => { s.focused++; doc.activeElement = s; } };
    return s;
  };
  const panel = (s: FakeSelect | null) => ({ querySelector: (q: string) => (q === "select" ? s : null) });
  async function run(active: unknown, panels: unknown[], dropped: unknown = null): Promise<void> {
    expect(start, "keepClubSelectorFocus is missing").toBeGreaterThanOrEqual(0);
    const { default: ts } = await import("typescript");
    doc.activeElement = active;
    new Function("document", "panels", "dropped", `${ts.transpile(body)}; keepClubSelectorFocus(panels[0], panels[1], dropped);`)(doc, panels, dropped);
  }

  it("moves focus from the hidden selector to the shown one, in both directions", async () => {
    for (const hiddenFirst of [true, false]) {
      const from = select(false), to = select(true);
      await run(from, (hiddenFirst ? [from, to] : [to, from]).map((s) => panel(s)));
      expect([from.focused, to.focused, doc.activeElement === to]).toEqual([0, 1, true]);
    }
  });

  it("moves focus when the browser dropped it first, but not over focus the golfer has since put elsewhere", async () => {
    for (const active of [doc.body, null]) {
      const from = select(false), to = select(true);
      await run(active, [panel(from), panel(to)], from);
      expect(to.focused).toBe(1);
    }
    const from = select(false), to = select(true);
    await run({}, [panel(from), panel(to)], from);
    await run(doc.body, [panel(from), panel(to)], {});
    await run(doc.body, [panel(from), panel(to)], null);
    expect(to.focused).toBe(0);
  });

  it("P25-A1: gives focus back to a selector the browser dropped while it was hidden and that is shown again, but never over other focus", async () => {
    const back = select(true), other = select(false);
    await run(doc.body, [panel(back), panel(other)], back);
    expect([back.focused, other.focused]).toEqual([1, 0]);
    await run({}, [panel(back), panel(other)], back);
    await run(back, [panel(back), panel(other)], back);
    expect([back.focused, other.focused]).toEqual([1, 0]);
  });

  it("leaves a selector that is still shown, and any other focused element, alone", async () => {
    const shown = select(true), hidden = select(false);
    for (const active of [shown, null, {}]) {
      await run(active, [panel(shown), panel(hidden)]);
      expect([shown.focused, hidden.focused, doc.activeElement === active]).toEqual([0, 0, true]);
    }
  });

  it("does nothing for a disabled selector, a missing one, or an unmounted panel", async () => {
    const disabled = select(false, true), off = select(true, true), from = select(false), to = select(true);
    await run(disabled, [panel(disabled), panel(to)]);
    await run(from, [panel(from), panel(off)]);
    await run(from, [panel(from), panel(null)]);
    await run(from, [panel(from), null]);
    await run(from, [null, null]);
    expect([to.focused, off.focused, from.focused]).toEqual([0, 0, 0]);
  });

  async function mounter() {
    const { default: ts } = await import("typescript");
    const at = analyzeSource.indexOf("const stackedClubRef");
    const effect = ts.transpile(body + analyzeSource.slice(at, analyzeSource.indexOf("const previewErrorRef", at)));
    class FakeSelectElement { disabled = false; shown = true; focused = 0; getClientRects() { return this.shown ? [{}] : []; } focus() { this.focused++; doc.activeElement = this; } }
    return (arrive: "tab" | "press" = "tab") => {
      const stacked = new FakeSelectElement(), deck = new FakeSelectElement();
      deck.shown = false;
      const refs = [stacked, deck].map((s) => ({ current: { querySelector: () => s } }));
      const listeners = new Map<string, Set<(e: unknown) => void>>();
      const win = {
        addEventListener: (type: string, fn: (e: unknown) => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)); },
        removeEventListener: (type: string, fn: (e: unknown) => void) => { listeners.get(type)?.delete(fn); },
      };
      let unmount: () => void = () => undefined, next = 0, time = 0;
      new Function("window", "document", "HTMLSelectElement", "useRef", "useEffect", "performance", effect)(win, doc, FakeSelectElement, () => refs[next++], (run: () => () => void) => { unmount = run(); }, { now: () => time });
      const wait = (ms: number) => { time += ms; };
      const fire = (type: string, e: unknown = {}) => listeners.get(type)?.forEach((fn) => fn(e));
      const cross = () => { stacked.shown = !stacked.shown; deck.shown = !deck.shown; };
      const blur = (relatedTarget: unknown = null) => { doc.activeElement = doc.body; fire("focusout", { target: stacked, relatedTarget }); };
      const tabTo = () => { fire("keydown", { key: "Tab" }); doc.activeElement = stacked; fire("focusin", { target: stacked }); fire("keyup", { key: "Tab" }); };
      const press = () => { fire("pointerdown", { target: stacked }); doc.activeElement = stacked; fire("focusin", { target: stacked }); };
      if (arrive === "tab") tabTo(); else press();
      return { stacked, deck, fire, wait, cross, blur, tabTo, press, unmount: () => unmount(), left: () => [...Array.from(listeners.values())].reduce((n, s) => n + s.size, 0) };
    };
  }

  it("the page's effect: a drop is used once by the next resize, never after the golfer's own blur, focus, press or key, and not after unmount", async () => {
    const mount = await mounter();
    // the browser drops focus before the resize, or after it
    let p = mount(); p.cross(); p.blur(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    p = mount(); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    // used once: a later resize restores nothing
    p = mount(); p.cross(); p.blur(); p.fire("resize"); doc.activeElement = doc.body; p.fire("resize"); expect(p.deck.focused).toBe(1);
    // the golfer's own blur of the shown selector, then a rotation
    p = mount(); p.blur(); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    // focus went to another element, or the selector was disabled
    p = mount(); p.cross(); p.blur({}); p.fire("resize"); expect(p.deck.focused).toBe(0);
    p = mount(); p.stacked.disabled = true; p.cross(); p.blur(); p.stacked.disabled = false; p.fire("resize"); expect(p.deck.focused).toBe(0);
    for (const own of ["focusin", "pointerdown", "keydown"]) {
      p = mount(); p.cross(); p.blur(); p.fire(own, { target: {}, key: "a" }); p.fire("resize"); expect(p.deck.focused, own).toBe(0);
    }
    // P25: six turns after a touch, with or without the browser's own drop, never move focus; the same turns after Tab always do
    for (const [arrive, moved] of [["press", 0], ["tab", 6]] as const) {
      p = mount(arrive);
      for (let i = 0; i < 6; i++) {
        p.cross(); p.fire("resize");
        if (doc.activeElement !== doc.body) p.fire("focusin", { target: doc.activeElement });
      }
      expect(p.deck.focused + p.stacked.focused, arrive).toBe(moved);
    }
    p = mount("press"); p.cross(); p.blur(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    // Tab, then a press on the selector or anywhere else that leaves focus where it was
    p = mount(); p.press(); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    p = mount(); p.fire("pointerdown", { target: {} }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    // a choice in the system's own list sends no key and no press; a choice made with a key keeps the keyboard's place
    p = mount(); p.fire("change", { target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    // ... nor when the list kept the release of the key that opened it, whatever is released or pressed elsewhere later
    const opened = (key = "ArrowDown") => { p = mount(); p.fire("keydown", { key, target: p.stacked }); p.fire("change", { target: p.stacked }); };
    opened(); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    opened(); p.fire("keyup", { key: "ArrowDown", target: {} }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    opened(); p.fire("blur"); p.fire("keyup", { key: "ArrowDown", target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    // P25-A1: a later key that changes nothing is still no proof; one that changes the club is
    for (const [key, changes, moved] of [["Shift", false, 0], ["ArrowDown", false, 0], ["ArrowDown", true, 1]] as const) {
      opened(" "); p.fire("keydown", { key, target: p.stacked }); if (changes) p.fire("change", { target: p.stacked });
      p.fire("keyup", { key, target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused, `${key} ${changes}`).toBe(moved);
    }
    // fast typing on the closed selector: the next key goes down before the last one is released, in either order of release
    for (const second of [true, false]) for (const order of [["KeyS", "KeyE"], ["KeyE", "KeyS"]]) {
      p = mount(); p.fire("keydown", { key: "s", code: "KeyS", target: p.stacked }); p.fire("change", { target: p.stacked }); p.fire("keydown", { key: "e", code: "KeyE", target: p.stacked });
      if (second) p.fire("change", { target: p.stacked });
      for (const code of order) p.fire("keyup", { target: p.stacked, code, key: code === "KeyS" ? "s" : "e" });
      p.cross(); p.fire("resize"); expect(p.deck.focused, order.join()).toBe(1);
    }
    opened(); p.fire("pointerdown"); p.fire("keyup", { key: "ArrowDown", target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    // Enter in the open list: the opening key's release may arrive before the choice or never, Enter's own follows it
    opened(); p.fire("keyup", { key: "Enter", target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    p = mount(); p.fire("keydown", { key: " ", target: p.stacked }); p.fire("keyup", { key: " ", target: p.stacked }); p.fire("change", { target: p.stacked }); p.fire("keyup", { key: "Enter", target: p.stacked });
    p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    // a held arrow repeats several choices before its release
    p = mount(); for (const repeat of [false, true, true]) { p.fire("keydown", { key: "ArrowDown", repeat, target: p.stacked }); p.fire("change", { target: p.stacked }); }
    p.fire("keyup", { key: "ArrowDown", target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    p = mount(); p.fire("change", { target: {} }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    p = mount(); p.fire("keydown", { key: "ArrowDown", target: p.stacked }); p.fire("change", { target: p.stacked }); p.fire("keyup", { key: "ArrowDown", target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    // another key after a touch, or a Tab whose key was released (or lost to another window) before focus moved, is no evidence
    p = mount("press"); p.fire("keydown", { key: "Shift" }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    for (const end of ["keyup", "blur"]) {
      p = mount("press"); p.fire("focusin", { target: {} }); p.fire("keydown", { key: "Tab" }); p.fire(end); p.fire("focusin", { target: p.stacked });
      p.cross(); p.fire("resize"); expect(p.deck.focused, end).toBe(0);
    }
    // a touch, then Tab away and back
    p = mount("press"); p.fire("keydown", { key: "Tab" }); p.fire("focusin", { target: {} }); p.fire("keyup"); p.tabTo(); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(1);
    p = mount(); expect(p.left()).toBe(8); p.cross(); p.unmount(); expect(p.left()).toBe(0); p.fire("resize"); expect(p.deck.focused).toBe(0);
  });

  it("P25-A1: after a tap, only a key that changed the club on the selector brings the keyboard's place back", async () => {
    const mount = await mounter();
    type Step = readonly [string, Record<string, unknown>?];
    const on = (key: string, more: Record<string, unknown> = {}): Step => ["keydown", { key, ...more }], off = (key: string): Step => ["keyup", { key }];
    const change: Step = ["change"], tap: Step = ["pointerdown"], later: Step = ["wait", { ms: 400 }]; // later: time passes, as it does between opening a list and choosing in it
    const moved = (steps: readonly Step[], turnAt = steps.length, arrive: "tab" | "press" = "press") => {
      const p = mount(arrive);
      const turn = () => { p.cross(); if (doc.activeElement === p.stacked) p.blur(); p.fire("resize"); };
      steps.forEach(([type, e], i) => {
        if (i === turnAt) turn();
        if (type === "wait") p.wait(e?.ms as number); else p.fire(type, { target: doc.activeElement === p.stacked || type === "change" ? p.stacked : doc.activeElement, ...e });
      });
      if (turnAt >= steps.length) turn();
      expect(p.stacked.focused).toBe(0);
      return p.deck.focused;
    };
    const follows: Record<string, readonly Step[]> = {
      "tap, choice, arrow": [change, tap, on("ArrowDown"), change, off("ArrowDown")],
      "choice still unanswered, arrow": [change, on("ArrowUp"), change, off("ArrowUp")],
      "a typed letter": [change, on("n"), change, off("n")],
      "Shift released first": [change, on("Shift"), on("ArrowDown", { shiftKey: true }), change, off("Shift"), off("ArrowDown")],
      "a list opened by a key, Enter seen only as a release": [change, on("ArrowDown"), later, change, off("Enter")],
      "a list opened by Space, Enter seen only as a release": [change, on(" "), later, change, off("Enter")],
      "Space chooses in the list, seen only as a release": [on("ArrowDown"), later, change, off(" ")],
      "a change within a key's own handling, on a slow device": [on("ArrowDown"), ["wait", { ms: 140 }], change, off("ArrowDown")],
      "Enter makes the choice at once": [change, on("Enter"), change, off("Enter")],
      "held, repeating": [change, on("ArrowDown"), change, later, on("ArrowDown", { repeat: true })],
      "held, repeating through further choices": [change, on("ArrowDown"), change, later, on("ArrowDown", { repeat: true }), change, later, on("ArrowDown", { repeat: true }), change],
      "a lost release, then the same key again": [on("ArrowDown"), change, tap, change, on("ArrowDown"), change, off("ArrowDown")],
      "a second key while the first is still down": [change, on("s"), change, later, on("e"), change, off("s"), off("e")],
    };
    for (const [name, steps] of Object.entries(follows)) expect(moved(steps), name).toBe(1);
    const quiet: Record<string, readonly Step[]> = {
      "a choice alone": [change],
      "another key": [change, on("Shift"), off("Shift"), on("F2"), off("F2")],
      "a shortcut held through a choice in the list": [on("c", { ctrlKey: true }), later, change, off("c")],
      "a key at the end of the list": [change, on("ArrowDown"), off("ArrowDown")],
      "the change without its release": [change, on("ArrowDown"), change],
      "a modifier pressed inside the list": [change, off("Shift")],
      "an arrow or a letter pressed inside the list and released after a tapped choice": [change, off("ArrowDown"), off("n")],
      ...Object.fromEntries(["Shift", "Control", "F2"].map((key) => [`${key} pressed just before a tapped choice`, [on(key), change, on(key, { repeat: true }), off(key)] as const])),
      "a change just outside a key's own handling": [on("ArrowDown"), ["wait", { ms: 151 }], change, off("ArrowDown")],
      "a modifier held through a choice in the list": [on("Shift"), later, change, off("Shift")],
      // the list may keep the release of the key that opened it, or send it after a tapped choice, whichever key that is
      ...Object.fromEntries(["ArrowDown", " ", "Enter"].map((key) => [`a list opened by ${key}, tapped choice, late release`, [on(key), later, change, off(key)] as const])),
      ...Object.fromEntries(["ArrowDown", " "].map((key) => [`the same after a confirmed key, ${key}`, [on("ArrowUp"), change, off("ArrowUp"), on(key), later, change, off(key)] as const])),
      "a repeating key, then a list that kept its release and a tapped choice": [on("ArrowDown"), change, on("ArrowDown", { repeat: true }), on(" "), later, change],
      "a key held through a tap": [on("ArrowDown"), tap, change, off("ArrowDown")],
      "a key pressed elsewhere": [on("n", { target: {} }), change, off("n")],
      "the release went elsewhere": [change, on("ArrowDown"), change, ["keyup", { key: "ArrowDown", target: {} }]],
      "another window took the release": [change, on("ArrowDown"), change, ["blur"], off("ArrowDown")],
      "a tap after the key": [change, on("ArrowDown"), change, off("ArrowDown"), tap],
      "a tap after a held key": [change, on("ArrowDown"), change, on("ArrowDown", { repeat: true }), tap, change],
      "focus moved on": [change, on("ArrowDown"), change, off("ArrowDown"), ["focusin", { target: {} }]],
    };
    for (const [name, steps] of Object.entries(quiet)) expect(moved(steps), name).toBe(0);
    // turned before the release: the handoff waits for that release, and anything the golfer does first cancels it
    const early: readonly Step[] = [change, on("ArrowDown"), change, ["keyup", { key: "ArrowDown", target: doc.body }]];
    expect(moved(early, 3)).toBe(1);
    // Tab keeps P25's rule: whatever key released there after a choice in the list, and also when the list took the window's focus
    for (const steps of [[on(" "), later, change, off(" ")], [on("ArrowDown", { altKey: true }), later, change, off("ArrowDown")], [on("F4"), later, change, off("F4")], [on(" "), ["blur"], later, change, off(" ")]] as const) expect(moved(steps, steps.length, "tab"), steps[0][1]?.key as string).toBe(1);
    // ... but a key pressed after an unanswered choice, which only opened the list again, proves nothing about the next tapped one
    for (const key of [" ", "ArrowDown"]) expect(moved([change, on(key), later, change, off(key)], 5, "tab"), key).toBe(0);
    // a browser that leaves focus on the hidden selector until the release
    const p = mount("press"); p.fire("keydown", { key: "ArrowDown", target: p.stacked }); p.fire("change", { target: p.stacked }); p.cross(); p.fire("resize"); expect(p.deck.focused).toBe(0);
    p.fire("keyup", { key: "ArrowDown", target: p.stacked }); expect(p.deck.focused).toBe(1);
    for (const own of [tap, ["blur"], ["focusin", { target: {} }], on("a")] as const) expect(moved([...early.slice(0, 3), own, early[3]], 3), own[0]).toBe(0);
  });

  it("removes every listener on unmount, forgets a drop at the next focus, press or key, and uses no timer or picker", () => {
    const at = analyzeSource.indexOf("const stackedClubRef");
    const effect = analyzeSource.slice(at, analyzeSource.indexOf("const previewErrorRef", at));
    const listeners = (verb: string) => Array.from(effect.matchAll(new RegExp(`window\\.${verb}EventListener\\(([^;]*)\\);`, "g"))).map((x) => x[1]);
    expect(listeners("add")).toEqual(['"resize", onResize', '"focusout", onFocusOut', '"focusin", onFocusIn, true', '"pointerdown", onPress, true',
      '"keydown", onKeyDown, true', '"keyup", onKeyUp, true', '"blur", release', '"change", onChoice, true']);
    expect(listeners("remove")).toEqual(listeners("add"));
    expect(effect.match(/dropped = null;(?: \}|\n    \});/g)).toHaveLength(3);
    expect(effect.match(/waiting = null;/g)).toHaveLength(5);
    expect(effect).toContain("dropped = null;\n      if (byKeyboard) keepClubSelectorFocus(stackedClubRef.current, deckClubRef.current, last);");
    expect(effect).toContain("if (turned) keepClubSelectorFocus(stackedClubRef.current, deckClubRef.current, turned);");
    expect(analyzeSource.match(/keepClubSelectorFocus\(/g)).toHaveLength(3);
    expect(effect).toContain("}, []);");
    expect(analyzeSource.match(/ref=\{stackedClubRef\}/g)).toHaveLength(1);
    expect(analyzeSource.match(/ref=\{deckClubRef\}/g)).toHaveLength(1);
    expect(body + effect).not.toMatch(/setTimeout|requestAnimationFrame|showPicker|\.click\(|\.blur\(|setSelectedClubId|autoFocus|matchMedia|maxTouchPoints|userAgent|innerWidth|pointerType/);
  });
});
