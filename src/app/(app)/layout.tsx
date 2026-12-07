import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { getOwner } from "@/server/auth/auth";

// Every page in this group requires the allowlisted owner. API routes check separately.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await getOwner())) redirect("/signin");
  return <AppShell>{children}</AppShell>;
}
