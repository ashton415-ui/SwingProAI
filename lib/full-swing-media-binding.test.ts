import { afterEach, describe, expect, it, vi } from "vitest";
// Vitest is not a Next.js server: the repository's test-only replacement for the `server-only` import boundary
// (as in lib/analysis-jobs-p2.test.ts). The production modules keep importing "server-only" unchanged.
vi.mock("server-only", () => ({}));
import { classifyFailedBoundSwingVideo, loadBoundSwingVideo, MAX_ANALYSIS_VIDEO_BYTES } from "@/lib/swing-video-source";
import { runWorkerOnce, type WorkerFunction, type WorkerRpc } from "@/lib/analysis-job-worker";

const owner = "11000000-0000-4000-8000-000000000001";
const key = owner + "/clip.mp4";
const base = "http://127.0.0.1:54321";
const version = "40000000-0000-4000-8000-000000000001";
const tag = '"test-tag"';

function media(infoVersion: string = version, etag: string = tag, size = 1024) {
  return { storage: { from: () => ({
    info: async () => ({ data: { version: infoVersion, etag, size }, error: null }),
    createSignedUrl: async () => ({ data: { signedUrl: base + "/storage/v1/object/sign/swing-videos/" + key + "?token=test" }, error: null }),
  }) } };
}

function response(status: number, headers: Record<string, string>) {
  const bytes = new Uint8Array(1024);
  bytes.set([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109]);
  return new Response(bytes, { status, headers });
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("full-swing bound download", () => {
  it("requires the strong ETag from the exact version on a complete conditional GET", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", base);
    const http = vi.fn<typeof fetch>(async () => response(200, { etag: tag }));
    const result = await loadBoundSwingVideo(media(), key, owner, version, MAX_ANALYSIS_VIDEO_BYTES, http);
    expect(result.status).toBe("ok");
    expect(http).toHaveBeenCalledTimes(1);
    expect(http.mock.calls[0][1]).toMatchObject({ headers: { "If-Match": tag }, redirect: "error", cache: "no-store" });
  });

  it.each([
    [null, version, tag, "media_unbound"],
    [version, "later", tag, "media_changed"],
    [version, version, 'W/"weak"', "download_failed"],
  ] as const)("refuses an unverifiable snapshot before download", async (expected, observed, etag, status) => {
    const http = vi.fn<typeof fetch>();
    expect((await loadBoundSwingVideo(media(observed, etag), key, owner, expected, MAX_ANALYSIS_VIDEO_BYTES, http)).status).toBe(status);
    expect(http).not.toHaveBeenCalled();
  });

  it("refuses a version change during a download even when both tags and sizes agree", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", base);
    let current = version;
    const object = media().storage.from();
    const storage = { storage: { from: () => ({ ...object,
      info: async () => ({ data: { version: current, etag: tag, size: 1024 }, error: null }),
    }) } };
    const result = await loadBoundSwingVideo(storage, key, owner, version, MAX_ANALYSIS_VIDEO_BYTES, async () => {
      current = "next-version";
      return response(200, { etag: tag });
    });
    expect(result.status).toBe("media_changed");
  });

  it("rejects a shortened body even when Storage supplied no Content-Length on the GET", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", base);
    const result = await loadBoundSwingVideo(media(version, tag, 2048), key, owner, version, MAX_ANALYSIS_VIDEO_BYTES,
      async () => response(200, { etag: tag }));
    expect(result.status).toBe("download_failed");
  });

  it.each([
    [412, {}, "media_changed"],
    [200, { etag: '"changed"' }, "media_changed"],
    [200, {}, "download_failed"],
    [200, { etag: 'W/"weak"' }, "download_failed"],
    [206, { etag: tag, "content-range": "bytes 0-1023/2048" }, "download_failed"],
    [200, { etag: tag, "content-length": "2048" }, "download_failed"],
  ] as [number, Record<string, string>, string][])("refuses unverified response %s %o", async (code, headers, status) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", base);
    expect((await loadBoundSwingVideo(media(), key, owner, version, MAX_ANALYSIS_VIDEO_BYTES, async () => response(code, headers))).status).toBe(status);
  });
});

describe("reopening a failed full-swing report", () => {
  it("requests a fresh upload for a changed or unbound clip and keeps temporary read errors retryable", async () => {
    const http = vi.fn<typeof fetch>();
    expect(await classifyFailedBoundSwingVideo(media(), key, owner, null, http)).toBe("video_unusable");
    expect(await classifyFailedBoundSwingVideo(media("new-version"), key, owner, version, http)).toBe("video_unusable");
    expect(await classifyFailedBoundSwingVideo(media(version, 'W/"weak"'), key, owner, version, http)).toBeNull();
    expect(http).not.toHaveBeenCalled();
  });
});

describe("real-mode worker dispatch boundary", () => {
  it.each([null, "different-version"])("never marks dispatch or calls the adapter for missing or different media", async storageVersion => {
    const calls: WorkerFunction[] = [];
    const rpc: WorkerRpc = { async call(fn) {
      calls.push(fn);
      if (fn === "acquire_analysis_job") return { ok: true, data: {
        jobId: owner, userId: owner, analysisId: owner, videoId: owner, claimId: owner, generation: 1, storagePath: key, storageVersion,
      } };
      return { ok: true, data: "failed" };
    } };
    const provider = vi.fn();
    const syntheticLoad = vi.fn();
    const result = await runWorkerOnce({ workerId: "fixture", rpc, storage: media(), video: { load: syntheticLoad },
      adapter: { providerMode: "real", run: provider } });
    expect(result).toMatchObject({ kind: "failed", failure: "video_unusable" });
    expect(calls).toEqual(["acquire_analysis_job", "fail_analysis_job"]);
    expect(provider).not.toHaveBeenCalled();
    expect(syntheticLoad).not.toHaveBeenCalled();
  });
});
