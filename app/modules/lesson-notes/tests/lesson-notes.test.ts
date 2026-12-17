import { describe, it, expect } from "vitest";
import { describeNoteStatus } from "../index";

const now = Date.parse("2027-02-18T12:00:00Z");

describe("describeNoteStatus", () => {
  it("says the note is private when nothing has been saved", () => {
    expect(describeNoteStatus({ isSaving: false, now })).toEqual({
      tone: "muted",
      text: "Only you can read this.",
    });
  });

  it("says when a saved note was last edited", () => {
    expect(
      describeNoteStatus({
        isSaving: false,
        updatedAt: "2027-02-18T11:55:00Z",
        now,
      })
    ).toEqual({ tone: "muted", text: "Last edited 5m ago" });
  });

  it("shows a save error in place of the last edit", () => {
    expect(
      describeNoteStatus({
        isSaving: false,
        error: "Write something before saving your note.",
        updatedAt: "2027-02-18T11:55:00Z",
        now,
      })
    ).toEqual({
      tone: "error",
      text: "Write something before saving your note.",
    });
  });

  it("says it is saving while a save is in flight, even after an error", () => {
    expect(
      describeNoteStatus({
        isSaving: true,
        error: "Write something before saving your note.",
        updatedAt: "2027-02-18T11:55:00Z",
        now,
      })
    ).toEqual({ tone: "muted", text: "Saving..." });
  });
});
