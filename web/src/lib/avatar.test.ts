import { describe, expect, it } from "vitest";
import { AVATAR_TONES, avatarTone, gravatarUrl, initialsOf } from "./avatar";

describe("gravatarUrl", () => {
  it("asks for twice the CSS size and a 404 when the email has no picture", () => {
    expect(gravatarUrl("abc123", 32)).toBe(
      "https://gravatar.com/avatar/abc123?s=64&d=404&r=g",
    );
  });
});

describe("initialsOf", () => {
  it("takes the first and last word of a name", () => {
    expect(initialsOf("Ada Lovelace")).toBe("AL");
    expect(initialsOf("Jean Pierre Martin")).toBe("JM");
  });

  it("takes two letters of a single word", () => {
    expect(initialsOf("ada")).toBe("AD");
  });

  it("falls back to the email, then to a question mark", () => {
    expect(initialsOf("", "john.doe@example.com")).toBe("JD");
    expect(initialsOf(null, "")).toBe("?");
  });
});

describe("avatarTone", () => {
  it("is stable for a seed and always one of the tones", () => {
    expect(avatarTone("x@y.co")).toBe(avatarTone("x@y.co"));
    expect(AVATAR_TONES).toContain(avatarTone("anything"));
    expect(AVATAR_TONES).toContain(avatarTone(""));
  });
});
