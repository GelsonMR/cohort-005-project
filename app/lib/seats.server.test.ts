import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { RefundStatus, UserRole } from "~/db/schema";
import { buyTeamLicence, isEnrolled } from "./purchases.server";
import { checkSeatClaim, claimSeat } from "./seats.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let learner: typeof schema.users.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  learner = db
    .insert(schema.users)
    .values({ name: "Lee", email: "lee@example.com", role: UserRole.Student })
    .returning()
    .get();
});

function buySeats(seats = 2, country: string | null = "US") {
  return buyTeamLicence(
    db,
    base.user.id,
    base.course.id,
    7900 * seats,
    country,
    seats
  );
}

function getSeat(id: number) {
  return db
    .select()
    .from(schema.coupons)
    .where(eq(schema.coupons.id, id))
    .get();
}

function unenroll(userId: number) {
  db.delete(schema.enrollments)
    .where(
      and(
        eq(schema.enrollments.userId, userId),
        eq(schema.enrollments.courseId, base.course.id)
      )
    )
    .run();
}

describe("claimSeat", () => {
  it("enrolls the Student and marks the Seat claimed by them", () => {
    const { seats } = buySeats();

    const result = claimSeat(db, seats[0].code, learner.id, "US");

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(true);
    const seat = getSeat(seats[0].id);
    expect(seat?.redeemedByUserId).toBe(learner.id);
    expect(seat?.redeemedAt).not.toBeNull();
    expect(getSeat(seats[1].id)?.redeemedByUserId).toBeNull();
  });

  it("enrolls a Lapsed Student again", () => {
    const { seats } = buySeats();
    claimSeat(db, seats[0].code, learner.id, "US");
    unenroll(learner.id);

    const result = claimSeat(db, seats[1].code, learner.id, "US");

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(true);
  });

  it("can't claim a Seat that doesn't exist", () => {
    expect(claimSeat(db, "NOPE", learner.id, "US")).toEqual({
      ok: false,
      error: "Coupon not found",
    });
  });

  it("can't claim a Seat someone else already claimed", () => {
    const { seats } = buySeats();
    claimSeat(db, seats[0].code, base.instructor.id, "US");

    const result = claimSeat(db, seats[0].code, learner.id, "US");

    expect(result).toEqual({
      ok: false,
      error: "Coupon has already been redeemed",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
  });

  it("can't claim a Seat while its Team Licence has an Open Refund Request", () => {
    const { purchase, seats } = buySeats();
    db.insert(schema.refunds)
      .values({
        purchaseId: purchase.id,
        status: RefundStatus.Open,
        reason: "Changed plans",
      })
      .run();

    const result = claimSeat(db, seats[0].code, learner.id, "US");

    expect(result).toEqual({
      ok: false,
      error:
        "This seat can't be claimed right now. Ask the person who shared it with you.",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
    expect(getSeat(seats[0].id)?.redeemedByUserId).toBeNull();
  });

  it("can't claim a refunded Seat", () => {
    const { seats } = buySeats();
    db.update(schema.coupons)
      .set({ refundedAt: new Date().toISOString() })
      .where(eq(schema.coupons.id, seats[0].id))
      .run();

    const result = claimSeat(db, seats[0].code, learner.id, "US");

    expect(result).toEqual({
      ok: false,
      error:
        "This seat is no longer available. Ask the person who shared it with you.",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
  });

  it("can't claim a Seat when already enrolled, and leaves the Seat unclaimed", () => {
    const { seats } = buySeats();
    claimSeat(db, seats[0].code, learner.id, "US");

    const result = claimSeat(db, seats[1].code, learner.id, "US");

    expect(result).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
    expect(getSeat(seats[1].id)?.redeemedByUserId).toBeNull();
  });

  it("can't claim a Seat from a different country than the buyer's", () => {
    const { seats } = buySeats(1, "US");

    const result = claimSeat(db, seats[0].code, learner.id, "BR");

    expect(result).toEqual({
      ok: false,
      error:
        "This coupon can only be redeemed from the same country as the purchaser",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
  });

  it("can claim from anywhere when the buyer's country is unknown", () => {
    const { seats } = buySeats(1, null);

    expect(claimSeat(db, seats[0].code, learner.id, "").ok).toBe(true);
  });
});

describe("checkSeatClaim", () => {
  it("is not found for an unknown code", () => {
    expect(checkSeatClaim(db, "NOPE", learner.id, "US")).toBeNull();
  });

  it("has no blocker for a Seat the Student can claim", () => {
    const { seats } = buySeats();

    const check = checkSeatClaim(db, seats[0].code, learner.id, "US");

    expect(check?.course.id).toBe(base.course.id);
    expect(check?.blocker).toBeNull();
  });

  it("reports an already-claimed Seat before anything else", () => {
    const { seats } = buySeats();
    claimSeat(db, seats[0].code, learner.id, "US");

    expect(checkSeatClaim(db, seats[0].code, learner.id, "BR")?.blocker).toBe(
      "already_claimed"
    );
  });

  it("reports an enrolled Student, a Seat on hold, a refunded Seat and a country mismatch", () => {
    const { purchase, seats } = buySeats(3);
    db.update(schema.coupons)
      .set({ refundedAt: new Date().toISOString() })
      .where(eq(schema.coupons.id, seats[1].id))
      .run();

    expect(checkSeatClaim(db, seats[0].code, learner.id, "BR")?.blocker).toBe(
      "country_mismatch"
    );
    expect(checkSeatClaim(db, seats[1].code, learner.id, "US")?.blocker).toBe(
      "refunded"
    );

    db.insert(schema.refunds)
      .values({ purchaseId: purchase.id, reason: "Changed plans" })
      .run();
    expect(checkSeatClaim(db, seats[0].code, learner.id, "US")?.blocker).toBe(
      "on_hold"
    );

    db.insert(schema.enrollments)
      .values({ userId: learner.id, courseId: base.course.id })
      .run();
    expect(checkSeatClaim(db, seats[0].code, learner.id, "US")?.blocker).toBe(
      "already_enrolled"
    );
  });
});
