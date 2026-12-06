import { lengthVerdict } from "@/lib/metrics/length";
import { toneFromSteadiness } from "@/lib/metrics/signal";
import type { AnswerDraft, Debrief, DebriefPart, StarBadge, StarLevel, StoryReuse } from "@/lib/types";
import { measurementDebrief, NOT_SCORED_NO_WORDS } from "@/lib/debrief/local";
import type { CaptureIssue } from "@/lib/voice/capture";
import { clamp } from "@/lib/utils";

const BADGES: StarBadge[] = ["COMPLETE", "THIN", "SHALLOW", "MISSING", "STRONG"];
const LEVELS: StarLevel[] = ["strong", "thin", "missing"];

function asBadge(value: unknown): StarBadge {
  return BADGES.includes(value as StarBadge) ? (value as StarBadge) : "THIN";
}

function asLevel(value: unknown): StarLevel {
  return LEVELS.includes(value as StarLevel) ? (value as StarLevel) : "thin";
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function part(name: DebriefPart["name"], level: StarLevel): DebriefPart {
  const note =
    level === "strong" ? "This part was clear" : level === "missing" ? "This part was missing" : "This part was thin";
  return { name, note, level };
}

/** Most repeated stories kept in one review, and the longest label. */
export const STORY_REUSE_MAX = 5;
export const STORY_LABEL_CHARS = 80;

/**
 * Clean the coach's story-reuse list. Only real question numbers with words, each story on two or more
 * different questions. Returns undefined when the coach didn't send a list (older prompt or a bad reply),
 * so the screen hides the section instead of claiming there was no reuse.
 */
export function cleanStoryReuse(value: unknown, answers: Pick<AnswerDraft, "position" | "wordCount">[]): StoryReuse[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const spoken = new Set(answers.filter((answer) => answer.wordCount > 0).map((answer) => answer.position));
  const stories: StoryReuse[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { story?: unknown; questions?: unknown };
    const story = typeof row.story === "string" ? row.story.replace(/\s+/g, " ").trim().slice(0, STORY_LABEL_CHARS).trim() : "";
    if (!story || !Array.isArray(row.questions)) continue;
    const questions = [...new Set(row.questions.map(Number).filter((n) => Number.isInteger(n) && spoken.has(n)))].sort((a, b) => a - b);
    if (questions.length < 2) continue;
    stories.push({ story, questions });
    if (stories.length >= STORY_REUSE_MAX) break;
  }
  return stories;
}

/** Keep the model's words. Replace every measured number with what the phone recorded. */
export function mergeModelDebrief(
  modelText: string,
  answers: AnswerDraft[],
  kind: Debrief["kind"],
  captureIssue?: CaptureIssue,
): Debrief | null {
  const parsed = extractJson(modelText);
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  const base = measurementDebrief(answers, kind, captureIssue);
  const modelAnswers = Array.isArray(record.answers) ? record.answers : [];

  const mergedAnswers = base.answers.map((answer, index) => {
    // No words means nothing to review. Never let the model grade silence as MISSING.
    if ((answers[index]?.wordCount ?? 0) === 0) {
      return { ...answer, starSummary: NOT_SCORED_NO_WORDS, starBadge: "THIN" as StarBadge, parts: undefined };
    }
    const source = modelAnswers.find((item) => {
      if (!item || typeof item !== "object") return false;
      return Number((item as { position?: unknown }).position) === answer.position;
    }) as Record<string, unknown> | undefined;
    const fallback = (modelAnswers[index] ?? null) as Record<string, unknown> | null;
    const row = source ?? fallback ?? {};
    const situation = asLevel(row.situation);
    const task = asLevel(row.task);
    const action = asLevel(row.action);
    const result = asLevel(row.result);
    return {
      ...answer,
      starSummary: typeof row.starSummary === "string" && row.starSummary.trim() ? row.starSummary.trim() : answer.starSummary,
      starBadge: asBadge(row.starBadge),
      parts: [
        part("Situation", situation),
        part("Task", task),
        part("Action", action),
        part("Result", result),
      ],
    };
  });

  const fixes = Array.isArray(record.topFixes)
    ? record.topFixes.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 3)
    : [];

  const storyReuse = cleanStoryReuse(record.storyReuse, answers);

  const volume = answers.reduce((sum, answer) => sum + answer.volumeSteadiness, 0) / Math.max(1, answers.length);
  const pitch = answers.reduce((sum, answer) => sum + answer.pitchSteadiness, 0) / Math.max(1, answers.length);
  const tone = toneFromSteadiness(volume, pitch);
  const verdicts = answers.map((answer) => lengthVerdict(answer.durationMs).label);

  return {
    ...base,
    coachConnected: true,
    overallScore:
      typeof record.overallScore === "number" && Number.isFinite(record.overallScore)
        ? clamp(Math.round(record.overallScore), 0, 100)
        : base.overallScore,
    lengthHeadline:
      typeof record.lengthHeadline === "string" && record.lengthHeadline.trim()
        ? record.lengthHeadline.trim()
        : base.lengthHeadline,
    summary: typeof record.summary === "string" && record.summary.trim() ? record.summary.trim() : base.summary,
    followUpHandling:
      typeof record.followUpHandling === "string" && record.followUpHandling.trim()
        ? record.followUpHandling.trim()
        : base.followUpHandling,
    paceNote: typeof record.paceNote === "string" && record.paceNote.trim() ? record.paceNote.trim() : base.paceNote,
    pauseNote: typeof record.pauseNote === "string" && record.pauseNote.trim() ? record.pauseNote.trim() : base.pauseNote,
    toneLabel: typeof record.toneLabel === "string" && record.toneLabel.trim() ? record.toneLabel.trim() : tone.label,
    toneNote: typeof record.toneNote === "string" && record.toneNote.trim() ? record.toneNote.trim() : tone.note,
    answers: mergedAnswers.map((answer, index) => ({
      ...answer,
      verdict: verdicts[index] ?? answer.verdict,
    })),
    topFixes: fixes.length === 3 ? fixes : base.topFixes,
    ...(kind === "session" && storyReuse ? { storyReuse } : {}),
  };
}
