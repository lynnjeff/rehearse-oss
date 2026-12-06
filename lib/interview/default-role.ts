import "server-only";

// Fallback target role when the account has not saved one yet. Server-only so it
// never lands in public /_next/static chunks; signed-in clients get it from /api/me.
export const ACCOUNT_DEFAULT_ROLE = "Operations Supervisor — internal promotion";
