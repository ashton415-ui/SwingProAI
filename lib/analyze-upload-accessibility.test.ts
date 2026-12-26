import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ENT-1D local browser acceptance findings on the analyze page (source checks;
 * the browser run is the behavioural evidence).
 *
 *   - Every file input must stay keyboard-reachable. `display: none` (the
 *     Tailwind `hidden` class) removes an input from the tab order, so the video
 *     could only be chosen with a pointer; `sr-only` keeps it focusable and its
 *     label shows the focus ring.
 *   - The launch-monitor upsell link sits in the mobile flow and must meet the
 *     44px touch target.
 *   - Plan names and upgrade controls must be honest: no analysis depth the
 *     server does not run, and no upgrade offered while checkout is paused.
 *   - A file the analysis cannot read is refused with copy that says what to
 *     do, and raw Storage or network text never reaches the golfer.
 */
const page = readFileSync(path.join(__dirname, "..", "app/(dashboard)/analyze/page.tsx"), "utf8");
const report = readFileSync(path.join(__dirname, "..", "app/(dashboard)/analyze/[id]/AnalysisReport.tsx"), "utf8");

describe("analyze page upload controls are keyboard reachable", () => {
  const inputs = Array.from(page.matchAll(/<input type="file"[^>]*>/g), (m) => m[0]);

  it("finds the page's file inputs", () => {
    expect(inputs.length).toBe(3);
  });

  it.each(inputs.map((tag, i) => [i, tag]))("file input %i is visually hidden, not removed", (_i, tag) => {
    expect(tag).toContain('className="sr-only"');
    expect(tag).not.toMatch(/className="[^"]*\bhidden\b/);
  });

  it.each(inputs.map((tag, i) => [i, tag]))("file input %i opens on Enter as well as Space", (_i, tag) => {
    // Found by browser acceptance: Chrome opened the chooser on Space only.
    expect(tag).toContain("onKeyDown={openFileChooserOnEnter}");
  });

  it("Enter opens the chooser through the input's own click, nothing else", () => {
    expect(page).toMatch(/function openFileChooserOnEnter\(e: KeyboardEvent<HTMLInputElement>\) \{\s*if \(e\.key === "Enter"\) \{\s*e\.preventDefault\(\);\s*e\.currentTarget\.click\(\);\s*\}\s*\}/);
  });

  it("each file input's label shows a focus ring", () => {
    const labels = Array.from(page.matchAll(/<label className="([^"]*)">\s*(?:\{[^}]*\}\s*)?(?:<[A-Z][^>]*\/>\s*)?(?:<span[\s\S]*?<\/span>\s*)?<input type="file"/g), (m) => m[1]);
    expect(labels.length).toBe(3);
    for (const cls of labels) expect(cls).toMatch(/focus-within:ring-2/);
  });
});

