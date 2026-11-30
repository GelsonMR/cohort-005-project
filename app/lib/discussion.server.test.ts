import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  CommentNotFoundError,
  deleteComment,
  editComment,
  postComment,
} from "./discussion.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  lessonId = addLesson(1);
});

function addLesson(position: number) {
  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: `Module ${position}`, position })
    .returning()
    .get();
  return db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: `Lesson ${position}`, position })
    .returning()
    .get().id;
}

describe("postComment", () => {
  it("posts a Discussion Question with a trimmed body", () => {
    const question = postComment(
      { db },
      {
        userId: base.user.id,
        lessonId,
        parentId: null,
        body: "  How do closures work?  ",
      }
    );

    expect(question).toMatchObject({
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "How do closures work?",
    });
  });

  it("posts a Discussion Reply under a Discussion Question", () => {
    const question = ask(base.user.id, lessonId);

    const reply = postComment(
      { db },
      {
        userId: base.instructor.id,
        lessonId,
        parentId: question.id,
        body: "Functions remember their scope.",
      }
    );

    expect(reply).toMatchObject({ parentId: question.id, lessonId });
  });

  it("refuses a reply to a reply, because replies are one level deep", () => {
    const question = ask(base.user.id, lessonId);
    const reply = postComment(
      { db },
      { userId: base.instructor.id, lessonId, parentId: question.id, body: "A" }
    );

    expect(() =>
      postComment(
        { db },
        { userId: base.user.id, lessonId, parentId: reply.id, body: "B" }
      )
    ).toThrow("Replies can only be one level deep");
  });

  it("refuses a reply whose Discussion Question is on another lesson", () => {
    const otherLessonId = addLesson(2);
    const question = ask(base.user.id, otherLessonId);

    expect(() =>
      postComment(
        { db },
        { userId: base.user.id, lessonId, parentId: question.id, body: "B" }
      )
    ).toThrow("Parent comment belongs to a different lesson");
  });

  it("refuses a reply to a comment that does not exist", () => {
    expect(() =>
      postComment(
        { db },
        { userId: base.user.id, lessonId, parentId: 9999, body: "B" }
      )
    ).toThrow("Parent comment not found");
  });

  it("refuses an empty body", () => {
    expect(() =>
      postComment(
        { db },
        { userId: base.user.id, lessonId, parentId: null, body: "   " }
      )
    ).toThrow("Comment cannot be empty");
  });

  it("refuses a comment on a lesson that does not exist", () => {
    expect(() =>
      postComment(
        { db },
        { userId: base.user.id, lessonId: 9999, parentId: null, body: "Hi" }
      )
    ).toThrow("Lesson not found");
  });
});

describe("editComment", () => {
  it("lets the author change the body and marks it edited", () => {
    const question = ask(base.user.id, lessonId);

    const edited = editComment(
      { db },
      { commentId: question.id, lessonId, userId: base.user.id, body: " New " }
    );

    expect(edited.body).toBe("New");
    expect(edited.editedAt).not.toBeNull();
  });

  it("refuses anyone but the author, staff included", () => {
    const question = ask(base.user.id, lessonId);

    expect(() =>
      editComment(
        { db },
        {
          commentId: question.id,
          lessonId,
          userId: base.instructor.id,
          body: "Hijacked",
        }
      )
    ).toThrow("You can only edit your own comments");
  });

  it("refuses to edit a deleted comment", () => {
    const question = ask(base.user.id, lessonId);
    deleteComment(
      { db },
      { commentId: question.id, lessonId, userId: base.user.id, isStaff: false }
    );

    expect(() =>
      editComment(
        { db },
        { commentId: question.id, lessonId, userId: base.user.id, body: "X" }
      )
    ).toThrow("Comment has been deleted");
  });

  it("treats a comment on another lesson as not found", () => {
    const question = ask(base.user.id, addLesson(2));

    expect(() =>
      editComment(
        { db },
        { commentId: question.id, lessonId, userId: base.user.id, body: "X" }
      )
    ).toThrow(CommentNotFoundError);
  });
});

describe("deleteComment", () => {
  it("lets the author delete their comment", () => {
    const question = ask(base.user.id, lessonId);

    const deleted = deleteComment(
      { db },
      { commentId: question.id, lessonId, userId: base.user.id, isStaff: false }
    );

    expect(deleted.deletedAt).not.toBeNull();
  });

  it("lets staff delete someone else's comment", () => {
    const question = ask(base.user.id, lessonId);

    const deleted = deleteComment(
      { db },
      {
        commentId: question.id,
        lessonId,
        userId: base.instructor.id,
        isStaff: true,
      }
    );

    expect(deleted.deletedAt).not.toBeNull();
  });

  it("refuses another student", () => {
    const question = ask(base.instructor.id, lessonId);

    expect(() =>
      deleteComment(
        { db },
        {
          commentId: question.id,
          lessonId,
          userId: base.user.id,
          isStaff: false,
        }
      )
    ).toThrow("You can only delete your own comments");
  });

  it("does nothing when the comment is already deleted", () => {
    const question = ask(base.user.id, lessonId);
    const input = {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      isStaff: false,
    };
    const first = deleteComment({ db }, input);

    const second = deleteComment({ db }, input);

    expect(second.deletedAt).toBe(first.deletedAt);
  });

  it("treats a comment on another lesson as not found", () => {
    const question = ask(base.user.id, addLesson(2));

    expect(() =>
      deleteComment(
        { db },
        { commentId: question.id, lessonId, userId: base.user.id, isStaff: true }
      )
    ).toThrow(CommentNotFoundError);
  });
});

function ask(userId: number, onLessonId: number) {
  return postComment(
    { db },
    { userId, lessonId: onLessonId, parentId: null, body: "A question" }
  );
}
