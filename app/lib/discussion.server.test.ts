import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  CommentNotFoundError,
  deleteComment,
  editComment,
  postComment,
} from "./discussion.server";
import { createNotifier, type Notifier } from "./notifier.server";
import { recordingKnock, type RecordingKnock } from "~/test/recording-knock";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;
let knock: RecordingKnock;
let notifier: Notifier;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  lessonId = addLesson(1);
  knock = recordingKnock();
  notifier = createNotifier(knock);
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
  it("posts a Discussion Question with a trimmed body", async () => {
    const question = await postComment(db, notifier, {
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "  How do closures work?  ",
    });

    expect(question).toMatchObject({
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "How do closures work?",
    });
  });

  it("posts a Discussion Reply under a Discussion Question", async () => {
    const question = await ask(base.user.id, lessonId);

    const reply = await postComment(db, notifier, {
      userId: base.instructor.id,
      lessonId,
      parentId: question.id,
      body: "Functions remember their scope.",
    });

    expect(reply).toMatchObject({ parentId: question.id, lessonId });
  });

  it("refuses a reply to a reply, because replies are one level deep", async () => {
    const question = await ask(base.user.id, lessonId);
    const reply = await postComment(db, notifier, {
      userId: base.instructor.id,
      lessonId,
      parentId: question.id,
      body: "A",
    });

    await expect(
      postComment(db, notifier, {
        userId: base.user.id,
        lessonId,
        parentId: reply.id,
        body: "B",
      })
    ).rejects.toThrow("Replies can only be one level deep");
  });

  it("refuses a reply whose Discussion Question is on another lesson", async () => {
    const otherLessonId = addLesson(2);
    const question = await ask(base.user.id, otherLessonId);

    await expect(
      postComment(db, notifier, {
        userId: base.user.id,
        lessonId,
        parentId: question.id,
        body: "B",
      })
    ).rejects.toThrow("Parent comment belongs to a different lesson");
  });

  it("refuses a reply to a comment that does not exist", async () => {
    await expect(
      postComment(db, notifier, {
        userId: base.user.id,
        lessonId,
        parentId: 9999,
        body: "B",
      })
    ).rejects.toThrow("Parent comment not found");
  });

  it("refuses an empty body", async () => {
    await expect(
      postComment(db, notifier, {
        userId: base.user.id,
        lessonId,
        parentId: null,
        body: "   ",
      })
    ).rejects.toThrow("Comment cannot be empty");
  });

  it("refuses a comment on a lesson that does not exist", async () => {
    await expect(
      postComment(db, notifier, {
        userId: base.user.id,
        lessonId: 9999,
        parentId: null,
        body: "Hi",
      })
    ).rejects.toThrow("Lesson not found");
  });
});

describe("editComment", () => {
  it("lets the author change the body and marks it edited", async () => {
    const question = await ask(base.user.id, lessonId);

    const edited = editComment(db, {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      body: " New ",
    });

    expect(edited.body).toBe("New");
    expect(edited.editedAt).not.toBeNull();
  });

  it("refuses anyone but the author, staff included", async () => {
    const question = await ask(base.user.id, lessonId);

    expect(() =>
      editComment(db, {
        commentId: question.id,
        lessonId,
        userId: base.instructor.id,
        body: "Hijacked",
      })
    ).toThrow("You can only edit your own comments");
  });

  it("refuses to edit a deleted comment", async () => {
    const question = await ask(base.user.id, lessonId);
    await deleteComment(db, notifier, {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      isStaff: false,
    });

    expect(() =>
      editComment(db, {
        commentId: question.id,
        lessonId,
        userId: base.user.id,
        body: "X",
      })
    ).toThrow("Comment has been deleted");
  });

  it("treats a comment on another lesson as not found", async () => {
    const question = await ask(base.user.id, addLesson(2));

    expect(() =>
      editComment(db, {
        commentId: question.id,
        lessonId,
        userId: base.user.id,
        body: "X",
      })
    ).toThrow(CommentNotFoundError);
  });
});

describe("deleteComment", () => {
  it("lets the author delete their comment", async () => {
    const question = await ask(base.user.id, lessonId);

    const deleted = await deleteComment(db, notifier, {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      isStaff: false,
    });

    expect(deleted.deletedAt).not.toBeNull();
  });

  it("lets staff delete someone else's comment", async () => {
    const question = await ask(base.user.id, lessonId);

    const deleted = await deleteComment(db, notifier, {
      commentId: question.id,
      lessonId,
      userId: base.instructor.id,
      isStaff: true,
    });

    expect(deleted.deletedAt).not.toBeNull();
  });

  it("refuses another student", async () => {
    const question = await ask(base.instructor.id, lessonId);

    await expect(
      deleteComment(db, notifier, {
        commentId: question.id,
        lessonId,
        userId: base.user.id,
        isStaff: false,
      })
    ).rejects.toThrow("You can only delete your own comments");
  });

  it("does nothing when the comment is already deleted", async () => {
    const question = await ask(base.user.id, lessonId);
    const input = {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      isStaff: false,
    };
    const first = await deleteComment(db, notifier, input);

    const second = await deleteComment(db, notifier, input);

    expect(second.deletedAt).toBe(first.deletedAt);
  });

  it("treats a comment on another lesson as not found", async () => {
    const question = await ask(base.user.id, addLesson(2));

    await expect(
      deleteComment(db, notifier, {
        commentId: question.id,
        lessonId,
        userId: base.user.id,
        isStaff: true,
      })
    ).rejects.toThrow(CommentNotFoundError);
  });
});

