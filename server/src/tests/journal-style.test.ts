import {
  buildJournalStyle,
  bumpLength,
  defaultToneFromProfile,
} from "../services/journal-style";

describe("journal-style", () => {
  describe("buildJournalStyle", () => {
    it("falls back to safe defaults when prefs are missing", () => {
      const style = buildJournalStyle(undefined);
      expect(style.systemStyle).toContain("first person");
      expect(style.temperature).toBeCloseTo(0.85); // warm
      expect(style.maxTokens).toBe(500); // medium
      expect(style.promptStyle).toContain("150-280 words");
    });

    it("reflects POV in the voice instruction", () => {
      const first = buildJournalStyle({ pov: "first_person_companion" });
      const third = buildJournalStyle({ pov: "third_person" });
      const second = buildJournalStyle({ pov: "second_person" });
      const letter = buildJournalStyle({ pov: "letter" });
      const dialogue = buildJournalStyle({ pov: "dialogue" });
      expect(first.systemStyle.toLowerCase()).toContain("first person");
      expect(third.systemStyle.toLowerCase()).toContain("third person");
      expect(second.systemStyle.toLowerCase()).toContain("second person");
      expect(letter.systemStyle.toLowerCase()).toContain("letter");
      expect(dialogue.systemStyle.toLowerCase()).toContain("exchange");
    });

    it("maps tone to temperature", () => {
      expect(buildJournalStyle({ tone: "analytical" }).temperature).toBeCloseTo(0.7);
      expect(buildJournalStyle({ tone: "poetic" }).temperature).toBeCloseTo(0.9);
      expect(buildJournalStyle({ tone: "candid" }).temperature).toBeCloseTo(0.8);
    });

    it("maps length to maxTokens and word range", () => {
      expect(buildJournalStyle({ length: "brief" }).maxTokens).toBe(250);
      expect(buildJournalStyle({ length: "expansive" }).maxTokens).toBe(800);
      expect(buildJournalStyle({ length: "brief" }).promptStyle).toContain("80-130 words");
    });

    it("honors a length override (used by the weekly digest)", () => {
      const style = buildJournalStyle({ length: "brief" }, "expansive");
      expect(style.maxTokens).toBe(800);
    });
  });

  describe("bumpLength", () => {
    it("steps length up one notch, capping at expansive", () => {
      expect(bumpLength("brief")).toBe("medium");
      expect(bumpLength("medium")).toBe("expansive");
      expect(bumpLength("expansive")).toBe("expansive");
    });
  });

  describe("defaultToneFromProfile", () => {
    it("defaults to warm without a profile", () => {
      expect(defaultToneFromProfile(undefined)).toBe("warm");
      expect(defaultToneFromProfile(null)).toBe("warm");
    });

    it("derives a fitting tone from the communication profile", () => {
      expect(
        defaultToneFromProfile({ emotionalStyle: "analytical" } as any)
      ).toBe("analytical");
      expect(defaultToneFromProfile({ formality: "casual" } as any)).toBe(
        "playful"
      );
      expect(defaultToneFromProfile({ formality: "formal" } as any)).toBe(
        "reflective"
      );
      expect(
        defaultToneFromProfile({ emotionalStyle: "validating" } as any)
      ).toBe("warm");
    });
  });
});
