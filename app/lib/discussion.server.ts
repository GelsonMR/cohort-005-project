import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { comments, courses, lessons, modules, users } from "~/db/schema";
import { eq } from "drizzle-orm";
import { MAX_COMMENT_LENGTH, MIN_COMMENT_LENGTH } from "~/lib/comments";
import type { Notifier } from "~/lib/notifier.server";
import { NotificationType } from "~/lib/notifications";

type Db = BetterSQLite3Database<typeof schema>;

/**
 * What the Discussion rules depend on. Passed in so tests can use the
 * in-memory database and a recording stand-in for Knock.
 */
export type DiscussionDeps = { db: Db; notifier: Notifier };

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
export async function postComment(
  { db, notifier }: DiscussionDeps,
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

  const comment = db
    .insert(comments)
    .values({
      userId: input.userId,
      lessonId: input.lessonId,
      parentId: input.parentId,
      body: trimmed,
    })
    .returning()
    .get();

  await notifyOfComment({ db, notifier }, comment);
  return comment;
}

type Comment = typeof comments.$inferSelect;

/**
 * A Discussion Question tells the course's Instructor; a Discussion Reply
 * tells only the question's author. Whoever wrote it is never told.
 */
async function notifyOfComment(
  { db, notifier }: DiscussionDeps,
  comment: Comment
) {
  const place = db
    .select({
      lessonTitle: lessons.title,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      instructorId: courses.instructorId,
    })
    .from(lessons)
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .innerJoin(courses, eq(courses.id, modules.courseId))
    .where(eq(lessons.id, comment.lessonId))
    .get();
  const author = getUser(db, comment.userId);
  if (!place || !author) return;

  const question =
    comment.parentId === null ? comment : getComment(db, comment.parentId);
  if (!question) return;

  const recipient = getUser(
    db,
    comment.parentId === null ? place.instructorId : question.userId
  );
  if (!recipient) return;

  await notifier.send({
    type:
      comment.parentId === null
        ? NotificationType.DiscussionQuestion
        : NotificationType.DiscussionReply,
    recipients: [recipient],
    actor: author,
    idempotencyKey: `comment-${comment.id}-posted`,
    data: {
      url: `/courses/${place.courseSlug}/lessons/${comment.lessonId}`,
      quote: snippet(comment.body),
      comment_id: comment.id,
      question_id: question.id,
      lesson_id: comment.lessonId,
      lesson_title: place.lessonTitle,
      course_title: place.courseTitle,
    },
  });
}

const SNIPPET_LENGTH = 140;

/** The comment as one line short enough for the bell. */
function snippet(body: string) {
  const line = body.replace(/\s+/g, " ").trim();
  if (line.length <= SNIPPET_LENGTH) return line;
  return `${line.slice(0, SNIPPET_LENGTH - 1).trimEnd()}…`;
}

function getUser(db: Db, userId: number) {
  return db.select().from(users).where(eq(users.id, userId)).get();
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
  { db }: Pick<DiscussionDeps, "db">,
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

/**
 * The author or staff may delete. Deleting twice changes nothing. Once it is
 * deleted, its Notifications are archived for every recipient; Notifications
 * about a deleted question's replies stay.
 */
export async function deleteComment(
  { db, notifier }: DiscussionDeps,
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

  const deleted = db
    .update(comments)
    .set({ deletedAt: new Date().toISOString() })
    .where(eq(comments.id, input.commentId))
    .returning()
    .get();

  await notifier.archiveCommentNotifications(deleted.id);
  return deleted;
}
