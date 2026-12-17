import { formatRelativeTime } from "~/lib/utils";

export type NoteStatus = { tone: "muted" | "error"; text: string };

/**
 * The one line of status shown beside a Student's lesson note: what is
 * happening to it right now, or when it was last saved.
 */
export function describeNoteStatus({
  isSaving,
  error,
  updatedAt,
  now,
}: {
  isSaving: boolean;
  error?: string;
  updatedAt?: string;
  /** Defaults to the current time; tests pin it. */
  now?: number;
}): NoteStatus {
  if (isSaving) return { tone: "muted", text: "Saving..." };
  if (error) return { tone: "error", text: error };
  if (updatedAt) {
    return {
      tone: "muted",
      text: `Last edited ${formatRelativeTime(updatedAt, now)}`,
    };
  }
  return { tone: "muted", text: "Only you can read this." };
}
