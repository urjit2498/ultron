import { redirect } from "next/navigation";
import { Orb } from "@/components/orb/Orb";
import { getOwner, signIn } from "@/server/auth/auth";

export const metadata = { title: "Sign in · ULTRON" };

const ERRORS: Record<string, string> = {
  AccessDenied: "This Google account isn't allowed to use ULTRON.",
  Configuration: "Sign-in isn't configured on the server yet.",
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getOwner()) redirect("/");
  const { error } = await searchParams;

  async function signInWithGoogle() {
    "use server";
    await signIn("google", { redirectTo: "/" });
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-10 px-6">
      <Orb state={error ? "error" : "idle"} />
      <div className="text-center">
        <h1 className="text-3xl font-medium tracking-[0.35em]">ULTRON</h1>
        <p className="mt-2 text-sm text-muted">Personal AI assistant · private access</p>
      </div>
      {error && (
        <p role="alert" className="max-w-sm rounded-lg border border-accent/40 bg-accent-soft px-4 py-2.5 text-center text-sm">
          {ERRORS[error] ?? "Sign-in failed. Try again."}
        </p>
      )}
      <form action={signInWithGoogle}>
        <button type="submit" className="rounded-full border border-border bg-surface px-6 py-3 text-sm transition-colors hover:border-accent/60 hover:bg-surface-2">
          Continue with Google
        </button>
      </form>
    </main>
  );
}
