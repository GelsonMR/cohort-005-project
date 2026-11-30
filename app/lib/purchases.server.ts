import { and, eq } from "drizzle-orm";
import crypto from "crypto";
import {
  coupons,
  courses,
  enrollments,
  purchases,
  teamMembers,
  teams,
  TeamMemberRole,
  users,
} from "~/db/schema";
import type { Db } from "~/lib/refunds.server";
import { NotificationType } from "~/lib/notifications";
import type { Notifier } from "~/lib/notifier.server";

// ─── Purchases ───
// Buying a course: an Individual Purchase, which enrolls the buyer, or a Team
// Licence, which grants Seats and does not. See GLOSSARY.md.
//
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

type Purchase = typeof purchases.$inferSelect;
type Enrollment = typeof enrollments.$inferSelect;
type Team = typeof teams.$inferSelect;
type Seat = typeof coupons.$inferSelect;

export function isEnrolled(
  db: Queryable,
  userId: number,
  courseId: number
): boolean {
  return !!db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
}

export type IndividualPurchaseResult =
  | { ok: true; purchase: Purchase; enrollment: Enrollment }
  | { ok: false; reason: "already_enrolled" };

/**
 * Records an Individual Purchase and enrolls the buyer, then tells the course's
 * Instructor. A Lapsed Student has no Enrollment, so they can buy again and are
 * enrolled again. A Knock failure is logged by the Notifier and the purchase
 * stands.
 */
export async function buyIndividualPurchase(
  db: Db,
  notifier: Notifier,
  userId: number,
  courseId: number,
  amountPaid: number,
  country: string | null
): Promise<IndividualPurchaseResult> {
  const result = db.transaction((tx): IndividualPurchaseResult => {
    if (isEnrolled(tx, userId, courseId)) {
      return { ok: false, reason: "already_enrolled" };
    }
    const purchase = tx
      .insert(purchases)
      .values({ userId, courseId, amountPaid, country })
      .returning()
      .get();
    const enrollment = tx
      .insert(enrollments)
      .values({ userId, courseId })
      .returning()
      .get();
    return { ok: true, purchase, enrollment };
  });

  if (result.ok) await notifyInstructor(db, notifier, result.enrollment);
  return result;
}

/**
 * Tells the course's Instructor which Student just enrolled. Every new
 * Enrollment sends one, however it came about (an Individual Purchase or a
 * Seat claim). Runs after the Enrollment is saved. Enrollment Notifications
 * are muted by default; Knock drops them until the Instructor opts in.
 */
export async function notifyInstructor(
  db: Db,
  notifier: Notifier,
  enrollment: Enrollment
) {
  const student = db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(eq(users.id, enrollment.userId))
    .get();
  const course = db
    .select({
      id: courses.id,
      title: courses.title,
      instructorId: courses.instructorId,
    })
    .from(courses)
    .where(eq(courses.id, enrollment.courseId))
    .get();
  if (!student || !course) return;
  const instructor = db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(eq(users.id, course.instructorId))
    .get();
  if (!instructor) return;

  await notifier.send({
    type: NotificationType.Enrollment,
    recipients: [instructor],
    actor: student,
    idempotencyKey: `enrollment-${enrollment.id}-created`,
    data: {
      url: `/instructor/${course.id}/students`,
      student_name: student.name,
      course_title: course.title,
    },
  });
}

// A Team Admin has one team; every Team Licence they buy adds Seats to it.
function getOrCreateTeamFor(db: Queryable, userId: number): Team {
  const membership = db
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();
  if (membership) {
    const team = db
      .select()
      .from(teams)
      .where(eq(teams.id, membership.teamId))
      .get();
    if (team) return team;
  }

  const team = db.insert(teams).values({}).returning().get();
  db.insert(teamMembers)
    .values({ teamId: team.id, userId, role: TeamMemberRole.Admin })
    .run();
  return team;
}

/**
 * Records a Team Licence and grants its Seats. The buyer becomes a Team Admin
 * and is not enrolled.
 */
export function buyTeamLicence(
  db: Db,
  userId: number,
  courseId: number,
  amountPaid: number,
  country: string | null,
  seatCount: number
): { purchase: Purchase; team: Team; seats: Seat[] } {
  return db.transaction((tx) => {
    const purchase = tx
      .insert(purchases)
      .values({ userId, courseId, amountPaid, country })
      .returning()
      .get();
    const team = getOrCreateTeamFor(tx, userId);
    const seats = Array.from({ length: seatCount }, () =>
      tx
        .insert(coupons)
        .values({
          teamId: team.id,
          courseId,
          code: crypto.randomBytes(12).toString("base64url"),
          purchaseId: purchase.id,
        })
        .returning()
        .get()
    );
    return { purchase, team, seats };
  });
}
