import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { getQuizInLesson } from "../quiz.server";

let db: TestDb;
let course: ReturnType<typeof seedBaseData>["course"];

beforeEach(() => {
  db = createTestDb();
  course = seedBaseData(db).course;
});

function addLessonWithQuiz(position: number) {
  const module = db
    .insert(schema.modules)
    .values({ courseId: course.id, title: `Module ${position}`, position })
    .returning()
    .get();
  const lesson = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: `Lesson ${position}`, position })
    .returning()
    .get();
  const quiz = db
    .insert(schema.quizzes)
    .values({ lessonId: lesson.id, title: "Quiz", passingScore: 0.7 })
    .returning()
    .get();
  return { lesson, quiz };
}

describe("getQuizInLesson", () => {
  it("finds the quiz that belongs to the lesson", () => {
    const { lesson, quiz } = addLessonWithQuiz(1);
    expect(getQuizInLesson(db, quiz.id, lesson.id)).toEqual(quiz);
  });

  it("refuses a quiz from another lesson", () => {
    const { lesson } = addLessonWithQuiz(1);
    const { quiz: elsewhere } = addLessonWithQuiz(2);
    expect(getQuizInLesson(db, elsewhere.id, lesson.id)).toBeUndefined();
  });

  it("refuses a quiz that does not exist", () => {
    const { lesson } = addLessonWithQuiz(1);
    expect(getQuizInLesson(db, 9999, lesson.id)).toBeUndefined();
  });
});