async function ask(userId: number, onLessonId: number, body = "A question") {
  return postComment(db, notifier, {
    userId,
    lessonId: onLessonId,
    parentId: null,
    body,
  });
}

describe("notifying the course's Instructor of a Discussion Question", () => {
  it("tells the Instructor who asked, on which lesson, with a snippet and a link to the lesson", async () => {
    const question = await postComment(db, notifier, {
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "  How do closures work?  ",
    });

    expect(knock.triggers).toEqual([
      {
        workflowKey: "discussion-question",
        idempotencyKey: `comment-${question.id}-posted`,
        recipients: [
          {
            id: String(base.instructor.id),
            name: "Test Instructor",
            role: "instructor",
          },
        ],
        actor: { id: String(base.user.id), name: "Test User", role: "student" },
        data: {
          url: `/courses/test-course/lessons/${lessonId}`,
          quote: "How do closures work?",
          comment_id: question.id,
          question_id: question.id,
          lesson_id: lessonId,
          lesson_title: "Lesson 1",
          course_title: "Test Course",
        },
      },
    ]);
  });

  it("still tells the Instructor when a Platform Admin asks", async () => {
    const admin = addUser("Pat Admin", schema.UserRole.Admin);

    await ask(admin.id, lessonId);

    expect(knock.triggers).toMatchObject([
      {
        workflowKey: "discussion-question",
        recipients: [{ id: String(base.instructor.id) }],
        actor: { id: String(admin.id), role: "admin" },
      },
    ]);
  });

  it("sends nothing when the Instructor asks on their own course", async () => {
    await ask(base.instructor.id, lessonId);

    expect(knock.triggers).toEqual([]);
  });
});

describe("a Discussion Notification's snippet and delivery", () => {
  it("quotes a long, multi-line comment as one shortened line", async () => {
    const body = `First line\n\nsecond line ${"word ".repeat(60)}`;

    await ask(base.user.id, lessonId, body);

    const quote = knock.triggers[0]?.data.quote;
    expect(quote).toMatch(/^First line second line word word/);
    expect(quote).toMatch(/…$/);
    expect(String(quote).length).toBeLessThanOrEqual(140);
  });

  it.each([
    ["bold and italic", "This is **bold** and _italic_.", "This is bold and italic."],
    ["a link", "See [the docs](https://example.com) first.", "See the docs first."],
    ["inline code", "Why does `a < b` fail?", "Why does a < b fail?"],
    ["a heading and a list", "# Help\n\n- one\n- two", "Help one two"],
    ["a quote and a code block", "> quoted\n\n```js\nconst x = 1;\n```", "quoted const x = 1;"],
    ["escaped marks", "Not \\*bold\\*", "Not *bold*"],
    // Comments show raw HTML as literal text, so the snippet does too.
    ["HTML tags", "Say <b>hi</b>", "Say <b>hi</b>"],
  ])("quotes a comment with %s as plain text", async (_, body, expected) => {
    await ask(base.user.id, lessonId, body);

    expect(knock.triggers[0]?.data.quote).toBe(expected);
  });

  it("cuts the plain text, not the Markdown, at 140 characters", async () => {
    const body = `**${"word ".repeat(40).trim()}**`;

    await ask(base.user.id, lessonId, body);

    const quote = String(knock.triggers[0]?.data.quote);
    expect(quote).not.toContain("*");
    expect(quote).toMatch(/^word word/);
    expect(quote).toMatch(/…$/);
    expect(quote.length).toBe(140);
  });

  it("keeps the comment saved and logs it when Knock fails", async () => {
    const logged: string[] = [];
    const failing = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });

    const question = await postComment(db, failing, {
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "Is anyone there?",
    });

    const saved = db
      .select()
      .from(schema.comments)
      .all()
      .map((comment) => comment.id);
    expect(saved).toEqual([question.id]);
    expect(logged).toEqual([
      `Knock: could not send discussion-question (comment-${question.id}-posted)`,
    ]);
  });
});

