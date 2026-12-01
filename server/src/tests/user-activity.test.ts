import { userActivityService } from "../services/user-activity.service";

describe("userActivityService.daysSinceLast", () => {
  it("returns Infinity for null", () => {
    expect(userActivityService.daysSinceLast(null)).toBe(Number.POSITIVE_INFINITY);
  });

  it("returns Infinity for undefined", () => {
    expect(userActivityService.daysSinceLast(undefined)).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it("returns 0 for now", () => {
    expect(userActivityService.daysSinceLast(new Date())).toBe(0);
  });

  it("returns 7 for exactly 7 days ago", () => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    expect(userActivityService.daysSinceLast(sevenDaysAgo)).toBe(7);
  });

  it("floors fractional days", () => {
    const oneAndAHalfDays = new Date(
      Date.now() - 1.5 * 24 * 60 * 60 * 1000
    );
    expect(userActivityService.daysSinceLast(oneAndAHalfDays)).toBe(1);
  });
});

describe("userActivityService.isInactiveBeyond", () => {
  const userId = "user-test";

  it("treats unknown users (no map entry) as inactive", async () => {
    const result = await userActivityService.isInactiveBeyond(
      userId,
      7,
      new Map()
    );
    expect(result).toBe(true);
  });

  it("returns false for users active within the threshold", async () => {
    const map = new Map([[userId, new Date()]]);
    const result = await userActivityService.isInactiveBeyond(userId, 7, map);
    expect(result).toBe(false);
  });

  it("returns true for users inactive beyond the threshold", async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const map = new Map([[userId, tenDaysAgo]]);
    const result = await userActivityService.isInactiveBeyond(userId, 7, map);
    expect(result).toBe(true);
  });

  it("is exclusive at the exact threshold (still active)", async () => {
    const exactlySevenDaysAgo = new Date(
      Date.now() - 7 * 24 * 60 * 60 * 1000
    );
    const map = new Map([[userId, exactlySevenDaysAgo]]);
    const result = await userActivityService.isInactiveBeyond(userId, 7, map);
    // 7 days ago is not > 7 days, so still considered active
    expect(result).toBe(false);
  });
});
