import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { CourseStatus } from "~/db/schema";

export type Db = BetterSQLite3Database<typeof schema>;

const { courses, categories, users, modules, lessons } = schema;

export const FEATURED_COURSE_LIMIT = 3;

export type FeaturedCourse = {
  id: number;
  title: string;
  slug: string;
  description: string;
  coverImageUrl: string | null;
  instructorName: string;
  categoryName: string;
  lessonCount: number;
};

export type LandingPage = {
  featuredCourses: FeaturedCourse[];
  totalCourses: number;
  totalCategories: number;
  totalLessons: number;
};

const isPublished = eq(courses.status, CourseStatus.Published);

function getFeaturedCourses(db: Db) {
  return db
    .select({
      id: courses.id,
      title: courses.title,
      slug: courses.slug,
      description: courses.description,
      coverImageUrl: courses.coverImageUrl,
      instructorName: users.name,
      categoryName: categories.name,
    })
    .from(courses)
    .innerJoin(users, eq(courses.instructorId, users.id))
    .innerJoin(categories, eq(courses.categoryId, categories.id))
    .where(isPublished)
    .orderBy(desc(courses.createdAt), desc(courses.id))
    .limit(FEATURED_COURSE_LIMIT)
    .all();
}

function getLessonCounts(db: Db, courseIds: number[]) {
  const rows = db
    .select({
      courseId: modules.courseId,
      count: sql<number>`count(${lessons.id})`,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(inArray(modules.courseId, courseIds))
    .groupBy(modules.courseId)
    .all();
  return new Map(rows.map((row) => [row.courseId, row.count]));
}

const countRows = sql<number>`count(*)`;

function onlyCount([row]: { count: number }[]) {
  return row.count;
}

function countPublishedCourses(db: Db) {
  return onlyCount(
    db.select({ count: countRows }).from(courses).where(isPublished).all()
  );
}

function countPublishedLessons(db: Db) {
  return onlyCount(
    db
      .select({ count: countRows })
      .from(lessons)
      .innerJoin(modules, eq(lessons.moduleId, modules.id))
      .innerJoin(courses, and(eq(modules.courseId, courses.id), isPublished))
      .all()
  );
}

// Only categories that hold a published course: an empty category is not
// something a visitor can browse.
function countCategoriesWithCourses(db: Db) {
  return onlyCount(
    db
      .select({ count: sql<number>`count(distinct ${courses.categoryId})` })
      .from(courses)
      .where(isPublished)
      .all()
  );
}

export function getLandingPage(db: Db): LandingPage {
  const featured = getFeaturedCourses(db);
  const lessonCounts = getLessonCounts(
    db,
    featured.map((course) => course.id)
  );
  return {
    featuredCourses: featured.map((course) => ({
      ...course,
      lessonCount: lessonCounts.get(course.id) ?? 0,
    })),
    totalCourses: countPublishedCourses(db),
    totalCategories: countCategoriesWithCourses(db),
    totalLessons: countPublishedLessons(db),
  };
}
