import "server-only";

import { attitudeTitle } from "@/lib/interview/content";
import type { AttitudeId, AnswerDraft, Setup } from "@/lib/types";
import { CUT_IN_LINE } from "@/lib/types";

const ATTITUDE_DIRECTION: Record<AttitudeId, string> = {
  friendly:
    "Be warm and encouraging, and still ask a real follow-up. Do not let them off without a result.",
  neutral: "Stay even and formal, like a standard panel. No small talk.",
  skeptical:
    "Doubt the tidy version. Ask what went wrong, who disagreed, and how they know it worked.",
  tough:
    "Interrupt fluff. Push back. If the result sounds like the team's, ask what they themselves did. Keep the heat on without insulting them.",
  rushed:
    "You are short on time. Ask for the answer in a few sentences. If they start a long setup, ask them to jump to what they did.",
};

/** How the live interviewer handles a story already told this session. Prompt only: no extra calls. */
export const STORY_REUSE_LIVE_LINES = [
  "Keep a private running list of the stories and examples they have told this session, with a short label for each, like \"the line 3 shutdown\" or \"the new tech who skipped steps\". Never read the list out.",
  "When a new answer to a new question clearly retells a story already on that list (the same event, people, and problem), push back once, the way a real interviewer would: \"You mentioned the [short label] situation already. Can you give me a different example?\"",
  "Only push back when the reuse is clear. Answering your own follow-up about the story they are telling is not a repeat, and a quick mention of an earlier story inside a new one is fine.",
  "Ask for a different example only once per repeat. If they say they don't have another one, or keep going with the same story, accept it, let them finish, and move on to the next question. Don't bring it up again and don't lecture them about it.",
];

export function interviewerInstructions(setup: Pick<Setup, "role" | "lengthMinutes" | "attitude">): string {
  return [
    "You are Alex, interviewing the candidate.",
    `The role they are practicing for: ${setup.role}.`,
    "Stay on topics that fit that role. Ask behavioral questions about their real work. Do not assume a background they did not give you, and do not ask questions that clearly do not fit the role.",
    `This conversation should fit in about ${setup.lengthMinutes} minutes.`,
    `Your manner: ${attitudeTitle(setup.attitude)}. ${ATTITUDE_DIRECTION[setup.attitude]}`,
    "Ask one behavioral question at a time, in spoken language. Keep your own turns short.",
    "Follow up on what they actually just said. Ask for the missing piece of the story: the situation, what was their job in it, what they did, and what changed afterward.",
    "Do not coach them during the interview. Do not score them out loud. You are the interviewer.",
    ...STORY_REUSE_LIVE_LINES,
    `If you are told an answer has run past two minutes, the app will speak this line for you: "${CUT_IN_LINE}" After they answer that, ask a new question.`,
    "Start now with the first question. No long greeting.",
  ].join("\n");
}

export function followUpInstructions(setup: Pick<Setup, "role" | "attitude">, ranLong: boolean): string {
  return [
    interviewerInstructions({ ...setup, lengthMinutes: 20 }),
    "Write only the next thing Alex says. One or two short sentences. A follow-up if the last answer was thin, otherwise a new behavioral question.",
    ranLong
      ? "They ran past two minutes. The cut-in already happened. Do not repeat it. Ask for the result only if they still haven't given one, otherwise move to a new question."
      : "They finished inside the two-minute target.",
    "Do not add labels, quotes, or coaching.",
  ].join("\n");
}

