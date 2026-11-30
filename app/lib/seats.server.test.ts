import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { RefundStatus, UserRole } from "~/db/schema";
import { buyTeamLicence, isEnrolled } from "./purchases.server";
import { checkSeatClaim, claimSeat } from "./seats.server";
import { recordingKnock, type RecordingKnock } from "~/test/recording-knock";
import { createNotifier, type Notifier } from "./notifier.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let learner: typeof schema.users.$inferSelect;
let knock: RecordingKnock;
let notifier: Notifier;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  knock = recordingKnock();
  notifier = createNotifier(knock);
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
  it("enrolls the Student and marks the Seat claimed by them", async () => {
    const { seats } = buySeats();

    const result = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(true);
    const seat = getSeat(seats[0].id);
    expect(seat?.redeemedByUserId).toBe(learner.id);
    expect(seat?.redeemedAt).not.toBeNull();
    expect(getSeat(seats[1].id)?.redeemedByUserId).toBeNull();
  });

  it("enrolls a Lapsed Student again", async () => {
    const { seats } = buySeats();
    await claimSeat(db, notifier, seats[0].code, learner.id, "US");
    unenroll(learner.id);

    const result = await claimSeat(
      db,
      notifier,
      seats[1].code,
      learner.id,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(true);
  });

  it("can't claim a Seat that doesn't exist", async () => {
    expect(await claimSeat(db, notifier, "NOPE", learner.id, "US")).toEqual({
      ok: false,
      error: "Seat not found",
    });
  });

  it("can't claim a Seat someone else already claimed", async () => {
    const { seats } = buySeats();
    await claimSeat(db, notifier, seats[0].code, base.instructor.id, "US");

    const result = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "US"
    );

    expect(result).toEqual({
      ok: false,
      error: "This Seat has already been claimed",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
  });

  it("can't claim a Seat while its Team Licence has an Open Refund Request", async () => {
    const { purchase, seats } = buySeats();
    db.insert(schema.refunds)
      .values({
        purchaseId: purchase.id,
        status: RefundStatus.Open,
        reason: "Changed plans",
      })
      .run();

    const result = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "US"
    );

    expect(result).toEqual({
      ok: false,
      error:
        "This Seat can't be claimed right now. Ask the person who shared it with you.",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
    expect(getSeat(seats[0].id)?.redeemedByUserId).toBeNull();
  });

  it("can't claim a refunded Seat", async () => {
    const { seats } = buySeats();
    db.update(schema.coupons)
      .set({ refundedAt: new Date().toISOString() })
      .where(eq(schema.coupons.id, seats[0].id))
      .run();

    const result = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "US"
    );

    expect(result).toEqual({
      ok: false,
      error:
        "This Seat is no longer available. Ask the person who shared it with you.",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
  });

  it("can't claim a Seat when already enrolled, and leaves the Seat unclaimed", async () => {
    const { seats } = buySeats();
    await claimSeat(db, notifier, seats[0].code, learner.id, "US");

    const result = await claimSeat(
      db,
      notifier,
      seats[1].code,
      learner.id,
      "US"
    );

    expect(result).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
    expect(getSeat(seats[1].id)?.redeemedByUserId).toBeNull();
  });

  it("can't claim a Seat from a different country than the buyer's", async () => {
    const { seats } = buySeats(1, "US");

    const result = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "BR"
    );

    expect(result).toEqual({
      ok: false,
      error:
        "This Seat can only be claimed from the country its Team Licence was bought in",
    });
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(false);
  });

  it("can claim from anywhere when the buyer's country is unknown", async () => {
    const { seats } = buySeats(1, null);

    expect(
      (await claimSeat(db, notifier, seats[0].code, learner.id, "")).ok
    ).toBe(true);
  });
});

describe("notifying the Team Admin of a claim", () => {
  it("sends the buyer one Claimed Seat Notification with the claimer, the course and the Seats left", async () => {
    const { seats } = buySeats(3);

    await claimSeat(db, notifier, seats[0].code, learner.id, "US");

    expect(sent("seat-claimed")).toEqual([
      {
        workflowKey: "seat-claimed",
        idempotencyKey: `seat-${seats[0].id}-claimed`,
        recipients: [
          { id: String(base.user.id), name: "Test User", role: "student" },
        ],
        actor: { id: String(learner.id), name: "Lee", role: "student" },
        data: {
          url: "/team",
          student_name: "Lee",
          course_title: "Test Course",
          seats_left: 2,
        },
      },
    ]);
  });

  it("counts down the Seats left with each claim", async () => {
    const { seats } = buySeats(2);
    const other = db
      .insert(schema.users)
      .values({ name: "Ana", email: "ana@example.com", role: UserRole.Student })
      .returning()
      .get();

    await claimSeat(db, notifier, seats[0].code, learner.id, "US");
    await claimSeat(db, notifier, seats[1].code, other.id, "US");

    expect(sent("seat-claimed").map((t) => t.data.seats_left)).toEqual([1, 0]);
  });

  it("sends nothing when the claim is refused", async () => {
    const { seats } = buySeats();

    await claimSeat(db, notifier, seats[0].code, learner.id, "BR");

    expect(knock.triggers).toEqual([]);
  });

  it("keeps the Seat claimed and the Enrollment when Knock fails, and tries both sends", async () => {
    const logged: string[] = [];
    const failing = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });
    const { seats } = buySeats();

    const result = await claimSeat(
      db,
      failing,
      seats[0].code,
      learner.id,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(getSeat(seats[0].id)?.redeemedByUserId).toBe(learner.id);
    expect(isEnrolled(db, learner.id, base.course.id)).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(logged).toEqual([
      `Knock: could not send seat-claimed (seat-${seats[0].id}-claimed)`,
      `Knock: could not send enrollment (enrollment-${result.enrollment.id}-created)`,
    ]);
  });
});

