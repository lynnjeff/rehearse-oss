import type { CaptureIssue, CaptureReason } from "@/lib/voice/capture";

export const ATTITUDE_IDS = ["friendly", "neutral", "skeptical", "tough", "rushed"] as const;
export const LENGTH_OPTIONS = [10, 20, 30] as const;

export type AttitudeId = (typeof ATTITUDE_IDS)[number];
export type PracticeMode = "live" | "question";
export type SessionMode = PracticeMode | "drill";
export type LengthMinutes = (typeof LENGTH_OPTIONS)[number];
export type StarLevel = "strong" | "thin" | "missing";
export type StarBadge = "COMPLETE" | "THIN" | "SHALLOW" | "MISSING" | "STRONG";

export type Setup = {
  role: string;
  lengthMinutes: LengthMinutes;
  attitude: AttitudeId;
  mode: PracticeMode;
};

export type AnswerDraft = {
  position: number;
  question: string;
  transcript: string;
  durationMs: number;
  wordCount: number;
  wpm: number;
  fillerCount: number;
  fillerBreakdown: Record<string, number>;
  longPauses: number;
  pauseMs: number[];
  volumeSteadiness: number;
  pitchSteadiness: number;
};

export type DebriefPart = {
  name: "Situation" | "Task" | "Action" | "Result";
  note: string;
  level: StarLevel;
};

export type DebriefAnswer = {
  position: number;
  label: string;
  durationMs: number;
  verdict: "ON TIME" | "LONG";
  starSummary: string;
  starBadge: StarBadge;
  parts?: DebriefPart[];
};

/** Why the written STAR review didn't run for a session. */
export type ReviewSkippedReason =
  | "no_answer"
  | "daily_limit"
  | "session_limit"
  | "coach_failed"
  | "coach_off"
  /** The coach gate said the session ran past its length (no longer applied to reviews). */
  | "elapsed_limit"
  /** The session's length isn't one Rehearse allows. */
  | "length_limit"
  /** The coach took longer than the review's time limit. */
  | "coach_timeout";

/** One story told for more than one question, and the question numbers it answered. */
export type StoryReuse = { story: string; questions: number[] };

export type Debrief = {
  kind: "session" | "single";
  coachConnected: boolean;
  overallScore: number;
  lengthHeadline: string;
  summary: string;
  followUpHandling: string;
  paceWpm: number;
  paceNote: string;
  longPauses: number;
  pauseNote: string;
  toneLabel: string;
  toneNote: string;
  fillerTotal: number;
  fillerBreakdown: Record<string, number>;
  answers: DebriefAnswer[];
  topFixes: string[];
  /**
   * Stories he told for more than one question in a session review. Empty list: the coach checked and found none.
   * Missing: older reviews, drills, and reviews that didn't run. The screen hides it then.
   */
  storyReuse?: StoryReuse[];
  /** Plain-language note when some answers have no written words (offline, speech-to-text failed). */
  notice?: string;
  /** Short code for why words are missing (e.g. empty_recording, http_401). Never any words. */
  captureReason?: CaptureReason;
  /** Set by the server when the written review was skipped. Older debriefs don't have it. */
  reviewSkippedReason?: ReviewSkippedReason;
  /** Set while a "Get written review" request is writing this review, so two taps can't both bill. */
  reviewClaimAt?: string;
};

export type CostPartName = "transcription" | "coaching" | "voice";
/** charged: billed this session. included: covered by another part's rate. unused: not part of this mode. */
export type CostPartStatus = "charged" | "included" | "unused";
export type CostPart = { usd: number; status: CostPartStatus };

/** Estimated xAI cost for one session, worked out and saved on the server. Not an invoice. */
export type SessionCost = {
  totalUsd: number;
  transcription: CostPart;
  coaching: CostPart;
  voice: CostPart;
  estimate: true;
  computedAt: string;
};

export type StoredSession = {
  id: string;
  mode: SessionMode;
  targetRole: string;
  lengthMinutes: number;
  attitude: AttitudeId;
  startedAt: string;
  endedAt: string | null;
  overallScore: number | null;
  debrief: Debrief | null;
  answers: AnswerDraft[];
  /** Saved on this phone, waiting to reach the server. */
  pendingSync?: boolean;
  /** The server turned this save down for good; kept on the phone only. */
  syncRejected?: boolean;
  /** The HTTP status the server gave when it turned the save down (newer copies only). */
  syncRejectedStatus?: number;
  /** Set once a parked session has had its one retry after a fix (see PARKED_RETRY_VERSION). */
  parkedRetryVersion?: number;
  /** Failed save attempts so far, and when the next one may run (ms since epoch). */
  syncAttempts?: number;
  nextSyncAt?: number;
  practiceId?: string;
  /** Why words are missing, if they are. */
  captureIssue?: CaptureIssue;
  /** The exact code behind captureIssue, kept with the saved review and logged. */
  captureReason?: CaptureReason;
  /** Server-computed estimate. Missing on older sessions and on ones still waiting to sync. */
  cost?: SessionCost | null;
  /** Live only: how long the voice line was open on the phone. The server caps it. */
  voiceMs?: number;
  /** Live only: text lines sent into the voice session (cut-ins). */
  voiceTextInputs?: number;
};

export type AccountSnapshot = {
  name: string;
  initials: string;
  email: string;
  streak: number;
  bestStreak: number;
  monthSessions: number;
  monthPractice: number;
  coachConnected: boolean;
  defaultRole?: string;
  /** Estimated cost of this month's saved sessions. Null when it couldn't be read. */
  monthCostUsd?: number | null;
  /** How many of this month's sessions have a cost estimate. */
  monthCostSessions?: number;
  /** Appearance saved to the account; missing before migration 0007. */
  theme?: "system" | "light" | "dark";
};

// Generic placeholder for client bundles. The account's real default role is server-only
// (lib/interview/default-role.ts) and reaches signed-in clients as AccountSnapshot.defaultRole.
export const DEFAULT_ROLE = "Target role";
export const DEFAULT_SETUP: Setup = {
  role: DEFAULT_ROLE,
  lengthMinutes: 20,
  attitude: "neutral",
  mode: "live",
};

export const CUT_IN_LINE =
  "I'm going to stop you there — can you give me the result in two sentences?";

export const COACH_OFF_MESSAGE = "AI coach not connected yet";
