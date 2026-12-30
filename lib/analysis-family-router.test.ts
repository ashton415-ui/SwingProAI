import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { classifyAnalysisFamilyRoute } from "./analysis-family-router";

/**
 * EQ5A — SERVER ANALYSIS ROUTER.
 *
 * Part A executes the pure classifier directly. Part B is static/structural: it
 * reads the route source and asserts a contract. It does NOT import or execute
 * the route handler, does NOT read process.env, and contacts nothing.
 *
 * The routing value is public.swing_analysis.analysis_family, written only by
 * apply_swing_analysis_equipment_snapshot() on INSERT and immutable afterwards.
 * It cannot come from the request, and these tests exist to keep it that way.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

/** Reads a repo-relative source file, normalized to LF so no assertion here
 *  depends on whether this checkout has CRLF or LF line endings. */
function readSource(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n");
}

const ANALYZE_API = "app/api/analyze-swing/route.ts";
const apiSource = readSource(ANALYZE_API);

/**
 * The POST handler body only.
 *
 * Ordering assertions must compare execution sites, not declarations. The file
 * header docblock names extractSwingMetrics(), and fetchVideoBytes() is defined
 * as a module helper — both appear long before the handler runs. Slicing to the
 * handler removes those, leaving exactly one occurrence of each anchor.
 */
const handlerSource = (() => {
  const start = apiSource.indexOf("export async function POST(");
  if (start < 0) throw new Error("POST handler not found in the Analyze API route");
  return apiSource.slice(start);
})();

/** Index of `needle` in the handler, failing the test if it is absent. */
function anchor(needle: string): number {
  const index = handlerSource.indexOf(needle);
  expect(index, `missing handler anchor: ${needle}`).toBeGreaterThanOrEqual(0);
  return index;
}

/** The RequestBody interface body, so a ban applies to the client contract
 *  rather than to the whole route. */
const requestBodySource = (() => {
  const start = apiSource.indexOf("interface RequestBody {");
  if (start < 0) throw new Error("RequestBody interface not found");
  const end = apiSource.indexOf("\n}", start);
  if (end < 0) throw new Error("RequestBody interface is unterminated");
  return apiSource.slice(start, end);
})();

/** Every line carrying a console call. The route's console calls are each on a
 *  single line, so a line scan is sufficient and needs no paren parsing. */
const consoleLines = apiSource
  .split("\n")
  .filter((line) => line.includes("console."));

const PUTTING_COPY = "Putting analysis is coming soon.";
const UNSUPPORTED_COPY = "Analysis failed. Please try again.";

// ─── PART A — the pure classifier ────────────────────────────────────────────

