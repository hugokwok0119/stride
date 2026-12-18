/** Whether `email` is in the comma-separated operator allowlist; an empty or missing list lets nobody in. */
export function isOperator(email: string | null | undefined, list: string | undefined): boolean {
  if (!email) return false;
  const wanted = email.trim().toLowerCase();
  return (list ?? "").split(",").some((entry) => entry.trim() !== "" && entry.trim().toLowerCase() === wanted);
}
