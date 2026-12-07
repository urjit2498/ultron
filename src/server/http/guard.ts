import "server-only";
import { getOwner } from "@/server/auth/auth";
import { createRateLimiter, ROUTE_LIMITS, type RouteName } from "./rate-limit";
import { sameOrigin } from "./request";

export { safeReturnPath } from "./request";

const limiter = createRateLimiter();

/**
 * Every owner API route starts here: signed-in owner, same-origin for writes, per-route rate limit.
 * Returns the error response to send, or null to continue.
 */
export async function guard(request: Request, route: RouteName): Promise<Response | null> {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (request.method !== "GET" && request.method !== "HEAD" && !sameOrigin(request)) return Response.json({ error: "Cross-origin request refused" }, { status: 403 });
  return rateLimited(route);
}

/** Rate limit alone, for routes authenticated another way (e.g. cron jobs). */
export function rateLimited(route: RouteName): Response | null {
  const decision = limiter.check(route, ROUTE_LIMITS[route]);
  if (decision.allowed) return null;
  return Response.json({ error: "Too many requests. Slow down a little." }, { status: 429, headers: { "Retry-After": String(decision.retryAfterSeconds) } });
}
