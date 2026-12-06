"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { cacheAccount, parseCachedAccount, readCachedAccountRaw } from "@/lib/offline/store";
import type { AccountSnapshot } from "@/lib/types";
import { syncThemeFromAccount } from "@/lib/theme-client";

function subscribeToStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

const noCacheOnServer = () => null;

/**
 * The signed-in account. The copy saved on this phone shows right away (as the page hydrates),
 * then /api/me replaces it. A 401 still goes to sign in.
 */
export function useAccount() {
  const router = useRouter();
  const cachedRaw = useSyncExternalStore(subscribeToStorage, readCachedAccountRaw, noCacheOnServer);
  const cached = useMemo(() => parseCachedAccount(cachedRaw), [cachedRaw]);
  const [fresh, setFresh] = useState<AccountSnapshot | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const response = await fetch("/api/me", { cache: "no-store" });
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        if (!response.ok) return;
        const body = (await response.json()) as AccountSnapshot;
        if (cancel) return;
        setFresh(body);
        cacheAccount(body);
        void syncThemeFromAccount(body.theme);
      } catch {
        // Offline: the cached account, if any, is enough to paint the shell.
      } finally {
        if (!cancel) setReady(true);
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [router]);

  return { account: fresh ?? cached, ready };
}
