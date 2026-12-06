"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LogoMark } from "@/components/logo-mark";

/** Loaded only on submit: the sign-in page itself doesn't download the Supabase library. */
async function loadSupabase() {
  const { createBrowserSupabase } = await import("@/lib/supabase/browser");
  return createBrowserSupabase();
}

export function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/auth/request-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const body = (await response.json()) as { message?: string };
      setMessage(body.message || "If this email can sign in, a code is on its way.");
      if (response.ok) {
        setStep("code");
        // Fetch the sign-in library while he reads the email, so checking the code isn't slower.
        void import("@/lib/supabase/browser").catch(() => undefined);
      }
    } catch {
      setMessage("We couldn't send a code just now. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    let supabase: Awaited<ReturnType<typeof loadSupabase>>;
    try {
      supabase = await loadSupabase();
    } catch {
      setMessage("Couldn't reach Rehearse. Check your connection and try again.");
      setBusy(false);
      return;
    }
    if (!supabase) {
      setMessage("Sign-in isn't ready on this server yet.");
      setBusy(false);
      return;
    }
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.trim(),
      type: "magiclink",
    });
    setBusy(false);
    if (error) {
      setMessage("That code didn't work. Request a new one and try again.");
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <div className="min-h-dvh bg-sand">
      <main className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-cream px-6 py-10">
        <div className="flex items-center gap-2">
          <LogoMark />
          <span className="font-serif text-3xl">Rehearse</span>
        </div>
        <h1 className="mt-10 text-2xl font-semibold">Sign in</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          This is a private practice app. Enter the email on the account and we&apos;ll send a 6-digit code.
        </p>
        {step === "email" ? (
          <form onSubmit={requestCode} className="mt-6 space-y-3">
            <label className="block text-sm font-bold" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="h-12 w-full rounded-2xl border border-line bg-card px-4"
            />
            <button type="submit" disabled={busy} className="h-12 w-full rounded-2xl bg-teal font-bold text-white disabled:opacity-50">
              {busy ? "Sending…" : "Email me a code"}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} className="mt-6 space-y-3">
            <label className="block text-sm font-bold" htmlFor="code">
              6-digit code
            </label>
            <input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              className="h-14 w-full rounded-2xl border border-line bg-card px-4 text-center font-serif text-3xl tracking-[0.3em]"
            />
            <button type="submit" disabled={busy} className="h-12 w-full rounded-2xl bg-teal font-bold text-white disabled:opacity-50">
              {busy ? "Checking…" : "Sign in"}
            </button>
            <button type="button" className="w-full text-sm font-bold text-teal" onClick={() => setStep("email")}>
              Use a different email
            </button>
          </form>
        )}
        {message ? <p className="mt-4 text-sm leading-relaxed">{message}</p> : null}
      </main>
    </div>
  );
}
