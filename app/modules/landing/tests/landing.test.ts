import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { CourseStatus } from "~/db/schema";
import { markdown } from "~/lib/text";
import { createLanding } from "../index.server";

let db: TestDb;
let instructorId: number;
let categoryId: number;
let baseCourseId: number;

beforeEach(() => {
  db = createTestDb();
  const base = seedBaseData(db);
  instructorId = base.instructor.id;
  categoryId = base.category.id;
  baseCourseId = base.course.id;
});

// ─── Fixtures ───
// No module writes courses, categories or lessons yet, so rows go in
// directly. Kept in one place so a schema change touches only this block.

let counter = 0;

function addCategory(name: string) {
  counter += 1;
  return db
    .insert(schema.categories)
    .values({ name, slug: `category-${counter}` })
    .returning()
    .get();
}

function addCourse(
  title: string,
  options: {
    status?: CourseStatus;
    createdAt?: string;
    categoryId?: number;
  } = {}
) {
  counter += 1;
  return db
    .insert(schema.courses)
    .values({
      title,
      slug: `course-${counter}`,
      description: `${title} description`,
      salesCopy: markdown(title),
      instructorId,
      categoryId: options.categoryId ?? categoryId,
      status: options.status ?? CourseStatus.Published,
      createdAt: options.createdAt,
    })
    .returning()
    .get();
}

function addLessons(courseId: number, count: number) {
  const mod = db
    .insert(schema.modules)
    .values({ courseId, title: "Module", position: 1 })
    .returning()
    .get();
  for (let position = 1; position <= count; position++) {
    db.insert(schema.lessons)
      .values({ moduleId: mod.id, title: `Lesson ${position}`, position })
      .run();
  }
}

function landingPage() {
  return createLanding(db).get();
}

describe("landing.get", () => {
  it("features the three newest published courses, newest first", () => {
    addCourse("January", { createdAt: "2030-01-01T00:00:00.000Z" });
    addCourse("March", { createdAt: "2030-03-01T00:00:00.000Z" });
    addCourse("February", { createdAt: "2030-02-01T00:00:00.000Z" });
    addCourse("April draft", {
      createdAt: "2030-04-01T00:00:00.000Z",
      status: CourseStatus.Draft,
    });

    const titles = landingPage().featuredCourses.map((c) => c.title);

    expect(titles).toEqual(["March", "February", "January"]);
  });

  it("names the instructor and category of a featured course", () => {
    const [course] = landingPage().featuredCourses;

    expect(course).toMatchObject({
      id: baseCourseId,
      title: "Test Course",
      slug: "test-course",
      description: "A test course",
      coverImageUrl: null,
      instructorName: "Test Instructor",
      categoryName: "Programming",
    });
  });

  it("counts lessons across every module of each featured course", () => {
    const course = addCourse("Long course", {
      createdAt: "2030-01-01T00:00:00.000Z",
    });
    addLessons(course.id, 2);
    addLessons(course.id, 3);
    addLessons(baseCourseId, 1);

    const counts = Object.fromEntries(
      landingPage().featuredCourses.map((c) => [c.title, c.lessonCount])
    );

    expect(counts).toEqual({ "Long course": 5, "Test Course": 1 });
  });

  it("gives a course with no lessons a lesson count of zero", () => {
    expect(landingPage().featuredCourses[0].lessonCount).toBe(0);
  });

  it("totals published courses beyond the featured three", () => {
    for (let i = 0; i < 4; i++) addCourse(`Course ${i}`);
    addCourse("Draft", { status: CourseStatus.Draft });
    addCourse("Archived", { status: CourseStatus.Archived });

    const page = landingPage();

    expect(page.featuredCourses).toHaveLength(3);
    expect(page.totalCourses).toBe(5);
  });

  it("totals only categories that hold a published course", () => {
    const design = addCategory("Design");
    addCourse("Design course", { categoryId: design.id });
    const empty = addCategory("Empty");
    addCourse("Draft only", {
      categoryId: empty.id,
      status: CourseStatus.Draft,
    });
    addCategory("Unused");

    expect(landingPage().totalCategories).toBe(2);
  });

  it("totals lessons in published courses only", () => {
    addLessons(baseCourseId, 4);
    const draft = addCourse("Draft", { status: CourseStatus.Draft });
    addLessons(draft.id, 7);

    expect(landingPage().totalLessons).toBe(4);
  });

  it("returns an empty page when nothing is published", () => {
    db.update(schema.courses).set({ status: CourseStatus.Draft }).run();

    expect(landingPage()).toEqual({
      featuredCourses: [],
      totalCourses: 0,
      totalCategories: 0,
      totalLessons: 0,
    });
  });
});
