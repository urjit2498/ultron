/** True only for the single allowlisted owner account, with a verified email. */
export function isAllowedAccount(
  email: string | null | undefined,
  emailVerified: boolean | null | undefined,
  allowed: string | null | undefined,
): boolean {
  if (!email || !allowed || emailVerified !== true) return false;
  return email.trim().toLowerCase() === allowed.trim().toLowerCase();
}
