"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useOnline } from "@/components/use-online";
import { clearLocalPracticeData } from "@/lib/offline/store";
import { cx } from "@/lib/utils";
import { parseTheme, THEME_LABEL, THEMES, type Theme } from "@/lib/theme";
import { chooseTheme } from "@/lib/theme-client";

export function Shell({
  children,
  tab,
  example = false,
  initials = "·",
  email,
  night = false,
  nav = true,
}: {
  children: ReactNode;
  tab?: "home" | "practice" | "progress";
  example?: boolean;
  initials?: string;
  email?: string;
  night?: boolean;
  nav?: boolean;
}) {
  // An app shell pinned to the screen: only the middle scrolls, and the tab bar is a plain flex child
  // under it. iOS home-screen apps mis-place position:fixed/sticky bars while scrolling (WebKit bug
  // 301172), so the bar never uses them; it pads itself for the home indicator instead.
  return (
    <div className="fixed inset-0 flex justify-center bg-sand">
      <div
        className={cx(
          "relative flex h-full w-full max-w-[430px] flex-col shadow-[0_0_0_1px_rgba(28,25,22,0.04)]",
          night ? "bg-night text-white" : "bg-cream text-ink",
        )}
      >
        <div data-scroll-area className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
          <OfflineBanner night={night} />
          {!night ? <BrandHeader example={example} initials={initials} email={email} /> : null}
          <div className={cx(nav && tab ? "pb-6" : "pb-[env(safe-area-inset-bottom)]")}>{children}</div>
        </div>
        {nav && tab ? <BottomNav tab={tab} /> : null}
      </div>
    </div>
  );
}

export function BrandHeader({
  example,
  initials,
  email,
}: {
  example?: boolean;
  initials: string;
  email?: string;
}) {
  return (
    <header className="flex items-center gap-3 px-5 pt-5 pb-2">
      <div className="flex items-center gap-2.5">
        <Logo />
        <span className="font-serif text-[28px] leading-none tracking-tight">Rehearse</span>
      </div>
      <div className="ml-auto flex items-center gap-2">
        {example ? (
          <span className="rounded-full border border-line bg-card px-2 py-1 text-[10px] font-bold tracking-[0.08em] text-muted">
            EXAMPLE DATA
          </span>
        ) : null}
        <Avatar initials={initials} email={email} />
      </div>
    </header>
  );
}

function Logo() {
  return (
    <span className="grid h-9 w-9 place-items-center rounded-[11px] bg-teal text-white">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <path
          fill="currentColor"
          d="M9 1.2 10.3 6.7 15.8 8 10.3 9.3 9 14.8 7.7 9.3 2.2 8 7.7 6.7 9 1.2Z"
        />
      </svg>
    </span>
  );
}

function Avatar({ initials, email }: { initials: string; email?: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <div className="relative">
      <button
        type="button"
        className="grid h-9 w-9 place-items-center rounded-full border border-line bg-card text-xs font-bold text-ink"
        onClick={() => setOpen((value) => !value)}
        aria-label="Options"
        aria-expanded={open}
      >
        {initials}
      </button>
      {open && email ? (
        <div className="absolute right-0 z-20 mt-2 w-64 rounded-2xl border border-line bg-card p-3 text-sm shadow-lg" aria-label="Options">
          <p className="truncate text-muted">{email}</p>
          <ThemePicker />
          <Link href="/progress#history" className="mt-3 block font-semibold text-teal" onClick={() => setOpen(false)}>
            Past sessions
          </Link>
          <button
            type="button"
            className="mt-3 block text-teal"
            onClick={async () => {
              await clearLocalPracticeData();
              // Loaded only on this tap, so every other page skips the Supabase library.
              const supabase = await import("@/lib/supabase/browser")
                .then(({ createBrowserSupabase }) => createBrowserSupabase())
                .catch(() => null);
              await supabase?.auth.signOut();
              router.replace("/login");
              router.refresh();
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ThemePicker() {
  const [theme, setTheme] = useState<Theme>(() =>
    typeof document === "undefined" ? "system" : parseTheme(document.documentElement.dataset.theme),
  );
  return (
    <fieldset className="mt-3">
      <legend className="text-[11px] font-bold tracking-[0.14em] text-muted">THEME</legend>
      <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl bg-cream p-1">
        {THEMES.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={theme === option}
            onClick={() => {
              setTheme(option);
              void chooseTheme(option);
            }}
            className={cx(
              "h-8 rounded-lg text-xs font-bold",
              theme === option ? "bg-teal text-white" : "text-ink",
            )}
          >
            {THEME_LABEL[option]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function BottomNav({ tab }: { tab: "home" | "practice" | "progress" }) {
  const items = [
    { id: "home" as const, href: "/", label: "Home", icon: HomeIcon },
    { id: "practice" as const, href: "/practice", label: "Practice", icon: PracticeIcon },
    { id: "progress" as const, href: "/progress", label: "Progress", icon: ProgressIcon },
  ];
  return (
    <nav aria-label="Main" className="z-10 flex w-full shrink-0 border-t border-line bg-cream px-4 pt-2 pb-[max(10px,env(safe-area-inset-bottom))]">
      {items.map((item) => {
        const active = item.id === tab;
        const Icon = item.icon;
        return (
          <Link
            key={item.id}
            href={item.href}
            className={cx("flex flex-1 flex-col items-center gap-1 py-1 text-[11px] font-semibold", active ? "text-teal" : "text-muted")}
          >
            <Icon active={active} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function HomeIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z" stroke="currentColor" strokeWidth={active ? 2 : 1.6} />
    </svg>
  );
}

function PracticeIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth={active ? 2 : 1.6} />
      <path d="M7 11a5 5 0 0 0 10 0M12 16v4" stroke="currentColor" strokeWidth={active ? 2 : 1.6} strokeLinecap="round" />
    </svg>
  );
}

function ProgressIcon({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 19h16M7 16V9M12 16V5M17 16v-4" stroke="currentColor" strokeWidth={active ? 2 : 1.6} strokeLinecap="round" />
    </svg>
  );
}

export function OfflineBanner({ night = false }: { night?: boolean }) {
  const online = useOnline();
  if (online) return null;
  return (
    <p className={cx("px-5 pt-3 text-center text-sm", night ? "text-amber-200" : "text-amber")}>
      You&apos;re offline. Timing, pace, and fillers still work. The interviewer needs a connection.
    </p>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="mb-2 text-[11px] font-bold tracking-[0.14em] text-muted">{children}</p>;
}

export function PrimaryButton({
  children,
  onClick,
  type = "button",
  disabled = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className="h-14 w-full rounded-2xl bg-teal text-[17px] font-bold text-white disabled:opacity-50"
    >
      {children}
    </button>
  );
}
