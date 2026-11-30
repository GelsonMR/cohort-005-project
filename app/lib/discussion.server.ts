import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { comments, lessons } from "~/db/schema";
import { eq } from "drizzle-orm";
import { MAX_COMMENT_LENGTH, MIN_COMMENT_LENGTH } from "~/lib/comments";

type Db = BetterSQLite3Database<typeof schema>;

/**
 * What the Discussion rules depend on. Passed in so tests can use the
 * in-memory database; later tickets add a Notifier here.
 */
export type DiscussionDeps = { db: Db };

function getComment(db: Db, commentId: number) {
  return db.select().from(comments).where(eq(comments.id, commentId)).get();
}

function assertValidBody(body: string) {
  const trimmed = body.trim();
  if (trimmed.length < MIN_COMMENT_LENGTH) {
    throw new Error("Comment cannot be empty");
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new Error(
      `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`
    );
  }
  return trimmed;
}

/** Posts a Discussion Question (no parent) or a Discussion Reply. */
export function postComment(
  { db }: DiscussionDeps,
  input: {
    userId: number;
    lessonId: number;
    parentId: number | null;
    body: string;
  }
) {
  const trimmed = assertValidBody(input.body);

  const lesson = db
    .select({ id: lessons.id })
    .from(lessons)
    .where(eq(lessons.id, input.lessonId))
    .get();
  if (!lesson) {
    throw new Error("Lesson not found");
  }

  if (input.parentId !== null) {
    const parent = getComment(db, input.parentId);
    if (!parent) {
      throw new Error("Parent comment not found");
    }
    if (parent.lessonId !== input.lessonId) {
      throw new Error("Parent comment belongs to a different lesson");
    }
    if (parent.parentId !== null) {
      throw new Error("Replies can only be one level deep");
    }
  }

  return db
    .insert(comments)
    .values({
      userId: input.userId,
      lessonId: input.lessonId,
      parentId: input.parentId,
      body: trimmed,
    })
    .returning()
    .get();
}

/**
 * The comment is missing or belongs to another lesson. Scoping to the lesson
 * stops a comment elsewhere being reached by posting its id to this lesson.
 */
export class CommentNotFoundError extends Error {
  constructor() {
    super("Comment not found");
    this.name = "CommentNotFoundError";
  }
}

function getCommentOnLesson(db: Db, commentId: number, lessonId: number) {
  const comment = getComment(db, commentId);
  if (!comment || comment.lessonId !== lessonId) {
    throw new CommentNotFoundError();
  }
  return comment;
}

/** Only the author may edit, and only while the comment is not deleted. */
export function editComment(
  { db }: DiscussionDeps,
  input: { commentId: number; lessonId: number; userId: number; body: string }
) {
  const trimmed = assertValidBody(input.body);

  const existing = getCommentOnLesson(db, input.commentId, input.lessonId);
  if (existing.deletedAt !== null) {
    throw new Error("Comment has been deleted");
  }
  if (existing.userId !== input.userId) {
    throw new Error("You can only edit your own comments");
  }

  return db
    .update(comments)
    .set({ body: trimmed, editedAt: new Date().toISOString() })
    .where(eq(comments.id, input.commentId))
    .returning()
    .get();
}

/** The author or staff may delete. Deleting twice changes nothing. */
export function deleteComment(
  { db }: DiscussionDeps,
  input: {
    commentId: number;
    lessonId: number;
    userId: number;
    isStaff: boolean;
  }
) {
  const existing = getCommentOnLesson(db, input.commentId, input.lessonId);
  if (existing.userId !== input.userId && !input.isStaff) {
    throw new Error("You can only delete your own comments");
  }
  if (existing.deletedAt !== null) {
    return existing;
  }

  return db
    .update(comments)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(comments.id, input.commentId))
    .returning()
    .get();
}
