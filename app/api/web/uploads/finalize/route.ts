import { POST as finalizeUpload } from "@/app/api/v1/uploads/finalize/route";
import { requireBearerHeader } from "@/lib/api/protected-web-boundary";

/**
 * POST /api/web/uploads/finalize — AG-WEB-READY-10-P4, the protected browser path (off by default).
 *
 * The existing POST /api/v1/uploads/finalize handler, unchanged, behind one rule: no Authorization header, no handler
 * (lib/api/protected-web-boundary.ts). The segment setting below matches the underlying handler.
 */
// Storage object-info reads must see the current generation on every request.
export const fetchCache = "force-no-store";
export async function POST(request: Request): Promise<Response> {
  return requireBearerHeader(request, finalizeUpload, "v1");
}