describe("report status pill agrees with the failure panel", () => {
  // Found by local browser acceptance (ENT-1D): after a definite provider
  // failure the panel said "Analysis Failed" while the pill still showed the
  // initial "pending" from the server render. AG-WEB-READY-04 F1 / F1-A1: the
  // pill shows what the page knows about the saved status. Only the server's
  // video-unusable answer makes it "failed"; a readable 500/400 (an attempt
  // that may have recorded a failure) makes it "unconfirmed"; a 503, an
  // unreachable server, an unreadable or malformed answer, or one showing the
  // status may be out of date (404, 409) keeps the status the page last knew,
  // labelled "Last known status"; and only a valid
  // completed answer for this analysis replaces it. These are source checks;
  // lib/web-ready04-report-status.test.tsx renders every case.
  it("each answer reaches the parent as what it is: a stored failure, an unconfirmed attempt or an ambiguous outcome", () => {
    expect(report).toMatch(/if \(unusable\) onStoredFailure\?\.\(\);\s*else if \(kind === "attempt"\) onStatusNote\?\.\("unconfirmed"\);\s*else if \(kind === "unavailable" \|\| kind === "unknown" \|\| \(kind === "refused" && \(httpStatus === 404 \|\| httpStatus === 409\)\)\) onStatusNote\?\.\("last_known"\);/);
    expect(report).toMatch(/setError\(NETWORK_FAILURE_COPY\);\s*onStatusNote\?\.\("last_known"\);/);
    expect(report).toMatch(/const completed = completedAnalysis\(\(res as \{ data\?: unknown \}\)\.data, analysisId\);/);
    expect(report).toMatch(/if \(d\.id !== analysisId \|\| d\.status !== "complete"\) return null;/);
    expect(report).toContain("onComplete(completed);");
    expect(report).not.toMatch(/onComplete\(res\.data|onFailed|setFailedNow/);
  });

  it("the pill shows failed only for a stored failure and labels a status it cannot confirm as last known", () => {
    // P2: with a durable attempt state the pill names it (Queued, Analyzing, ...); without one, the saved status as before
    expect(report).toContain('{isStalled ? "interrupted" : storedFailedNow ? "failed" : statusNote === "unconfirmed" ? "unconfirmed" : jobLabel ?? analysis.status}');
    expect(report).toContain('const LAST_KNOWN_LABEL = "Last known status";');
    expect(report).toContain('const lastKnown = statusNote === "last_known" && !storedFailedNow && !isStalled;');
    expect(report).toContain('{lastKnown ? LAST_KNOWN_LABEL : "Status"}');
  });
});

describe("analyze page touch targets", () => {
  it("the launch-monitor plans link is at least 44px tall", () => {
    const link = page.match(/<Link href="\/upgrade"\s+className="([^"]*)"[^>]*>\s*<Zap size=\{12\} \/>\s*\{CHECKOUT_AVAILABLE \? "Upgrade to Birdie to Unlock"/);
    expect(link).not.toBeNull();
    expect(link![1]).toMatch(/\bmin-h-11\b/);
  });

  it("the result-panel plans link and the error dismiss button are at least 44px", () => {
    expect(page).toMatch(/<Link href="\/upgrade"\s+className="shrink-0 inline-flex items-center min-h-11 /);
    expect(page).toMatch(/aria-label="Dismiss message"\s+className="[^"]*\bmin-w-11\b[^"]*\bmin-h-11\b/);
  });
});

describe("honest plan and availability messaging", () => {
  it("shows no plan badge: the page cannot tell a current membership from a lapsed one", () => {
    for (const claim of ["Par Basic", "Birdie AI", "Eagle Deep", "{getTierDisplayName(userTier)} plan"]) expect(page).not.toContain(claim);
  });

  it("the putting refusal states the plan fact and offers no upgrade, identically on client and server", () => {
    const route = readFileSync(path.join(__dirname, "..", "app/api/analyze-swing/route.ts"), "utf8");
    const copy = "Putting analysis isn't included with your current plan.";
    expect(page).toContain(`"${copy}";`);
    expect(route).toContain(`"${copy}",`);
    expect(page + route).not.toContain("Upgrade to unlock putting analysis");
  });

  it("no Upgrade Plan call to action in the navigation while checkout is paused", () => {
    const layout = readFileSync(path.join(__dirname, "..", "app/(dashboard)/layout.tsx"), "utf8");
    expect(layout).toContain("const showUpgradeCallout = CHECKOUT_AVAILABLE && shouldShowUpgradeCallout(role, isActive);");
  });

  it("no control offers an upgrade it cannot deliver while checkout is paused", () => {
    expect(page).toContain('import { CHECKOUT_AVAILABLE } from "@/lib/billing/checkout-availability";');
    // The locked putting action is a state, not an action.
    expect(page).toContain("PUTTING NOT IN YOUR PLAN");
    expect(page).not.toContain("UPGRADE TO UNLOCK PUTTING");
    expect(page).toContain('{!CHECKOUT_AVAILABLE && " New memberships are temporarily paused."}');
    expect(page).toMatch(/\{!CHECKOUT_AVAILABLE && \(\s*<p className="text-xs text-gray-500 mt-1">New memberships are temporarily paused\.<\/p>/);
    // The local "Pro mode" toggle unlocked nothing and is gone.
    for (const gone of ["GET PRO", "Activate Pro Mode", "setShowProUpgrade", "Pro Biomechanics"]) expect(page).not.toContain(gone);
  });
});

describe("video file checks and upload recovery copy", () => {
  it("refuses a non-video or empty file before preview, and shows why without a preview", () => {
    const handle = page.slice(page.indexOf("const handleFile = useCallback("), page.indexOf("setFile(f); setPreviewUrl("));
    expect(handle).toContain("refuse(NOT_A_VIDEO_MESSAGE);");
    expect(handle).toContain("if (f.size < MIN_VIDEO_BYTES) {");
    expect(handle).toContain("refuse(EMPTY_VIDEO_MESSAGE);");
    // A refusal also drops the earlier selection, so a different video can't be sent.
    expect(handle).toContain("setFile(null); setPreviewUrl(null); setResult(null); setError(message);");
    expect(page).toMatch(/\{!previewUrl \? \(\s*<div className="flex-1 flex flex-col">[\s\S]{0,400}\{error && \(\s*<div role="alert"/);
  });

  it("refuses a final clip the analysis cannot read, before anything is uploaded", () => {
    const run = page.slice(page.indexOf("const blob = intent.blob ?? await getTrimmedBlob();"), page.indexOf(".from(BUCKET).upload("));
    expect(run).toContain("if (blob.size < MIN_VIDEO_BYTES) throw new Error(EMPTY_VIDEO_MESSAGE);");
    expect(run).toContain("if (blob.size > MAX_ANALYSIS_VIDEO_BYTES) throw new Error(CLIP_TOO_LARGE_MESSAGE);");
  });

  it("never shows raw Storage or network text", () => {
    expect(page).not.toContain("Video upload failed: ${");
    expect(page).not.toContain("Failed to register video: ${");
    expect(page).toContain("throw new Error(UPLOAD_FAILED_MESSAGE);");
    expect(page).toMatch(/err instanceof TypeError && \/Failed to fetch\|NetworkError\|Load failed\/\.test\(err\.message\)/);
    expect(page).toContain("setError(analysisStarted ? ANALYSIS_CONNECTION_LOST_MESSAGE : UPLOAD_FAILED_MESSAGE);");
  });

  it("an unusable-video refusal on the analyze page clears the selection, so the same bytes are not re-uploaded", () => {
    expect(page).toMatch(/if \(err\.status === VIDEO_UNUSABLE_STATUS\) \{\s*setFile\(null\); setPreviewUrl\(null\);/);
  });

  it("an unusable stored video sends the golfer to upload again instead of a Retry that cannot help", () => {
    expect(report).toContain("setVideoUnusable(res.status === VIDEO_UNUSABLE_STATUS);");
    expect(report).toMatch(/\{videoUnusable \? \(\s*<a\s+href="\/analyze"[\s\S]*?Upload a new video\s*<\/a>\s*\) : \(/);
  });
});

describe("a revisited failed analysis shows why, without requesting another analysis", () => {
  const reportPage = readFileSync(path.join(__dirname, "..", "app/(dashboard)/analyze/[id]/page.tsx"), "utf8");
  const swingsPage = readFileSync(path.join(__dirname, "..", "app/(dashboard)/swings/[id]/page.tsx"), "utf8");

  it("both server pages classify a failed row from its stored object, and only a failed row", () => {
    // Full-swing media binding: a full-swing row is classified against its finalized Storage version
    // (classifyFailedBoundSwingVideo); a putting row on the swings page keeps the unbound classifier. Only a failed row is
    // classified on either page.
    expect(reportPage).toContain('view.status === "failed"\n      ? await classifyFailedBoundSwingVideo(supabase, videoRow?.storage_path, user.id, videoRow?.storage_version)\n      : null;');
    expect(reportPage).toContain("failedReason={failedReason}");
    expect(swingsPage).toContain('swing.status === "failed"\n      ? (isPutt\n        ? await classifyFailedAnalysisVideo(supabase, videoRow?.storage_path, user.id)\n        : await classifyFailedBoundSwingVideo(supabase, videoRow?.storage_path, user.id, videoRow?.storage_version))\n      : null;');
  });

  it("the report's stored failed view shows the upload-again guidance with no Retry, and keeps Retry otherwise", () => {
    // AG-WEB-READY-09-P1: any other stored failure is now shown by the report's status panel (its explicit, guarded
    // "Retry analysis" action), so the two views are read from their own places; the assertions are unchanged.
    const start = report.indexOf("{isFailed && !showProcessing && failedReason === VIDEO_UNUSABLE_STATUS && (");
    const unusable = report.slice(start, report.indexOf("{isComplete && !showProcessing && <CoachingReport", start));
    expect(start).toBeGreaterThan(0);
    expect(unusable).toContain("{VIDEO_UNUSABLE_COPY}");
    expect(unusable).toContain("Upload a new video");
    expect(unusable).not.toContain("Retry");
    expect(unusable).not.toContain("onClick");
    // P2: an analysis with a durable attempt is shown by its attempt (failed attempts keep their own guidance)
    // A1: an unreadable attempt state is shown as such (the status panel), not as the stored failure's guidance
    expect(report).toContain("const showProcessing = !isComplete && (statusUnavailable || !(isFailed && failedReason === VIDEO_UNUSABLE_STATUS && !job?.attempt));");
    const other = report.slice(report.indexOf('if (storedStatus === "failed") {'));
    expect(report.indexOf('if (storedStatus === "failed") {')).toBeGreaterThan(0);
    expect(other.slice(0, 1400)).toContain("Retry");
  });

  it("the swings page names the reason or offers a way forward for every failed row", () => {
    // P2: the failed view follows the durable attempt when one exists (and the stored status otherwise)
    expect(swingsPage).toContain("{isUnusableView && (");
    expect(swingsPage).toContain('const isUnusableView = isFailedView && (failedReason === VIDEO_UNUSABLE_STATUS || job?.attempt?.failureKind === "video_unusable");');
    expect(swingsPage).toContain('{isFailedView && !isUnusableView && !hasRetryableAttempt && (');
    expect(swingsPage).toContain('This analysis didn&apos;t finish. You can retry it from its report.'); // P2: a failed attempt's way forward
    // Family-neutral, like the stalled banner beside it.
    expect(swingsPage).toContain("This analysis didn&apos;t finish. Recording the swing again starts a new analysis.");
  });

  it("the report's back link is a 44px target", () => {
    expect(reportPage).toMatch(/className="-mt-2 -ml-2 min-w-11 min-h-11 [^"]*"\s+aria-label="Back to telemetry logs"/);
  });
});

describe("dashboard navigation fits phone widths and meets the touch target", () => {
  const mobile = readFileSync(path.join(__dirname, "..", "components/navigation/MobileDashboardNavigation.tsx"), "utf8");
  const layout = readFileSync(path.join(__dirname, "..", "app/(dashboard)/layout.tsx"), "utf8");

  it("bottom tabs show a short label and keep the full one as the accessible name", () => {
    expect(mobile).toContain("{item.tabLabel ?? item.label}");
    expect(mobile).toMatch(/key=\{item\.href\}\s+href=\{item\.href\}\s+aria-label=\{item\.label\}/);
  });

  it("the logo link is a 44px target on every shell", () => {
    expect(mobile).toContain('<Link href="/" className="flex items-center gap-2 min-w-0 min-h-11">');
    expect(layout).toContain('<Link href="/" className="flex items-center gap-3 min-h-11">');
  });

  it("the italic wordmark is not clipped by its own truncation", () => {
    expect(mobile).toMatch(/italic tracking-tighter uppercase text-sm leading-none truncate pr-1/);
  });

  it("every desktop sidebar control is at least 44px tall", () => {
    // NavLink, the upgrade callout and End Session.
    const controls = Array.from(layout.matchAll(/className="(flex items-center gap-3 px-3 py-2\.5[^"]*)"/g), (m) => m[1]);
    expect(controls.length).toBe(3);
    for (const cls of controls) expect(cls).toMatch(/\bmin-h-11\b/);
  });
});

describe("the preview error banner at narrow widths and high zoom", () => {
  // AG-WEB-READY-10-P21-A1: at 200% zoom on a 320px phone (160 CSS px) the message beside the icon and the close control
  // had a few characters per line, and the banner was brought into view behind the shell's 96px two-row header (below
  // 220px) and 88px two-row tabs (below 256px), which the fixed 4.5rem/5rem offsets did not cover. Below 320px the
  // message now takes the alert's full width under the icon and close control; the offsets are the shell's own
  // dimensions and safe-area insets, used once each. Wording, role, refs, order, handlers and timing are unchanged; the
  // browser run is the behavioural evidence.
  const start = page.indexOf("{previewUrl && error && (");
  const block = page.slice(start, page.indexOf("{/* ── Timeline Scrubber ── */}", start));
  const cls = (re: RegExp) => {
    const m = block.match(re);
    expect(m).not.toBeNull();
    return m![1].split(/\s+/);
  };
  const wrapper = () => cls(/<div ref=\{previewErrorRef\}\s+className="([^"]*)"/);
  const alert = () => cls(/<div role="alert" className="([^"]*)"/);
  const message = () => cls(/<AlertCircle size=\{18\} className="text-red-400 shrink-0 mt-0\.5" \/>\s*<div className="([^"]*)">\s*<p className="text-sm text-white">\{error\}<\/p>/);
  const choose = () => cls(/onClick=\{\(\) => \{ setFile\(null\); setPreviewUrl\(null\); setResult\(null\); setError\(null\); \}\}\s+className="([^"]*)">\s*Choose another video\s*<\/button>/);
  const dismiss = () => cls(/<button onClick=\{\(\) => setError\(null\)\} aria-label="Dismiss message"\s+className="([^"]*)">\s*<X size=\{16\} \/>/);
  const RING = ["focus-visible:outline", "focus-visible:outline-2", "focus-visible:-outline-offset-2", "focus-visible:outline-golf-green"];
  // --banner-mt / --banner-mb are where the clear space begins and ends. Where space is tightest (the two-row tabs below
  // 256px, and phones under 460px tall) the banner's own scroll margins take back its 0.75rem padding, so a message that
  // fits between the bars arrives wholly between them (a margin box taller than the screen would be aligned to one edge and
  // overrun the other). Elsewhere (from 256px wide and 460px tall, and from the tablet width) every message fits with room
  // to spare, so the padding shows as space beside the bars. Each action keeps a little room when focus brings it in.
  const SCROLL_BANNER = ["scroll-mt-[calc(var(--banner-mt)-0.75rem)]", "scroll-mb-[calc(var(--banner-mb)-0.75rem)]",
    "min-[256px]:[@media(min-height:460px)]:scroll-mt-[var(--banner-mt)]", "min-[256px]:[@media(min-height:460px)]:scroll-mb-[var(--banner-mb)]",
    "md:scroll-mt-[var(--banner-mt)]", "md:scroll-mb-[var(--banner-mb)]"];
  const SCROLL_ACTION = ["scroll-mt-[calc(var(--banner-mt)+0.5rem)]", "scroll-mb-[calc(var(--banner-mb)+0.5rem)]"];

  it("finds the one preview banner, after the preview and before the timeline", () => {
    expect(start).toBeGreaterThan(0);
    expect(page.indexOf("{previewUrl && error && (", start + 1)).toBe(-1);
    expect(block.length).toBeGreaterThan(0);
  });

  it("below 320px the message takes the full width under the icon and close control; from 320px the row is as before", () => {
    expect(alert()).toEqual(expect.arrayContaining(["flex", "flex-wrap", "min-[320px]:flex-nowrap", "items-start", "gap-3", "p-3", "min-[320px]:p-4"]));
    expect(message()).toEqual(["order-last", "basis-full", "min-[320px]:order-none", "min-[320px]:basis-auto", "min-w-0"]);
    // the side margin narrows only where the shell's tabs are in two rows (below 256px)
    expect(wrapper()).toEqual(expect.arrayContaining(["px-2", "min-[256px]:px-4", "pt-3", "pb-3", "bg-black"]));
  });

  it("keeps the type and the whole message: no smaller text, truncation, clipping or hidden content", () => {
    expect(block).toContain('<p className="text-sm text-white">{error}</p>');
    expect(block).not.toMatch(/\b(truncate|line-clamp-\d|overflow-hidden|overflow-clip|hidden|sr-only|text-\[\d)/);
  });

  it("brings the banner and each action clear of the shell's header, tabs and safe-area insets, each counted once", () => {
    const w = wrapper();
    expect(w).toEqual(expect.arrayContaining([
      "[--banner-mt:calc(var(--shell-header)+env(safe-area-inset-top))]",
      // short phones: the header scrolls with the page; from lg there is no top bar
      "max-md:[@media(max-height:459px)]:[--banner-mt:env(safe-area-inset-top)]",
      "lg:[--banner-mt:env(safe-area-inset-top)]",
      "[--banner-mb:calc(var(--shell-nav)+env(safe-area-inset-bottom))]",
      // from md the phone tabs give way to the tablet rail and the desktop sidebar
      "md:[--banner-mb:env(safe-area-inset-bottom)]",
      ...SCROLL_BANNER,
    ]));
    // the margin taken back is exactly the banner's own vertical padding
    expect(w).toEqual(expect.arrayContaining(["pt-3", "pb-3"]));
    const vars = w.filter((c) => c.includes("[--banner-"));
    expect(vars.length).toBe(5);
    for (const c of vars) expect(c.match(/env\(safe-area-inset-/g)?.length).toBe(1);
    expect(block).not.toMatch(/scroll-m[tb]-\[calc\((4\.5|5)rem/);
    // the shell defines the dimensions this banner reads
    const layout = readFileSync(path.join(__dirname, "..", "app/(dashboard)/layout.tsx"), "utf8");
    expect(layout).toContain("[--shell-header:6rem] min-[220px]:[--shell-header:3.5rem] [--shell-nav:5.5rem] min-[256px]:[--shell-nav:4rem]");
    expect(choose()).toEqual(expect.arrayContaining(SCROLL_ACTION));
    expect(dismiss()).toEqual(expect.arrayContaining(SCROLL_ACTION));
  });

  it("both actions stay 44px targets with a visible keyboard focus ring", () => {
    expect(choose()).toEqual(expect.arrayContaining(["mt-3", "min-h-11", "px-4", ...RING]));
    // rounded like the card corner it sits in, so the ring follows the corner
    expect(dismiss()).toEqual(expect.arrayContaining(["ml-auto", "shrink-0", "min-w-11", "min-h-11", "rounded-xl", ...RING]));
  });

  it("keeps the wording, role, ref, order, handlers, conditional action and nearest-edge arrival", () => {
    expect(block).toContain("{(error === CLIP_TIMING_PENDING_MESSAGE || error === CLIP_TIMING_UNREADABLE_MESSAGE) && (");
    expect(block).toContain('<button type="button" onClick={() => { setFile(null); setPreviewUrl(null); setResult(null); setError(null); }}');
    const order = ["<div ref={previewErrorRef}", '<div role="alert"', "<AlertCircle", "<p ", "Choose another video", 'aria-label="Dismiss message"'].map((s) => block.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(block.match(/<button/g)?.length).toBe(2);
    expect(page).toMatch(/if \(!error \|\| !previewUrl\) return;\s*const el = previewErrorRef\.current;\s*if \(!el \|\| typeof el\.scrollIntoView !== "function"\) return;\s*el\.scrollIntoView\(\{ block: "nearest" \}\);\s*\}, \[error, previewUrl\]\);/);
  });

  it("leaves the file refusal shown without a preview as it was", () => {
    expect(page).toContain('<div role="alert" className="m-4 mb-0 bg-red-500/10 border border-red-500/40 p-3 rounded-xl flex items-start gap-2">');
  });
});
