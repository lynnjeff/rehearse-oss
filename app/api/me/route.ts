import { requireUser } from "@/lib/auth/require-user";
import { ACCOUNT_DEFAULT_ROLE } from "@/lib/interview/default-role";
import { bestStreak, inThisMonth, sessionsThisMonth, streakDays } from "@/lib/progress/trends";
import { cleanRole } from "@/lib/interview/role";
import { isTheme, type Theme } from "@/lib/theme";
import { nyStartOfMonth } from "@/lib/time/ny";
import { xaiConfigured } from "@/lib/xai/server";
import { readStoredCost } from "@/lib/cost/record";
import { monthCostTotal } from "@/lib/cost/month";
import { missingColumn } from "@/lib/db/missing-column";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

type Db = NonNullable<Awaited<ReturnType<typeof requireUser>>["supabase"]>;
type ProfileRow = { display_name?: string; target_role?: string | null; theme?: string | null };
type SessionRow = { started_at: string; mode: string; cost?: unknown };

/** How many recent sessions feed the streaks and month counts. */
const RECENT_SESSIONS = 400;

function displayInitials(name: string, email?: string | null): string {
  const words = name.trim().split(/\s+/).filter((word) => word.length > 0);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[words.length - 1]![0] ?? ""}`.toUpperCase();
  }
  if (words.length === 1 && words[0]!.length >= 2 && words[0]!.toLowerCase() !== "you") {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  const letters = (email ?? "").split("@")[0]?.replace(/[^a-zA-Z]/g, "") ?? "";
  if (letters.length >= 2) return letters.slice(0, 2).toUpperCase();
  if (letters.length === 1) return letters.toUpperCase();
  return "·";
}


/** One profile read with every column (migrations 0006 and 0007). Older columns only if one is missing. */
async function loadProfile(db: Db, userId: string): Promise<ProfileRow | null> {
  for (const columns of ["display_name, target_role, theme", "display_name, target_role", "display_name"]) {
    const result = await db.from("profiles").select(columns).eq("id", userId).maybeSingle();
    if (!result.error) return (result.data ?? null) as ProfileRow | null;
    if (!missingColumn(result.error)) return null;
  }
  return null;
}

/**
 * One sessions read for streaks, month counts and this month's cost. A second read only when the
 * recent window might not cover the whole month, or before the cost column existed (migration 0004).
 */
async function loadSessions(db: Db, userId: string, monthStart: Date) {
  const recent = (columns: string) =>
    db.from("sessions").select(columns).eq("user_id", userId).order("started_at", { ascending: false }).limit(RECENT_SESSIONS);
  const withCost = await recent("started_at, mode, cost");
  if (withCost.error) {
    const plain = await recent("started_at, mode");
    return { rows: ((plain.data ?? []) as unknown as SessionRow[]), monthCost: null };
  }
  const rows = (withCost.data ?? []) as unknown as SessionRow[];
  const oldest = rows.at(-1);
  const coversMonth = rows.length < RECENT_SESSIONS || (oldest ? new Date(oldest.started_at) < monthStart : true);
  if (coversMonth) {
    const inMonth = rows.filter((row) => new Date(row.started_at) >= monthStart);
    return { rows, monthCost: monthCostTotal(inMonth.map((row) => readStoredCost(row.cost))) };
  }
  // A very busy month: read the month's costs on their own, as before.
  const { data, error } = await db
    .from("sessions")
    .select("cost")
    .eq("user_id", userId)
    .gte("started_at", monthStart.toISOString())
    .limit(1000);
  return { rows, monthCost: error ? null : monthCostTotal(((data ?? []) as Array<{ cost?: unknown }>).map((row) => readStoredCost(row.cost))) };
}

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) {
    const status = auth.reason === "unconfigured" ? 503 : 401;
    return NextResponse.json({ error: "Sign in again." }, { status });
  }
  const db = auth.supabase;
  const userId = auth.user.id;
  const now = new Date();
  // Months, like days, are New York calendar months.
  const monthStart = nyStartOfMonth(now);

  // The profile (after making sure the row exists) and the sessions are read at the same time.
  // Signed-in user's own rows only (RLS and the user filter).
  const [profile, sessions] = await Promise.all([
    db
      .from("profiles")
      .upsert({ id: userId, display_name: "You" }, { onConflict: "id", ignoreDuplicates: true })
      .then(
        () => loadProfile(db, userId),
        () => loadProfile(db, userId),
      ),
    loadSessions(db, userId, monthStart),
  ]);

  const dates = sessions.rows.map((row) => new Date(row.started_at));
  const month = sessions.rows.filter((row) => inThisMonth(new Date(row.started_at), now));
  const monthCost = sessions.monthCost;

  const name = profile?.display_name?.trim() || "You";
  const savedRole = cleanRole(profile?.target_role);
  return NextResponse.json({
    name,
    initials: displayInitials(name, auth.user.email),
    email: auth.user.email,
    streak: streakDays(dates, now),
    bestStreak: bestStreak(dates),
    monthSessions: sessionsThisMonth(dates, now),
    monthPractice: month.filter((row) => row.mode === "drill" || row.mode === "question").length,
    coachConnected: xaiConfigured(),
    defaultRole: savedRole ?? ACCOUNT_DEFAULT_ROLE,
    monthCostUsd: monthCost?.totalUsd ?? null,
    monthCostSessions: monthCost?.sessions ?? 0,
    // Only when a theme has been picked; otherwise the phone keeps its own.
    ...(isTheme(profile?.theme) ? { theme: profile.theme } : {}),
  });
}

/**
 * Save the signed-in user's target role and/or theme. The server checks both, and writes only
 * those columns on the user's own profile row (row security plus column-only update grants,
 * migrations 0006 and 0007). No service role.
 */
export async function PATCH(request: Request) {
  const auth = await requireUser();
  if (!auth.user) {
    const status = auth.reason === "unconfigured" ? 503 : 401;
    return NextResponse.json({ error: "Sign in again." }, { status });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "That change couldn't be read." }, { status: 400 });
  }
  const input = (body ?? {}) as { targetRole?: unknown; theme?: unknown };
  const changes: { target_role?: string; theme?: Theme } = {};
  if (input.targetRole !== undefined) {
    const role = cleanRole(input.targetRole);
    if (!role) return NextResponse.json({ error: "Add a target role first." }, { status: 400 });
    changes.target_role = role;
  }
  if (input.theme !== undefined) {
    if (!isTheme(input.theme)) return NextResponse.json({ error: "Pick System, Light, or Dark." }, { status: 400 });
    changes.theme = input.theme;
  }
  if (!changes.target_role && !changes.theme) return NextResponse.json({ error: "Add a target role first." }, { status: 400 });

  await auth.supabase.from("profiles").upsert(
    { id: auth.user.id, display_name: "You" },
    { onConflict: "id", ignoreDuplicates: true },
  );
  const { data, error } = await auth.supabase
    .from("profiles")
    .update(changes)
    .eq("id", auth.user.id)
    .select(Object.keys(changes).join(", "))
    .maybeSingle();
  if (error || !data) {
    console.warn("[profile] change not saved", JSON.stringify({ code: error?.code ?? "no_row" }));
    const message = changes.theme && !changes.target_role
      ? "Couldn't save the theme to your account just now. It's kept on this phone."
      : "Couldn't save the role just now. It's kept on this phone.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
  return NextResponse.json({
    ...(changes.target_role ? { targetRole: changes.target_role } : {}),
    ...(changes.theme ? { theme: changes.theme } : {}),
  });
}