describe("EQ5A analysis-family router — pure classification", () => {
  it("routes a full_swing family to the existing full-swing pipeline", () => {
    expect(classifyAnalysisFamilyRoute("full_swing")).toBe("full_swing_pipeline");
  });

  /**
   * A literal null is a deliberately persisted state: the snapshot producer
   * nulls the family whenever club_id is null, and the equipment-context
   * constraint permits that exact all-null row. Analyzing without a club is a
   * shipping capability, so it must keep reaching the full-swing pipeline.
   */
  it("routes a literal null family to full swing as the no-club compatibility case", () => {
    expect(classifyAnalysisFamilyRoute(null)).toBe("full_swing_pipeline");
  });

  it("routes a putting family to the server putting pipeline", () => {
    expect(classifyAnalysisFamilyRoute("putting")).toBe("putting_pipeline");
  });

  /**
   * undefined means the expected field was absent from the runtime row shape.
   * That proves nothing about the golfer's equipment, so it must not inherit
   * the no-club allowance.
   */
  it("fails closed when the family field is missing from the row", () => {
    expect(classifyAnalysisFamilyRoute(undefined)).toBe("unsupported_family");
  });

  it("fails closed on a plausible but unrecognized family", () => {
    expect(classifyAnalysisFamilyRoute("chip")).toBe("unsupported_family");
  });

  it("fails closed on a case variant rather than normalizing it", () => {
    expect(classifyAnalysisFamilyRoute("FULL_SWING")).toBe("unsupported_family");
  });

  it("fails closed on an empty string", () => {
    expect(classifyAnalysisFamilyRoute("")).toBe("unsupported_family");
  });

  it("fails closed on a number", () => {
    expect(classifyAnalysisFamilyRoute(0)).toBe("unsupported_family");
  });

  it("fails closed on a boolean", () => {
    expect(classifyAnalysisFamilyRoute(false)).toBe("unsupported_family");
  });

  it("fails closed on an object", () => {
    expect(classifyAnalysisFamilyRoute({ analysis_family: "full_swing" })).toBe(
      "unsupported_family",
    );
  });

  it("fails closed on an array", () => {
    expect(classifyAnalysisFamilyRoute(["full_swing"])).toBe("unsupported_family");
  });

  /**
   * The regression this test exists for: a loose-equality or falsy check would
   * collapse null and undefined and silently send a malformed row into Gemini
   * full-swing analysis. They must classify differently, permanently.
   */
  it("never treats a missing field as equivalent to a persisted null", () => {
    expect(classifyAnalysisFamilyRoute(null)).not.toBe(
      classifyAnalysisFamilyRoute(undefined),
    );
    expect(classifyAnalysisFamilyRoute(null)).toBe("full_swing_pipeline");
    expect(classifyAnalysisFamilyRoute(undefined)).toBe("unsupported_family");
  });
});

// ─── PART B — the route source contract ──────────────────────────────────────