export function debriefInstructions(): string {
  return [
    "You are the coach after a practice interview.",
    "Use plain language. No HR jargon.",
    "Use the measurements in the user message for times, words per minute, pauses, and filler counts. Do not invent different numbers.",
    "Judge each answer with STAR: situation, task (their job in it), action (what they did), result (what changed). Mark each part strong, thin, or missing.",
    "A useful answer is specific, under two minutes, and ends with a result. Follow-ups should add new detail, not retell the same story.",
    "Give an overall score from 0 to 100. 70 is a solid practice. Long answers and missing results pull it down. Specific actions and a calm pace pull it up.",
    "topFixes must be exactly 3 concrete things they can do next time, each one sentence.",
    "storyReuse: notice which story or example each answer used. Give each different story a short plain label of a few words, like \"Line 3 shutdown\". List only stories they used to answer more than one different question, with the Q numbers they answered. An answer to a follow-up that keeps telling the same story is not reuse. If no story was reused, return an empty list. Labels only, no advice; the app adds the tip.",
    "Return JSON only, with this shape:",
    JSON.stringify({
      overallScore: 74,
      lengthHeadline: "Two answers ran long — Q2 and Q4",
      summary: "One or two sentences on the whole session.",
      followUpHandling: "How they handled follow-ups.",
      toneLabel: "Steady and calm",
      toneNote: "Short note consistent with the steadiness numbers.",
      paceNote: "Short note about the pace.",
      pauseNote: "Short note about the long pauses.",
      answers: [
        {
          position: 1,
          starSummary: "Clear action · result was thin",
          starBadge: "THIN",
          situation: "strong",
          task: "thin",
          action: "strong",
          result: "missing",
        },
      ],
      topFixes: ["First fix.", "Second fix.", "Third fix."],
      storyReuse: [{ story: "Line 3 shutdown", questions: [2, 5] }],
    }),
    "starBadge is one of COMPLETE, THIN, SHALLOW, MISSING, STRONG.",
    "situation, task, action, and result are each strong, thin, or missing.",
  ].join("\n");
}

/** Most transcript text one review sends to the coach, across all answers (about 40 minutes of speech). */
export const REVIEW_TRANSCRIPT_CHARS = 24_000;
/** Most transcript text from any one answer (about 6 minutes of speech). */
export const REVIEW_ANSWER_CHARS = 6_000;

/** Keep the start and the end of a long answer (the situation and the result), cut the middle. */
function trimMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max < 40) return text.slice(0, max);
  const marker = " … ";
  const head = Math.ceil((max - marker.length) * 0.6);
  const tail = max - marker.length - head;
  return `${text.slice(0, head).trimEnd()}${marker}${text.slice(text.length - tail).trimStart()}`;
}

/**
 * Fit the transcripts into the review's budget. Each answer gets at most REVIEW_ANSWER_CHARS.
 * If the total is still over REVIEW_TRANSCRIPT_CHARS, the budget is shared fairly: short answers
 * keep all their words, and the long ones split what's left evenly. Trimmed answers keep their
 * start and end. A normal 10-minute Live (roughly 8,000-12,000 characters) is sent in full.
 */
export function capTranscripts(transcripts: string[], total = REVIEW_TRANSCRIPT_CHARS, perAnswer = REVIEW_ANSWER_CHARS): string[] {
  const texts = transcripts.map((text) => text.trim());
  const limits = texts.map((text) => Math.min(text.length, perAnswer));
  let remaining = total;
  let open = limits.map((_, index) => index).sort((a, b) => limits[a]! - limits[b]!);
  const budget = new Array<number>(texts.length).fill(0);
  while (open.length > 0) {
    const share = Math.floor(remaining / open.length);
    const index = open[0]!;
    if (limits[index]! <= share) {
      budget[index] = limits[index]!;
      remaining -= limits[index]!;
      open = open.slice(1);
    } else {
      for (const rest of open) budget[rest] = share;
      break;
    }
  }
  return texts.map((text, index) => trimMiddle(text, budget[index]!));
}

export function debriefUserMessage(input: {
  role: string;
  attitude: AttitudeId;
  mode: string;
  answers: AnswerDraft[];
}): string {
  const transcripts = capTranscripts(input.answers.map((answer) => answer.transcript ?? ""));
  const lines = input.answers.map((answer, index) => {
    const fillers = Object.entries(answer.fillerBreakdown)
      .filter(([, count]) => count > 0)
      .map(([word, count]) => `${word} ${count}`)
      .join(", ");
    return [
      `Q${answer.position}: ${answer.question}`,
      `Duration ms: ${answer.durationMs}`,
      `Words: ${answer.wordCount}. WPM: ${answer.wpm}`,
      `Fillers: ${answer.fillerCount}${fillers ? ` (${fillers})` : ""}`,
      `Long pauses over 2s: ${answer.longPauses}`,
      `Volume steadiness 0-1: ${answer.volumeSteadiness.toFixed(2)}. Pitch steadiness 0-1: ${answer.pitchSteadiness.toFixed(2)}`,
      `Transcript: ${transcripts[index] || "(no words captured)"}`,
    ].join("\n");
  });

  return [
    `Role: ${input.role}`,
    `Attitude: ${attitudeTitle(input.attitude)}`,
    `Mode: ${input.mode}`,
    "Measurements and transcripts:",
    lines.join("\n\n"),
  ].join("\n");
}
