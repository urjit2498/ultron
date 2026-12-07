import type { Instrumentation } from "next";

// Runs once when the server starts: refuse to start with an invalid environment.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getEnv } = await import("@/server/config/env");
    getEnv();
  }
}

// Monitoring hook: every unhandled server error is logged as one redacted JSON line. Point a log drain
// (Vercel → Logs → Drains) or an error tracker at these lines; nothing here sends data anywhere itself.
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const { logEvent, errorFields } = await import("@/server/observability/log");
  logEvent("error", "request.error", {
    path: request.path,
    method: request.method,
    route: context.routePath,
    kind: context.routeType,
    digest: (error as { digest?: string }).digest,
    ...errorFields(error),
  });
};
