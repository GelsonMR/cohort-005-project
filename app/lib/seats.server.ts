import { and, eq, isNull } from "drizzle-orm";
import { coupons, courses, enrollments, purchases, users } from "~/db/schema";
import { getSeatAvailability, type Db } from "~/lib/refunds.server";
import { isEnrolled, notifyInstructor } from "~/lib/purchases.server";
import { NotificationType } from "~/lib/notifications";
import type { Notifier } from "~/lib/notifier.server";

// ─── Seats ───
// A Student claiming a Seat on a Team Licence to get an Enrollment, and every
// reason they can't. See GLOSSARY.md.
//
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

type Seat = typeof coupons.$inferSelect;
type Course = typeof courses.$inferSelect;
type Enrollment = typeof enrollments.$inferSelect;

/** Why a Student can't claim a Seat, most important first. */
export type SeatClaimBlocker =
  | "already_claimed"
  | "already_enrolled"
  | "on_hold"
  | "refunded"
  | "country_mismatch";

const BLOCKER_MESSAGES: Record<SeatClaimBlocker, string> = {
  already_claimed: "Coupon has already been redeemed",
  already_enrolled: "You are already enrolled in this course",
  on_hold:
    "This seat can't be claimed right now. Ask the person who shared it with you.",
  refunded:
    "This seat is no longer available. Ask the person who shared it with you.",
  country_mismatch:
    "This coupon can only be redeemed from the same country as the purchaser",
};

export function seatClaimMessage(blocker: SeatClaimBlocker): string {
  return BLOCKER_MESSAGES[blocker];
}

export type SeatClaimCheck = {
  seat: Seat;
  course: Course;
  blocker: SeatClaimBlocker | null;
};

function findBlocker(
  db: Queryable,
  seat: Seat,
  userId: number,
  userCountry: string
): SeatClaimBlocker | null {
  if (seat.redeemedByUserId !== null) return "already_claimed";
  if (isEnrolled(db, userId, seat.courseId)) return "already_enrolled";

  const availability = getSeatAvailability(db, seat);
  if (availability === "on_hold") return "on_hold";
  if (availability === "refunded") return "refunded";

  // A Seat can only be claimed from the country the Team Licence was bought in.
  const purchase = db
    .select({ country: purchases.country })
    .from(purchases)
    .where(eq(purchases.id, seat.purchaseId))
    .get();
  if (purchase?.country && purchase.country !== userCountry) {
    return "country_mismatch";
  }
  return null;
}

export function seatExists(db: Db, code: string): boolean {
  return !!db
    .select({ id: coupons.id })
    .from(coupons)
    .where(eq(coupons.code, code))
    .get();
}

function check(
  db: Queryable,
  code: string,
  userId: number,
  userCountry: string
): SeatClaimCheck | null {
  const seat = db.select().from(coupons).where(eq(coupons.code, code)).get();
  if (!seat) return null;
  const course = db
    .select()
    .from(courses)
    .where(eq(courses.id, seat.courseId))
    .get();
  if (!course) return null;
  return {
    seat,
    course,
    blocker: findBlocker(db, seat, userId, userCountry),
  };
}

/**
 * Whether this Student could claim the Seat with this code right now, and if
 * not, why. Null when there is no such Seat. Pass "" for an unknown country.
 */
export function checkSeatClaim(
  db: Db,
  code: string,
  userId: number,
  userCountry: string
): SeatClaimCheck | null {
  return check(db, code, userId, userCountry);
}

export type ClaimSeatResult =
  | { ok: true; seat: Seat; course: Course; enrollment: Enrollment }
  | { ok: false; error: string };

/**
 * Claims a Seat for a Student and enrolls them in its course, then tells the
 * people who need to know. A Knock failure is logged by the Notifier and the
 * claim stands.
 */
export async function claimSeat(
  db: Db,
  notifier: Notifier,
  code: string,
  userId: number,
  userCountry: string
): Promise<ClaimSeatResult> {
  const result = db.transaction((tx): ClaimSeatResult => {
    const found = check(tx, code, userId, userCountry);
    if (!found) return { ok: false, error: "Coupon not found" };
    if (found.blocker) {
      return { ok: false, error: seatClaimMessage(found.blocker) };
    }

    const seat = tx
      .update(coupons)
      .set({ redeemedByUserId: userId, redeemedAt: new Date().toISOString() })
      .where(eq(coupons.id, found.seat.id))
      .returning()
      .get();
    const enrollment = tx
      .insert(enrollments)
      .values({ userId, courseId: seat.courseId })
      .returning()
      .get();
    return { ok: true, seat, course: found.course, enrollment };
  });

  if (result.ok) await notifyClaim(db, notifier, result);
  return result;
}

type ClaimedSeat = Extract<ClaimSeatResult, { ok: true }>;
type User = typeof users.$inferSelect;

/**
 * Every Notification a Seat claim sends. Runs after the claim is saved. The
 * Notifier catches each send's failure, so one failing doesn't stop the other.
 */
async function notifyClaim(db: Db, notifier: Notifier, claim: ClaimedSeat) {
  const student = db
    .select()
    .from(users)
    .where(eq(users.id, claim.enrollment.userId))
    .get();
  if (!student) return;

  await notifyTeamAdmin(db, notifier, claim, student);
  await notifyInstructor(db, notifier, claim.enrollment);
}

/** Tells the Team Licence's buyer who claimed a Seat and how many are left. */
async function notifyTeamAdmin(
  db: Db,
  notifier: Notifier,
  { seat, course }: ClaimedSeat,
  student: User
) {
  const teamAdmin = db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(purchases)
    .innerJoin(users, eq(users.id, purchases.userId))
    .where(eq(purchases.id, seat.purchaseId))
    .get();
  if (!teamAdmin) return;

  const seatsLeft = db
    .select({ id: coupons.id })
    .from(coupons)
    .where(
      and(
        eq(coupons.purchaseId, seat.purchaseId),
        isNull(coupons.redeemedByUserId),
        isNull(coupons.refundedAt)
      )
    )
    .all().length;

  await notifier.send({
    type: NotificationType.SeatClaimed,
    recipients: [teamAdmin],
    actor: student,
    idempotencyKey: `seat-${seat.id}-claimed`,
    data: {
      url: "/team",
      student_name: student.name,
      course_title: course.title,
      seats_left: seatsLeft,
    },
  });
}