describe("EQ5A analysis-family router — Analyze API source contract", () => {
  it("imports the pure classifier from the shared helper", () => {
    expect(apiSource).toContain(
      'import { classifyAnalysisFamilyRoute } from "@/lib/analysis-family-router";',
    );
  });

  it("classifies the database-authored family from the owned row", () => {
    expect(apiSource).toContain(
      "classifyAnalysisFamilyRoute(analysisRow.analysis_family)",
    );
    // Exactly one read: the classifier argument. Nothing else in the route may
    // touch the field, which is what keeps it out of logs and writes below.
    expect(apiSource.split("analysisRow.analysis_family")).toHaveLength(2);
  });

  it("authenticates and proves ownership before it routes", () => {
    const owned = anchor('.eq("user_id", user.id)');
    const notFound = anchor('{ error: "Analysis record not found." }');
    const router = anchor("classifyAnalysisFamilyRoute(analysisRow.analysis_family)");
    expect(owned).toBeLessThan(notFound);
    expect(notFound).toBeLessThan(router);
  });

  it("routes before the row-status diagnostic", () => {
    expect(anchor("classifyAnalysisFamilyRoute(analysisRow.analysis_family)")).toBeLessThan(
      anchor('console.log("[analyze-swing] row status:", analysisRow.status)'),
    );
  });

  /**
   * A completed putting row must never be answered by the full-swing replay,
   * which serves a stored full-swing result. ENT-1A replaced the old rerun
   * warning with that replay, so the routing order is asserted against it.
   */
  it("routes before the full-swing completed-row replay", () => {
    expect(anchor("classifyAnalysisFamilyRoute(analysisRow.analysis_family)")).toBeLessThan(
      anchor("completed analysis served from the stored row"),
    );
  });

  it("routes before the first row mutation", () => {
    expect(anchor("classifyAnalysisFamilyRoute(analysisRow.analysis_family)")).toBeLessThan(
      anchor('status: "processing"'),
    );
  });

  /**
   * This test once required the pipeline call to appear within 200 characters
   * of the putting branch. That was a way of saying "nothing runs in between",
   * and it held only while nothing needed to. EQ5C-B puts the execution
   * entitlement gate exactly there, so the character budget is retired and the
   * ordering it stood for is asserted directly instead — which is the stronger
   * statement, because it names what must run in between rather than forbidding
   * everything.
   */
  it("hands a putting family to the server putting pipeline, behind the entitlement gate", () => {
    const branch = anchor('analysisRoute === "putting_pipeline"');
    const rest = handlerSource.slice(branch);

    expect(rest).toContain("runPuttingAnalysis(supabase, analysisRow, analysisId, user.id)");
    expect(apiSource).toContain("async function runPuttingAnalysis(");

    // Inside the branch, in this order: read the tier, narrow it, judge it,
    // then run. Any reordering breaks one of these comparisons.
    const tierQuery = rest.indexOf('.select("subscription_tier")');
    const narrowing = rest.indexOf("isSubscriptionTier(");
    const entitlement = rest.indexOf("canUsePuttingAnalysis(");
    const pipeline = rest.indexOf("runPuttingAnalysis(supabase, analysisRow, analysisId, user.id)");

    expect(tierQuery, "the putting branch must read the current tier").toBeGreaterThanOrEqual(0);
    expect(narrowing, "the stored tier must be narrowed before use").toBeGreaterThan(tierQuery);
    expect(entitlement, "entitlement must be judged after narrowing").toBeGreaterThan(narrowing);
    expect(pipeline, "the pipeline must run only after the gate").toBeGreaterThan(entitlement);
  });

  /**
   * The gate has to sit outside runPuttingAnalysis, because every putting side
   * effect — the cached-result early return first among them — lives inside it.
   * A gate placed within the helper would run after the cache had already
   * answered.
   */
  it("gates before the helper, so the putting cache cannot answer first", () => {
    const gate = anchor("canUsePuttingAnalysis(");
    const call = anchor("runPuttingAnalysis(supabase, analysisRow, analysisId, user.id)");
    expect(gate).toBeLessThan(call);

    expect(puttingHelperSource).not.toContain("canUsePuttingAnalysis");
    expect(puttingHelperSource).not.toContain('.select("subscription_tier")');
    expect(puttingHelperSource).toContain(
      "isPersistedPuttingAnalysisV1(analysisRow.putting_analysis)",
    );
  });

  it("leaves the other two families free of the putting entitlement", () => {
    // Scoped to each branch: only putting pays for putting.
    const putting = anchor('analysisRoute === "putting_pipeline"');
    const unsupported = anchor('analysisRoute === "unsupported_family"');
    const puttingBranch = handlerSource.slice(putting, unsupported);
    const afterPutting = handlerSource.slice(unsupported);

    expect(puttingBranch).toContain("canUsePuttingAnalysis(");
    expect(afterPutting, "full swing and unsupported must not consult it").not.toContain(
      "canUsePuttingAnalysis(",
    );
    expect(afterPutting).not.toContain('.select("subscription_tier")');
  });

  it("refuses an unsupported family with the fixed generic copy and a 500", () => {
    const branch = anchor('analysisRoute === "unsupported_family"');
    const rest = handlerSource.slice(branch);
    expect(rest).toContain(`{ error: "${UNSUPPORTED_COPY}" }`);
    expect(rest.slice(0, 400)).toContain("{ status: 500 }");
  });

  /**
   * Both refusals must precede every full-swing execution site, not merely the
   * database write: no Gemini credential lookup, no biometric merge, no signed
   * URL, no video download, no model call.
   */
  it("refuses before every full-swing execution anchor", () => {
    const putting = anchor('analysisRoute === "putting_pipeline"');
    const unsupported = anchor('analysisRoute === "unsupported_family"');
    for (const site of [
      // The credential now resolves through a route-local getter at the same
      // runtime position; the precedence itself is asserted separately.
      "const geminiKey = resolveGeminiKey()",
      "extractSwingMetrics(",
      // ENT-1D: the owner-bound Storage load replaced the inline sign + fetch.
      // Full-swing media binding: the full-swing load is now the version-bound one (loadBoundSwingVideo); putting keeps
      // loadOwnedSwingVideo in its own helper, outside this handler.
      "loadBoundSwingVideo(",
      // ENT-1D S6: the provider call is the single-attempt transport.
      "generateContentOnce(",
    ]) {
      const at = anchor(site);
      expect(putting, `putting refusal must precede ${site}`).toBeLessThan(at);
      expect(unsupported, `unsupported refusal must precede ${site}`).toBeLessThan(at);
    }
  });

  /**
   * Scoped to the interface, not the whole route: the server legitimately reads
   * the persisted family, but the client may never name it.
   */
  it("gives the request body no routing authority", () => {
    expect(requestBodySource).toContain("analysisId: string;");
    for (const field of [
      "analysis_family",
      "swing_category",
      "club_id",
      "club_type",
      "isPutting",
      "selectedPutter",
      "equipment_snapshot",
    ]) {
      expect(
        requestBodySource,
        `RequestBody must not accept ${field}`,
      ).not.toContain(field);
    }
  });

  it("never writes the immutable equipment routing context", () => {
    expect(apiSource).not.toContain("club_id");
    // EQ5B-S1 reads the immutable snapshot for the putting prompt.
    expect(apiSource).toContain("analysisRow.equipment_snapshot");
    // A write would appear as an object property; the reads never do.
    expect(apiSource).not.toMatch(/\bequipment_snapshot\s*:/);
    expect(apiSource).not.toContain("analysis_family:");
    expect(apiSource).toContain("analysisRow.analysis_family");
  });

  it("keeps the family out of the logs and the existing pipeline intact", () => {
    for (const line of consoleLines) {
      expect(line, "a console call must not carry the family value").not.toContain(
        "analysisRow.analysis_family",
      );
      expect(line, "a console call must not carry the route binding").not.toContain(
        "analysisRoute",
      );
    }
    expect(apiSource).toContain(
      'console.error("[analyze-swing] unsupported analysis family")',
    );
    // Neither fixed response names a family, a value, or an identifier.
    for (const copy of [PUTTING_COPY, UNSUPPORTED_COPY]) {
      expect(copy).not.toContain("analysis_family");
      expect(copy).not.toContain("full_swing");
      expect(copy).not.toContain("putting_pipeline");
    }
    // ENT-1D S6: the model is fixed in the transport the route calls.
    expect(apiSource).toContain('from "@/lib/gemini-transport"');
    expect(readSource("lib/gemini-transport.ts")).toContain('export const GEMINI_MODEL = "gemini-2.5-flash";');
    expect(apiSource).toContain("SYSTEM_INSTRUCTION");
    expect(apiSource).toContain("RESPONSE_SCHEMA");
    expect(apiSource).toContain("temperature: 0.0");
    expect(apiSource).toContain("maxOutputTokens: 16384");
  });
});