describe("notifying the Instructor of a claim", () => {
  it("sends the course's Instructor one Enrollment Notification with the Student and the course", async () => {
    const { seats } = buySeats();

    const result = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "US"
    );

    if (!result.ok) throw new Error(result.error);
    expect(sent("enrollment")).toEqual([
      {
        workflowKey: "enrollment",
        idempotencyKey: `enrollment-${result.enrollment.id}-created`,
        recipients: [
          {
            id: String(base.instructor.id),
            name: "Test Instructor",
            role: "instructor",
          },
        ],
        actor: { id: String(learner.id), name: "Lee", role: "student" },
        data: {
          url: `/instructor/${base.course.id}/students`,
          student_name: "Lee",
          course_title: "Test Course",
        },
      },
    ]);
  });

  it("sends another one when a Lapsed Student claims a new Seat", async () => {
    const { seats } = buySeats(2);
    const first = await claimSeat(
      db,
      notifier,
      seats[0].code,
      learner.id,
      "US"
    );
    unenroll(learner.id);

    const second = await claimSeat(
      db,
      notifier,
      seats[1].code,
      learner.id,
      "US"
    );

    if (!first.ok || !second.ok) throw new Error("claim refused");
    expect(sent("enrollment").map((t) => t.idempotencyKey)).toEqual([
      `enrollment-${first.enrollment.id}-created`,
      `enrollment-${second.enrollment.id}-created`,
    ]);
  });

  it("sends nothing for buying a Team Licence", async () => {
    buySeats(3);

    expect(knock.triggers).toEqual([]);
  });

  it("still tells the Instructor when the Claimed Seat send fails", async () => {
    const logged: string[] = [];
    const flaky = recordingKnock({ failWorkflow: "seat-claimed" });
    const { seats } = buySeats();

    const result = await claimSeat(
      db,
      createNotifier(flaky, { log: (message) => logged.push(message) }),
      seats[0].code,
      learner.id,
      "US"
    );

    if (!result.ok) throw new Error(result.error);
    expect(flaky.triggers.map((t) => t.workflowKey)).toEqual(["enrollment"]);
    expect(logged).toEqual([
      `Knock: could not send seat-claimed (seat-${seats[0].id}-claimed)`,
    ]);
  });
});

function sent(workflowKey: string) {
  return knock.triggers.filter((t) => t.workflowKey === workflowKey);
}

describe("checkSeatClaim", () => {
  it("is not found for an unknown code", async () => {
    expect(checkSeatClaim(db, "NOPE", learner.id, "US")).toBeNull();
  });

  it("has no blocker for a Seat the Student can claim", async () => {
    const { seats } = buySeats();

    const check = checkSeatClaim(db, seats[0].code, learner.id, "US");

    expect(check?.course.id).toBe(base.course.id);
    expect(check?.blocker).toBeNull();
  });

  it("reports an already-claimed Seat before anything else", async () => {
    const { seats } = buySeats();
    await claimSeat(db, notifier, seats[0].code, learner.id, "US");

    expect(checkSeatClaim(db, seats[0].code, learner.id, "BR")?.blocker).toBe(
      "already_claimed"
    );
  });

  it("reports an enrolled Student, a Seat on hold, a refunded Seat and a country mismatch", async () => {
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

describe("a Seat claim's idempotency keys", () => {
  /** Claims the first Seat in a brand-new database; returns each key sent. */
  async function claimInAFreshWorld() {
    const freshDb = createTestDb();
    const fresh = seedBaseData(freshDb);
    const claimer = freshDb
      .insert(schema.users)
      .values({ name: "Lee", email: "lee@example.com", role: UserRole.Student })
      .returning()
      .get();
    const { seats } = buyTeamLicence(
      freshDb,
      fresh.user.id,
      fresh.course.id,
      15800,
      "US",
      2
    );
    const freshKnock = recordingKnock();

    await claimSeat(
      freshDb,
      createNotifier(freshKnock),
      seats[0].code,
      claimer.id,
      "US"
    );

    return Object.fromEntries(
      freshKnock.triggers.map((t) => [t.workflowKey, t.idempotencyKey])
    );
  }

  it("is the same for Claimed Seat when the same claim runs again", async () => {
    const first = await claimInAFreshWorld();
    const second = await claimInAFreshWorld();

    expect(first["seat-claimed"]).toBe("seat-1-claimed");
    expect(second["seat-claimed"]).toBe(first["seat-claimed"]);
  });

  it("is the same for Enrollment when the same claim runs again", async () => {
    const first = await claimInAFreshWorld();
    const second = await claimInAFreshWorld();

    expect(first.enrollment).toBe("enrollment-1-created");
    expect(second.enrollment).toBe(first.enrollment);
  });
});
