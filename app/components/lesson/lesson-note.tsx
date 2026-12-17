import type { Route } from "../../routes/+types/courses.$slug.lessons.$lessonId";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { NotebookPen } from "lucide-react";
import { describeNoteStatus, type NoteStatus } from "~/modules/lesson-notes";

const HEADING_ID = "lesson-note-heading";

/** The Student's private note, laid along the bottom of the video player. */
export function LessonNote({
  note,
}: {
  note: Route.ComponentProps["loaderData"]["note"];
}) {
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const isSaving = fetcher.state !== "idle";
  const status = describeNoteStatus({
    isSaving,
    error: fetcher.data?.error,
    updatedAt: note?.updatedAt,
  });

  return (
    <section aria-labelledby={HEADING_ID} className="mt-4 border-t pt-4">
      <fetcher.Form method="post" className="space-y-2">
        <input type="hidden" name="intent" value="save-note" />
        <div className="flex items-center justify-between gap-3">
          <h2
            id={HEADING_ID}
            className="flex items-center gap-2 text-sm font-medium"
          >
            <NotebookPen className="size-4 text-muted-foreground" />
            Your notes
          </h2>
          <NoteStatusLine status={status} />
        </div>
        <Textarea
          name="body"
          rows={3}
          defaultValue={note?.body ?? ""}
          aria-labelledby={HEADING_ID}
          placeholder="Jot down what you want to remember."
          className="resize-y"
        />
        <div className="flex justify-end">
          <Button type="submit" size="sm" variant="outline" disabled={isSaving}>
            Save note
          </Button>
        </div>
      </fetcher.Form>
    </section>
  );
}

function NoteStatusLine({ status }: { status: NoteStatus }) {
  const isError = status.tone === "error";
  return (
    <span
      suppressHydrationWarning
      role={isError ? "alert" : undefined}
      className={
        isError ? "text-xs text-red-600" : "text-xs text-muted-foreground"
      }
    >
      {status.text}
    </span>
  );
}
