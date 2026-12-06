"use client";

import { useEffect } from "react";
import { flushQueue } from "@/lib/offline/sync-runner";

const CHECK_EVERY_MS = 30_000;

/** Sends sessions saved on this phone to the server in the background. Open debriefs swap in place. */
export function SyncQueue() {
  useEffect(() => {
    const flush = () => void flushQueue().catch(() => undefined);
    flush();
    const timer = window.setInterval(flush, CHECK_EVERY_MS);
    window.addEventListener("online", flush);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", flush);
    };
  }, []);
  return null;
}
