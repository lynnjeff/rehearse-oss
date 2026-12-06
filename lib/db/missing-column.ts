export type DbError = { code?: string; message?: string } | null;

/** A column the code asks for isn't in the database yet (a migration hasn't been applied). */
export function missingColumn(error: DbError): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  const message = error.message ?? "";
  return /column/i.test(message) && /(does not exist|could not find)/i.test(message);
}
