const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPracticeId(value: string): boolean {
  return UUID_RE.test(value);
}

const PRACTICE_KEY = "rehearse-practice-id";

export function startPracticeId(): string {
  const id = crypto.randomUUID();
  sessionStorage.setItem(PRACTICE_KEY, id);
  return id;
}

export function currentPracticeId(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  const value = sessionStorage.getItem(PRACTICE_KEY);
  return value && isPracticeId(value) ? value : null;
}
