import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/shell", () => ({
  Shell: ({ children }: { children: ReactNode }) => children,
  SectionLabel: ({ children }: { children: ReactNode }) => createElement("p", null, children),
  PrimaryButton: ({ children }: { children: ReactNode }) => createElement("button", null, children),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/components/use-online", () => ({ useOnline: () => true }));
vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn(async () => ({ user: { id: "u1" }, supabase: {} })) }));
vi.mock("@/lib/usage/enforce", () => ({
  consumeCoachUse: vi.fn(async () => ({ ok: true, usageId: 7 })),
  releaseCoachUse: vi.fn(async () => undefined),
}));
vi.mock("@/lib/xai/server", () => ({
  xaiConfigured: () => true,
  mintRealtimeSecret: vi.fn(async () => ({ token: "ephemeral", expiresAt: 1 })),
}));

const { DEFAULT_LIVE_VOICE, LIVE_VOICE_IDS, LIVE_VOICES, parseLiveVoice } = await import("@/lib/voice/voices");
const { LIVE_VOICE_KEY, readLiveVoice, saveLiveVoice } = await import("@/lib/voice/voice-pref");
const { POST: voiceSession } = await import("@/app/api/voice/session/route");
const { PillGroup } = await import("@/components/pill-group");
const { SetupScreen } = await import("@/components/setup-screen");
const { STORY_REUSE_LIVE_LINES } = await import("@/lib/interview/prompts");

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

function sessionRequest(extra: Record<string, unknown>) {
  return new Request("http://localhost/api/voice/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "Production Manager", attitude: "neutral", lengthMinutes: 20, practiceId: "p1", ...extra }),
  });
}

describe("voice allowlist", () => {
  it("offers exactly Eve, Rex, Sal and Ara, Eve first and default", () => {
    expect(LIVE_VOICE_IDS).toEqual(["eve", "rex", "sal", "ara"]);
    expect(DEFAULT_LIVE_VOICE).toBe("eve");
    expect(LIVE_VOICES.map((voice) => `${voice.name} ${voice.accent}`)).toEqual(["Eve British", "Rex American", "Sal American", "Ara American"]);
  });

  it("falls back to eve for anything else", () => {
    for (const id of LIVE_VOICE_IDS) expect(parseLiveVoice(id)).toBe(id);
    for (const bad of [undefined, null, "", "EVE", " rex", "leo", "una", "eve\n", 3, {}, ["rex"]]) expect(parseLiveVoice(bad)).toBe("eve");
  });
});

describe("saved voice on the phone", () => {
  it("defaults to eve with nothing saved or no storage", () => {
    expect(readLiveVoice(memoryStore())).toBe("eve");
    expect(readLiveVoice(null)).toBe("eve");
  });

  it("reads a saved voice and rejects anything not on the list", () => {
    expect(readLiveVoice(memoryStore({ [LIVE_VOICE_KEY]: "sal" }))).toBe("sal");
    expect(readLiveVoice(memoryStore({ [LIVE_VOICE_KEY]: "<script>" }))).toBe("eve");
    expect(readLiveVoice(memoryStore({ [LIVE_VOICE_KEY]: '"rex"' }))).toBe("eve");
    const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => undefined };
    expect(readLiveVoice(throwing)).toBe("eve");
  });

  it("saves only allowed ids and survives blocked storage", () => {
    const store = memoryStore();
    saveLiveVoice("ara", store);
    expect(store.data.get(LIVE_VOICE_KEY)).toBe("ara");
    expect(readLiveVoice(store)).toBe("ara");
    saveLiveVoice("nope" as never, store);
    expect(store.data.get(LIVE_VOICE_KEY)).toBe("eve");
    expect(() => saveLiveVoice("rex", { getItem: () => null, setItem: () => { throw new Error("full"); } })).not.toThrow();
  });
});

describe("voice session route", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes an allowed voice through", async () => {
    for (const voice of LIVE_VOICE_IDS) {
      const body = await (await voiceSession(sessionRequest({ voice }))).json();
      expect(body.voice).toBe(voice);
    }
  });

  it("uses eve when the voice is missing or not allowed", async () => {
    for (const voice of [undefined, "leo", "EVE", 7, "rex; drop"]) {
      const body = await (await voiceSession(sessionRequest(voice === undefined ? {} : { voice }))).json();
      expect(body.connected).toBe(true);
      expect(body.voice).toBe("eve");
    }
  });

  it("keeps the model, story-reuse instructions and gate the same", async () => {
    const body = await (await voiceSession(sessionRequest({ voice: "rex" }))).json();
    expect(body.model).toBe("grok-voice-latest");
    expect(body.wsUrl).toBe("wss://api.x.ai/v1/realtime?model=grok-voice-latest");
    expect(body.instructions).toContain(STORY_REUSE_LIVE_LINES[0]);
    const enforce = await import("@/lib/usage/enforce");
    expect(vi.mocked(enforce.consumeCoachUse)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enforce.consumeCoachUse).mock.calls[0]![1]).toMatchObject({ kind: "voice_token", lengthMinutes: 20 });
  });
});

describe("pills", () => {
  it("are a radio group with one tab stop on the chosen pill", () => {
    const html = renderToStaticMarkup(
      createElement(PillGroup<"eve" | "rex">, {
        label: "Interviewer voice",
        options: [
          { value: "eve", label: "Eve", hint: "British" },
          { value: "rex", label: "Rex", hint: "American" },
        ],
        value: "rex",
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('role="radiogroup" aria-label="Interviewer voice"');
    expect(html).toMatch(/role="radio" aria-checked="false" tabindex="-1"[^>]*class="h-12 rounded-2xl px-2 text-sm font-bold border border-line bg-card">Eve/);
    expect(html).toMatch(/role="radio" aria-checked="true" tabindex="0"[^>]*class="h-12 rounded-2xl px-2 text-sm font-bold bg-teal text-white">Rex/);
    expect(html).toContain("American");
  });

  it("show the voices only when Live is picked, styled like the mode pills", () => {
    const live = renderToStaticMarkup(createElement(SetupScreen, { account: null, example: true }));
    expect(live).toContain('aria-label="How you practice"');
    expect(live).toContain("INTERVIEWER VOICE");
    for (const name of ["Eve", "Rex", "Sal", "Ara", "British", "American"]) expect(live).toContain(name);
    const modeClass = live.match(/role="radio" aria-checked="true" tabindex="0"[^>]*class="([^"]+)">Live/)?.[1];
    const voiceClass = live.match(/role="radio" aria-checked="true" tabindex="0"[^>]*class="([^"]+)">Eve/)?.[1];
    expect(modeClass).toBeTruthy();
    expect(voiceClass).toBe(modeClass);
  });
});
