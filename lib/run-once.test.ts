import { describe, expect, it } from "vitest";
import { claimOnce } from "@/lib/run-once";

describe("saving a session only once per screen", () => {
  it("lets the first tap through and stops every later one, even before the screen redraws", async () => {
    const flag = { current: false };
    let posts = 0;
    const end = async () => {
      if (!claimOnce(flag)) return;
      posts += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await Promise.all([end(), end(), end()]);
    await end();
    expect(posts).toBe(1);
  });
});
