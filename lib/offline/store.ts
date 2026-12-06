import type { AnsweredQuestion } from "@/lib/practice/rotation";
import { PARKED_RETRY_VERSION, shouldRetryParked } from "@/lib/offline/sync-policy";
import type { AccountSnapshot, StoredSession } from "@/lib/types";

const DB_NAME = "rehearse";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("sessions")) db.createObjectStore("sessions", { keyPath: "id" });
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveLocalSession(session: StoredSession): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("sessions", "readwrite");
  tx.objectStore("sessions").put(session);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function readLocalSession(id: string): Promise<StoredSession | null> {
  const db = await openDb();
  const tx = db.transaction("sessions", "readonly");
  const row = await requestToPromise(tx.objectStore("sessions").get(id));
  db.close();
  return (row as StoredSession | undefined) ?? null;
}

export async function listLocalSessions(): Promise<StoredSession[]> {
  const db = await openDb();
  const tx = db.transaction("sessions", "readonly");
  const rows = await requestToPromise(tx.objectStore("sessions").getAll());
  db.close();
  return (rows as StoredSession[]) ?? [];
}

export async function queueSession(session: StoredSession): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(["sessions", "queue"], "readwrite");
  tx.objectStore("sessions").put({ ...session, pendingSync: true });
  tx.objectStore("queue").put(session);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function readQueue(): Promise<StoredSession[]> {
  const db = await openDb();
  const rows = await requestToPromise(db.transaction("queue", "readonly").objectStore("queue").getAll());
  db.close();
  return (rows as StoredSession[]) ?? [];
}

export async function dropQueued(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("queue", "readwrite");
  tx.objectStore("queue").delete(id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function write(stores: string[], work: (tx: IDBTransaction) => void): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(stores, "readwrite");
  work(tx);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

/** A save attempt failed for a temporary reason: remember the count and when to try again. */
export async function rescheduleQueued(session: StoredSession, attempts: number, nextSyncAt: number): Promise<void> {
  const next = { ...session, syncAttempts: attempts, nextSyncAt };
  await write(["sessions", "queue"], (tx) => {
    tx.objectStore("queue").put(next);
    tx.objectStore("sessions").put({ ...next, pendingSync: true });
  });
}

/** The parked copy to keep: marked, with why, and counted as already retried for this release. */
export function parkedCopy(session: StoredSession, status?: number): StoredSession {
  return {
    ...session,
    pendingSync: false,
    syncRejected: true,
    nextSyncAt: undefined,
    ...(typeof status === "number" ? { syncRejectedStatus: status } : {}),
    parkedRetryVersion: PARKED_RETRY_VERSION,
  };
}

/** The server turned this save down for good: stop retrying and keep a phone-only copy, marked. */
export async function parkRejected(session: StoredSession, status?: number): Promise<void> {
  await write(["sessions", "queue"], (tx) => {
    tx.objectStore("queue").delete(session.id);
    tx.objectStore("sessions").put(parkedCopy(session, status));
  });
}

/** A parked session getting its one retry: back in the queue, marked so it's never retried again. */
export function requeuedCopy(session: StoredSession): StoredSession {
  return {
    ...session,
    pendingSync: true,
    syncRejected: false,
    syncAttempts: 0,
    nextSyncAt: undefined,
    parkedRetryVersion: PARKED_RETRY_VERSION,
  };
}

/** Put "Couldn't sync" sessions parked before this release back in the queue, once. */
export async function retryParkedOnce(): Promise<number> {
  const parked = (await listLocalSessions()).filter((session) => shouldRetryParked(session));
  if (parked.length === 0) return 0;
  await write(["sessions", "queue"], (tx) => {
    for (const session of parked) {
      const next = requeuedCopy(session);
      tx.objectStore("queue").put(next);
      tx.objectStore("sessions").put(next);
    }
  });
  return parked.length;
}

/** Saved on the server: swap the phone's temporary copy for the server's. */
export async function completeQueued(localId: string, saved: StoredSession): Promise<void> {
  await write(["sessions", "queue"], (tx) => {
    tx.objectStore("queue").delete(localId);
    if (localId !== saved.id) tx.objectStore("sessions").delete(localId);
    tx.objectStore("sessions").put(saved);
  });
}

const ACCOUNT_KEY = "rehearse-account";
const SETUP_KEY = "rehearse-setup";
const SESSIONS_KEY = "rehearse-sessions";
const ANSWERED_KEY = "rehearse-practice-answered";

export function cacheAccount(account: AccountSnapshot) {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
}

export function readCachedAccount(): AccountSnapshot | null {
  return parseCachedAccount(readCachedAccountRaw());
}

/** The saved account as stored text (a stable value for useSyncExternalStore). Null without storage. */
export function readCachedAccountRaw(): string | null {
  try {
    return localStorage.getItem(ACCOUNT_KEY);
  } catch {
    return null;
  }
}

export function parseCachedAccount(raw: string | null): AccountSnapshot | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" ? (value as AccountSnapshot) : null;
  } catch {
    return null;
  }
}

export function cacheSetup<T>(setup: T) {
  localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
}

export function readCachedSetup<T>(): T | null {
  const raw = localStorage.getItem(SETUP_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function cacheSessions(sessions: StoredSession[]) {
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
}

/** The server's list of answered practice questions, kept for offline use. */
export function cacheAnsweredQuestions(answered: AnsweredQuestion[]) {
  localStorage.setItem(ANSWERED_KEY, JSON.stringify(answered));
}

export function readCachedAnsweredQuestions(): AnsweredQuestion[] {
  const raw = localStorage.getItem(ANSWERED_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AnsweredQuestion =>
        typeof item === "object" && item !== null && typeof item.questionId === "string" && typeof item.at === "string",
    );
  } catch {
    return [];
  }
}

export async function clearLocalPracticeData(): Promise<void> {
  localStorage.removeItem(ACCOUNT_KEY);
  localStorage.removeItem(ANSWERED_KEY);
  localStorage.removeItem(SETUP_KEY);
  localStorage.removeItem(SESSIONS_KEY);
  sessionStorage.removeItem("rehearse-active-setup");
  sessionStorage.removeItem("rehearse-practice-id");
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

export function readCachedSessions(): StoredSession[] {
  const raw = localStorage.getItem(SESSIONS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as StoredSession[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
