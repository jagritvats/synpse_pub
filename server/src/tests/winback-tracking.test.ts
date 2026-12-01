import { generateWinbackTrackingToken } from "../utils/winback-tracking";

describe("generateWinbackTrackingToken", () => {
  it("produces a 12-char URL-safe string", () => {
    for (let i = 0; i < 50; i++) {
      const token = generateWinbackTrackingToken();
      expect(token.length).toBe(12);
      expect(token).toMatch(/^[A-Za-z0-9_-]{12}$/);
    }
  });

  it("produces high-entropy unique tokens", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      seen.add(generateWinbackTrackingToken());
    }
    // Collisions in 1000 draws of 72-bit space should be effectively zero.
    expect(seen.size).toBe(1000);
  });
});