// ─── PART C — the EQ5B-S1 putting pipeline contract ──────────────────────────

/** The route-local putting helper only. Ordering inside it must be judged
 *  against its own body, not against the full-swing handler. */
const puttingHelperSource = (() => {
  const start = apiSource.indexOf("async function runPuttingAnalysis(");
  if (start < 0) throw new Error("runPuttingAnalysis not found in the Analyze API route");
  const end = apiSource.indexOf("export async function POST(", start);
  if (end < 0) throw new Error("POST handler not found after the putting helper");
  return apiSource.slice(start, end);
})();

function puttingAnchor(needle: string): number {
  const index = puttingHelperSource.indexOf(needle);
  expect(index, `missing putting anchor: ${needle}`).toBeGreaterThanOrEqual(0);
  return index;
}

describe("EQ5B-S1 putting pipeline — Analyze API source contract", () => {
  // ENT-1D: the unconditional processing write became an atomic execution
  // claim, and the cached result is answered through the shared serializer.
  it("checks the semantically valid cache before any mutation or model call", () => {
    const cache = puttingAnchor("isPersistedPuttingAnalysisV1(analysisRow.putting_analysis)");
    expect(cache).toBeLessThan(puttingAnchor("claimAnalysisExecution("));
    expect(cache).toBeLessThan(puttingAnchor("generateContentOnce("));
    expect(puttingHelperSource.slice(cache, cache + 400)).toContain(
      "data: serializeAnalysisResult(analysisRow, PUTTING_RESULT_ACCESS)",
    );
  });

  it("never reaches the model when the claim cannot be taken or is lost", () => {
    const unavailable = puttingAnchor('if (puttingClaim.outcome === "unavailable") {');
    const notClaimed = puttingAnchor('if (puttingClaim.outcome === "not_claimed") {');
    const dispatch = puttingAnchor("await markProviderDispatched(");
    const model = puttingAnchor("generateContentOnce(");
    expect(unavailable).toBeLessThan(model);
    expect(notClaimed).toBeLessThan(model);
    expect(dispatch).toBeLessThan(model);
    expect(puttingHelperSource.slice(unavailable, unavailable + 400)).toContain("status: 500");
    // A refused dispatch never falls through to the model: it releases the
    // claim (outage) or answers in progress (superseded).
    expect(puttingHelperSource.slice(dispatch - 10, dispatch + 220)).toContain("return await dispatchRefused(");
  });

  it("requires usable video bytes before the model is called", () => {
    // ENT-1D: the owner-bound Storage load (lib/swing-video-source.ts).
    expect(puttingAnchor("await loadOwnedSwingVideo(")).toBeLessThan(puttingAnchor("generateContentOnce("));
    const noVideo = puttingAnchor("if (!inlineVideo) {");
    expect(noVideo).toBeLessThan(puttingAnchor("generateContentOnce("));
    expect(puttingHelperSource.slice(noVideo, noVideo + 500)).toContain(
      '"[analyze-swing] putting requires video"',
    );
  });

  it("borrows no full-swing biomechanics or client metrics", () => {
    for (const banned of ["clientMetrics", "extractSwingMetrics(", "buildMetricsContext(", "mediapipeMetrics"]) {
      expect(puttingHelperSource, `putting must not use ${banned}`).not.toContain(banned);
    }
  });

  it("writes exactly status, putting_analysis and putting_score on success", () => {
    // EQ5F-E widened this write from two fields to three. The envelope and the
    // score are stored in one statement, so a completed putting analysis can
    // never exist without its score; the ban list below is unchanged, because
    // widening the contract must not quietly admit anything else.
    const write = puttingAnchor("putting_score: puttingScore,");
    const update = puttingHelperSource.lastIndexOf(".update({", write);
    expect(update).toBeGreaterThanOrEqual(0);
    const objectEnd = puttingHelperSource.indexOf("})", write);
    expect(objectEnd).toBeGreaterThan(write);
    const payload = puttingHelperSource.slice(update, objectEnd + 2);

    expect(payload).toContain('status: "complete"');
    expect(payload).toContain("putting_analysis: persistedPuttingAnalysis,");
    expect(payload).toContain("putting_score: puttingScore,");

    const assignedKeys = (payload.match(/^\s{8}([a-z_]+):/gm) ?? []).map((line) =>
      line.trim().replace(":", ""),
    );
    // ENT-1D: processing_claim_proof is the holder's per-write claim proof,
    // consumed by the database guard and never stored (20261027120000).
    expect(assignedKeys.slice().sort()).toEqual([
      "processing_claim_proof",
      "putting_analysis",
      "putting_score",
      "status",
    ]);
    expect(payload).toContain("processing_claim_proof: puttingClaimId,");

    for (const banned of [
      "putt_analytics",
      "putt_tempo_ratio",
      "face_angle_at_impact_deg",
      "path_deviation_mm",
      "equipment_snapshot:",
      "analysis_family:",
      "club_id",
      "analysis_mode",
      "model_used",
      "swing_highlights",
      "mechanical_deficiencies",
    ]) {
      expect(payload, `putting success write must not contain ${banned}`).not.toContain(banned);
    }
  });

  it("derives the score from the persisted envelope before persisting either", () => {
    const build = puttingAnchor("buildPersistedPuttingAnalysis(puttingValidated.response)");
    const score = puttingAnchor("computePuttingScoreFromAnalysisV1(persistedPuttingAnalysis");
    const admin = puttingAnchor("createAdminClient()");
    const write = puttingAnchor("putting_score: puttingScore,");

    expect(puttingAnchor("validatePuttingModelResponse(puttingParsed)")).toBeLessThan(build);
    expect(build).toBeLessThan(score);
    expect(score).toBeLessThan(admin);
    expect(admin).toBeLessThan(write);
  });

  it("bounds the privileged completion write and proves exactly one affected row", () => {
    const write = puttingAnchor("putting_score: puttingScore,");
    const region = puttingHelperSource.slice(write, write + 600);

    for (const filter of [
      '.eq("id", analysisId)',
      '.eq("user_id", authenticatedUserId)',
      '.eq("analysis_family", "putting")',
      '.is("putting_score", null)',
      ".select()",
    ]) {
      expect(region, `privileged write must carry ${filter}`).toContain(filter);
    }

    expect(puttingHelperSource).toContain("puttingUpdatedRows.length !== 1");
    expect(puttingHelperSource).toContain("await markFailed();");
    // A single-row helper would collapse "no row matched" into the same shape
    // as "one row updated", which is the distinction this contract exists for.
    expect(region).not.toContain(".single()");
  });

  it("fails closed when the deterministic score is unavailable", () => {
    const guard = puttingAnchor("if (puttingScore === null) {");
    const admin = puttingAnchor("createAdminClient()");
    expect(guard).toBeLessThan(admin);
    expect(puttingHelperSource.slice(guard, admin)).toContain("await markFailed();");
  });

  it("keeps the elevated client to the completion write alone", () => {
    expect(
      (puttingHelperSource.match(/createAdminClient\(\)/g) ?? []).length,
      "the admin client must be constructed exactly once",
    ).toBe(1);
    // Analysis request authority closure: the golfer's session holds no UPDATE
    // on swing_analysis, so the status writes in this helper go through the
    // route's trusted writer, bound to this row and this owner. The Storage
    // read stays with the golfer's own session.
    expect(puttingHelperSource).not.toContain('await supabase\n    .from("swing_analysis")');
    // ENT-1D: the Storage read goes through the owner-bound loader, still on
    // the golfer's own session client.
    expect(puttingHelperSource).toContain("await loadOwnedSwingVideo(supabase, ");
    // ENT-1D: the processing transition is the atomic claim in
    // lib/analysis-execution-claim.ts (the server-only writer, bound to this
    // row, owner and family); the completion write is fenced by the claim, and
    // the failure write is the module's shared holder release (R1: it clears
    // an undispatched lease), bound to this row, owner and claim.
    expect(puttingHelperSource).toContain('family: "putting"');
    expect(puttingHelperSource).toContain('.eq("processing_claim_id", puttingClaimId)');
    expect(puttingHelperSource).not.toContain('.update({ status: "failed" })');
    expect(puttingHelperSource).toContain(
      "await releaseAnalysisClaimAsFailed({ analysisId, userId: authenticatedUserId, claimId: puttingClaimId });",
    );
  });

  it("persists only after structural and semantic validation succeed", () => {
    const validate = puttingAnchor("validatePuttingModelResponse(puttingParsed)");
    const reject = puttingAnchor("if (!puttingValidated.ok) {");
    const build = puttingAnchor("buildPersistedPuttingAnalysis(puttingValidated.response)");
    expect(validate).toBeLessThan(reject);
    expect(reject).toBeLessThan(build);
    expect(puttingHelperSource.slice(reject, build)).toContain(
      '"[analyze-swing] putting response rejected"',
    );
  });
});
