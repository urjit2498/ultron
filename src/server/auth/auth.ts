import "server-only";
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { writeAuditSafely } from "@/server/audit/log";
import { isAllowedAccount } from "./allowlist";

// Read lazily from process.env so `next build` works without secrets;
// instrumentation.ts validates them when the server starts.
export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 7 },
  pages: { signIn: "/signin", error: "/signin" },
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      // Sign-in only needs identity; Calendar scopes are requested separately in M4.
      authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
    }),
  ],
  callbacks: {
    async signIn({ profile }) {
      const allowed = isAllowedAccount(profile?.email, profile?.email_verified as boolean | undefined, process.env.ALLOWED_GOOGLE_ACCOUNT);
      await writeAuditSafely({
        actor: "owner",
        action: "auth.sign_in",
        outcome: allowed ? "success" : "denied",
        summary: allowed ? undefined : "Sign-in attempt from a non-allowlisted account",
      });
      return allowed;
    },
  },
});

export type Owner = { email: string; name: string | null; image: string | null };

/** Returns the owner for this request, or null. Re-checks the allowlist on every call. */
export async function getOwner(): Promise<Owner | null> {
  const session = await auth();
  const email = session?.user?.email;
  // The JWT only exists after a verified, allowlisted sign-in; re-check in case the allowlist changed.
  if (!isAllowedAccount(email, true, process.env.ALLOWED_GOOGLE_ACCOUNT) || !email) return null;
  return { email, name: session.user?.name ?? null, image: session.user?.image ?? null };
}