describe("notifying the question's author of a Discussion Reply", () => {
  it("tells only the question's author who replied, with a snippet and a link to the lesson", async () => {
    const priya = addUser("Priya", schema.UserRole.Student);
    const question = await ask(base.user.id, lessonId);
    await postComment(db, notifier, {
      userId: priya.id,
      lessonId,
      parentId: question.id,
      body: "Same question here",
    });
    knock.triggers.length = 0;

    const reply = await postComment(db, notifier, {
      userId: base.instructor.id,
      lessonId,
      parentId: question.id,
      body: "Functions remember their scope.",
    });

    expect(knock.triggers).toEqual([
      {
        workflowKey: "discussion-reply",
        idempotencyKey: `comment-${reply.id}-posted`,
        recipients: [
          { id: String(base.user.id), name: "Test User", role: "student" },
        ],
        actor: {
          id: String(base.instructor.id),
          name: "Test Instructor",
          role: "instructor",
        },
        data: {
          url: `/courses/test-course/lessons/${lessonId}`,
          quote: "Functions remember their scope.",
          comment_id: reply.id,
          question_id: question.id,
          lesson_id: lessonId,
          lesson_title: "Lesson 1",
          course_title: "Test Course",
        },
      },
    ]);
  });

  it("sends nothing when the question's author replies to their own question", async () => {
    const question = await ask(base.user.id, lessonId);
    knock.triggers.length = 0;

    await postComment(db, notifier, {
      userId: base.user.id,
      lessonId,
      parentId: question.id,
      body: "Never mind, I worked it out.",
    });

    expect(knock.triggers).toEqual([]);
  });
});

function addUser(name: string, role: schema.UserRole) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
      role,
    })
    .returning()
    .get();
}

describe("archiving a deleted comment's Notifications", () => {
  it("archives only a deleted Discussion Question's Notifications, leaving its replies' alone", async () => {
    const question = await ask(base.user.id, lessonId);
    await postComment(db, notifier, {
      userId: base.instructor.id,
      lessonId,
      parentId: question.id,
      body: "Functions remember their scope.",
    });

    await deleteComment(db, notifier, {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      isStaff: false,
    });

    expect(knock.archived).toEqual([{ comment_id: question.id }]);
  });

  it("archives a deleted Discussion Reply's Notifications", async () => {
    const question = await ask(base.user.id, lessonId);
    const reply = await postComment(db, notifier, {
      userId: base.instructor.id,
      lessonId,
      parentId: question.id,
      body: "Functions remember their scope.",
    });

    await deleteComment(db, notifier, {
      commentId: reply.id,
      lessonId,
      userId: base.instructor.id,
      isStaff: true,
    });

    expect(knock.archived).toEqual([{ comment_id: reply.id }]);
  });

  it("archives nothing when a comment is edited", async () => {
    const question = await ask(base.user.id, lessonId);

    editComment(db, {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      body: "New",
    });

    expect(knock.archived).toEqual([]);
  });

  it("still deletes the comment and logs it when Knock fails to archive", async () => {
    const question = await ask(base.user.id, lessonId);
    const logged: string[] = [];
    const failing = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });

    await deleteComment(db, failing, {
      commentId: question.id,
      lessonId,
      userId: base.user.id,
      isStaff: false,
    });

    const saved = db.select().from(schema.comments).get();
    expect(saved?.deletedAt).not.toBeNull();
    expect(logged).toEqual([
      `Knock: could not archive Notifications about comment ${question.id}`,
    ]);
  });
});

describe("a Discussion Notification's idempotency key", () => {
  /**
   * Posts a Discussion Question, then a Discussion Reply to it, in a brand-new
   * database, and returns the key of each Notification sent.
   */
  async function postInAFreshWorld() {
    const freshDb = createTestDb();
    const fresh = seedBaseData(freshDb);
    const module = freshDb
      .insert(schema.modules)
      .values({ courseId: fresh.course.id, title: "Module", position: 1 })
      .returning()
      .get();
    const lesson = freshDb
      .insert(schema.lessons)
      .values({ moduleId: module.id, title: "Lesson", position: 1 })
      .returning()
      .get();
    const replier = freshDb
      .insert(schema.users)
      .values({
        name: "Priya",
        email: "priya@example.com",
        role: schema.UserRole.Student,
      })
      .returning()
      .get();
    const freshKnock = recordingKnock();
    const freshNotifier = createNotifier(freshKnock);

    const question = await postComment(freshDb, freshNotifier, {
      userId: fresh.user.id,
      lessonId: lesson.id,
      parentId: null,
      body: "How do closures work?",
    });
    await postComment(freshDb, freshNotifier, {
      userId: replier.id,
      lessonId: lesson.id,
      parentId: question.id,
      body: "Same question here",
    });

    return freshKnock.triggers.map((trigger) => ({
      workflowKey: trigger.workflowKey,
      idempotencyKey: trigger.idempotencyKey,
    }));
  }

  it("is the same for a Discussion Question when the same post runs again", async () => {
    const first = await postInAFreshWorld();
    const second = await postInAFreshWorld();

    expect(first[0]).toEqual({
      workflowKey: "discussion-question",
      idempotencyKey: "comment-1-posted",
    });
    expect(second[0]).toEqual(first[0]);
  });

  it("is the same for a Discussion Reply when the same post runs again", async () => {
    const first = await postInAFreshWorld();
    const second = await postInAFreshWorld();

    expect(first[1]).toEqual({
      workflowKey: "discussion-reply",
      idempotencyKey: "comment-2-posted",
    });
    expect(second[1]).toEqual(first[1]);
  });
});
