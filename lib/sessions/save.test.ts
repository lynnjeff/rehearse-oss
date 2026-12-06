import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));

const { missingCostColumn, parseSessionPayload, parseSessionPayloadWithReason, toStored } = await import("@/lib/sessions/save");

const base = {
  mode: "live",
  attitude: "neutral",
  lengthMinutes: 20,
  targetRole: "Target role",
  practiceId: "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f",
  answers: [{ question: "Q1", transcript: "words", durationMs: 1000 }],
};

describe("parseSessionPayload and cost", () => {
  it("ignores any cost the phone sends", () => {
    const parsed = parseSessionPayload({ ...base, cost: { totalUsd: 0, voice: { usd: 0, status: "unused" } } });
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty("cost");
  });

  it("keeps the live voice timer, bounded", () => {
    expect(parseSessionPayload({ ...base, voiceMs: 600_000, voiceTextInputs: 2 })).toMatchObject({ voiceMs: 600_000, voiceTextInputs: 2 });
    expect(parseSessionPayload({ ...base, voiceMs: 1e12, voiceTextInputs: 1e6 })).toMatchObject({ voiceMs: 3 * 60 * 60_000, voiceTextInputs: 60 });
    expect(parseSessionPayload({ ...base, voiceMs: "nope", voiceTextInputs: -3 })).not.toHaveProperty("voiceMs");
  });

  it("drops the voice timer outside Live", () => {
    expect(parseSessionPayload({ ...base, mode: "drill", lengthMinutes: 10, voiceMs: 60_000 })).not.toHaveProperty("voiceMs");
  });
});

describe("a long Live interview with many small pieces", () => {
  const piece = (i: number) => ({
    question: `Question ${Math.floor(i / 3)}`,
    transcript: i % 3 === 2 ? "" : `part ${i} of the answer`,
    durationMs: i % 3 === 2 ? 300 : 4_000,
    wordCount: i % 3 === 2 ? 0 : 5,
    position: i + 1,
  });
  const live = { ...base, mode: "live", lengthMinutes: 10 };

  it("accepts 41+ answer pieces instead of turning the session down", () => {
    const parsed = parseSessionPayload({ ...live, answers: Array.from({ length: 45 }, (_, i) => piece(i)) });
    expect(parsed).not.toBeNull();
    // Empty blips dropped, pieces under the same question joined: 15 questions.
    expect(parsed!.answers).toHaveLength(15);
    expect(parsed!.answers[0]).toMatchObject({ position: 1, question: "Question 0", transcript: "part 0 of the answer part 1 of the answer", durationMs: 8_000 });
  });

  it("caps a very long session at 60 answers", () => {
    const answers = Array.from({ length: 200 }, (_, i) => ({ question: `Q${i}`, transcript: "words words", durationMs: 2_000, wordCount: 2 }));
    expect(parseSessionPayload({ ...live, answers })!.answers).toHaveLength(60);
  });

  it("skips a broken piece rather than losing the session", () => {
    const parsed = parseSessionPayload({ ...live, answers: [null, "x", { question: "", transcript: "hello there", durationMs: 2_000, wordCount: 2 }] });
    expect(parsed!.answers).toEqual([expect.objectContaining({ question: "Follow-up", transcript: "hello there", position: 1 })]);
  });

  it("still turns down a session that isn't valid, with a short reason", () => {
    expect(parseSessionPayloadWithReason(null)).toEqual({ reason: "not_object" });
    expect(parseSessionPayloadWithReason({ ...base, mode: "chat" })).toEqual({ reason: "bad_mode" });
    expect(parseSessionPayloadWithReason({ ...base, attitude: "rude" })).toEqual({ reason: "bad_attitude" });
    expect(parseSessionPayloadWithReason({ ...base, lengthMinutes: 7 })).toEqual({ reason: "bad_length" });
    expect(parseSessionPayloadWithReason({ ...base, targetRole: "" })).toEqual({ reason: "bad_role" });
    expect(parseSessionPayloadWithReason({ ...base, answers: "lots" })).toEqual({ reason: "bad_answers" });
  });
});

describe("toStored", () => {
  const row = {
    id: "s1",
    mode: "drill" as const,
    target_role: "Target role",
    length_minutes: 10,
    attitude: "neutral" as const,
    started_at: "2026-11-20T12:00:00Z",
    ended_at: null,
    overall_score: 70,
    debrief: null,
  };

  it("has no cost for old sessions", () => {
    expect(toStored(row, []).cost).toBeNull();
  });

  it("reads a stored cost", () => {
    const cost = {
      totalUsd: 0.02,
      transcription: { usd: 0.005, status: "charged" },
      coaching: { usd: 0.015, status: "charged" },
      voice: { usd: 0, status: "unused" },
      estimate: true,
      computedAt: "2026-11-20T12:00:00Z",
    };
    expect(toStored({ ...row, cost }, []).cost).toEqual(cost);
  });
});

describe("missingCostColumn", () => {
  it("spots the pre-migration error only", () => {
    expect(missingCostColumn({ code: "42703", message: "column sessions.cost does not exist" })).toBe(true);
    expect(missingCostColumn({ code: "PGRST204", message: "Could not find the 'cost' column of 'sessions'" })).toBe(true);
    expect(missingCostColumn({ code: "42501", message: "permission denied" })).toBe(false);
    expect(missingCostColumn(null)).toBe(false);
  });
});
