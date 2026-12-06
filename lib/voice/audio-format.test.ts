import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeAudio, pickRecorderType, sniffAudio } from "@/lib/voice/audio-format";

const fixture = (name: string) => new Uint8Array(readFileSync(path.join(__dirname, "fixtures", name)));

describe("audio format", () => {
  it("recognises an iPhone-style AAC mp4 recording from its bytes", () => {
    expect(sniffAudio(fixture("answer-ios.m4a"))).toEqual({ mime: "audio/mp4", ext: "m4a" });
  });

  it("recognises a Chrome-style webm recording from its bytes", () => {
    expect(sniffAudio(fixture("answer-chrome.webm"))).toEqual({ mime: "audio/webm", ext: "webm" });
  });

  it("trusts the bytes over a wrong label", () => {
    expect(describeAudio(fixture("answer-ios.m4a"), "audio/webm")).toEqual({ mime: "audio/mp4", ext: "m4a" });
  });

  it("falls back to the label when the bytes aren't recognised", () => {
    const junk = new Uint8Array(32);
    expect(describeAudio(junk, "audio/mp4;codecs=mp4a.40.2")).toEqual({ mime: "audio/mp4", ext: "m4a" });
    expect(describeAudio(junk, "audio/x-m4a")).toEqual({ mime: "audio/mp4", ext: "m4a" });
    expect(describeAudio(junk, "audio/webm;codecs=opus")).toEqual({ mime: "audio/webm", ext: "webm" });
    expect(describeAudio(junk, "")).toBeNull();
  });

  it("picks mp4 on a browser that can't record webm (iPhone Safari)", () => {
    const safari = (type: string) => type.startsWith("audio/mp4");
    expect(pickRecorderType(safari)).toBe("audio/mp4;codecs=mp4a.40.2");
  });

  it("picks webm/opus on Chrome and survives a browser that throws", () => {
    expect(pickRecorderType((type) => type.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(
      pickRecorderType(() => {
        throw new Error("nope");
      }),
    ).toBe("");
  });
});
