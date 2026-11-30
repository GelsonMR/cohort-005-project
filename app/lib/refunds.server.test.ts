import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import { recordingKnock, type RecordingKnock } from "~/test/recording-knock";
import { createNotifier, type Notifier } from "./notifier.server";
import * as schema from "~/db/schema";
import { LessonProgressStatus, RefundStatus, UserRole } from "~/db/schema";
import {
  approveRefundRequest,
  checkRefundRequest,
  declineRefundRequest,
  getRefundOffer,
  getSeatAvailability,
  listRefundRequestsForBuyer,
  listRefundRequestsForReview,
  listTeamLicences,
  raiseRefundRequest,
} from "./refunds.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

function daysBefore(days: number) {
  const when = new Date(NOW);
  when.setDate(when.getDate() - days);
  return when.toISOString();
}

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;
let lessonIds: number[];
let knock: RecordingKnock;
let notifier: Notifier;

beforeEach(() => {
  knock = recordingKnock();
  notifier = createNotifier(knock);
  db = createTestDb();
  base = seedBaseData(db);

  platformAdmin = db
    .insert(schema.users)
    .values({
      name: "Pat Admin",
      email: "pat@example.com",
      role: UserRole.Admin,
    })
    .returning()
    .get();

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  lessonIds = [1, 2, 3, 4].map(
    (position) =>
      db
        .insert(schema.lessons)
        .values({ moduleId: module.id, title: `Lesson ${position}`, position })
        .returning()
        .get().id
  );
});

function addLearner(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

function buyForSelf(userId: number, daysAgo = 3, amountPaid = 7900) {
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId,
      courseId: base.course.id,
      amountPaid,
      createdAt: daysBefore(daysAgo),
    })
    .returning()
    .get();
  db.insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
  return purchase;
}

function buySeats(userId: number, seats: number, daysAgo = 3) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      createdAt: daysBefore(daysAgo),
    })
    .returning()
    .get();
  const seatRows = Array.from({ length: seats }, (_, i) =>
    db
      .insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code: `SEAT-${purchase.id}-${i}`,
        purchaseId: purchase.id,
      })
      .returning()
      .get()
  );
  return { purchase, seats: seatRows };
}

function claimSeat(seatId: number, userId: number) {
  db.update(schema.coupons)
    .set({ redeemedByUserId: userId, redeemedAt: daysBefore(1) })
    .where(eq(schema.coupons.id, seatId))
    .run();
  db.insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
}

function isEnrolled(userId: number) {
  return !!db
    .select()
    .from(schema.enrollments)
    .where(
      and(
        eq(schema.enrollments.userId, userId),
        eq(schema.enrollments.courseId, base.course.id)
      )
    )
    .get();
}

// Raising sends its own Notification. Tests about something else raise with a
// throwaway notifier, so `knock` records only what they are about.
async function raise(purchaseId: number, buyerId: number) {
  const result = await raiseRefundRequest(
    db,
    createNotifier(recordingKnock()),
    purchaseId,
    buyerId,
    "It was not what I expected.",
    NOW
  );
  if (!result.ok) throw new Error(result.error);
  return result.refundRequestId;
}

function getSeat(seatId: number) {
  const seat = db
    .select()
    .from(schema.coupons)
    .where(eq(schema.coupons.id, seatId))
    .get();
  if (!seat) throw new Error("Seat not found");
  return seat;
}

describe("raising a Refund Request", () => {
  it("lets the buyer raise one on an Individual Purchase inside the window", async () => {
    const purchase = buyForSelf(base.user.id);

    const result = await raiseRefundRequest(
      db,
      notifier,
      purchase.id,
      base.user.id,
      "Nope.",
      NOW
    );

    expect(result).toMatchObject({ ok: true, kind: "individual_purchase" });
  });

  it("refuses anyone but the buyer", async () => {
    const purchase = buyForSelf(base.user.id);
    const someoneElse = addLearner("Ben");

    expect(
      checkRefundRequest(db, purchase.id, someoneElse.id, NOW)
    ).toMatchObject({ ok: false, status: 404 });
  });

  it("allows only one Open Refund Request per Purchase", async () => {
    const purchase = buyForSelf(base.user.id);
    await raise(purchase.id, base.user.id);

    expect(
      checkRefundRequest(db, purchase.id, base.user.id, NOW)
    ).toMatchObject({ ok: false, status: 409 });
  });

  it("keeps the fourteenth day open and closes the fifteenth", async () => {
    const onDay14 = buyForSelf(base.user.id, 14);
    const onDay15 = buyForSelf(addLearner("Ben").id, 15);

    expect(checkRefundRequest(db, onDay14.id, onDay14.userId, NOW).ok).toBe(
      true
    );
    expect(
      checkRefundRequest(db, onDay15.id, onDay15.userId, NOW)
    ).toMatchObject({ ok: false, error: "The 14-day window has closed." });
  });

  it("refuses a buyer who has completed half the lessons", async () => {
    const purchase = buyForSelf(base.user.id);
    db.insert(schema.lessonProgress)
      .values(
        lessonIds.slice(0, 2).map((lessonId) => ({
          userId: base.user.id,
          lessonId,
          status: LessonProgressStatus.Completed,
        }))
      )
      .run();

    expect(
      checkRefundRequest(db, purchase.id, base.user.id, NOW)
    ).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses a buyer who has watched two hours", async () => {
    const purchase = buyForSelf(base.user.id);
    db.insert(schema.videoWatchEvents)
      .values([
        {
          userId: base.user.id,
          lessonId: lessonIds[0],
          eventType: "progress",
          positionSeconds: 3600,
        },
        {
          userId: base.user.id,
          lessonId: lessonIds[1],
          eventType: "progress",
          positionSeconds: 3600,
        },
      ])
      .run();

    expect(
      checkRefundRequest(db, purchase.id, base.user.id, NOW)
    ).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses a Team Licence with a Claimed Seat", async () => {
    const teamAdmin = addLearner("Priya");
    const { purchase, seats } = buySeats(teamAdmin.id, 3);
    claimSeat(seats[0].id, addLearner("Ben").id);

    expect(
      checkRefundRequest(db, purchase.id, teamAdmin.id, NOW)
    ).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});

describe("the refund offer on the course page", () => {
  it("offers the newest Individual Purchase, not a newer Team Licence", async () => {
    const individual = buyForSelf(base.user.id, 3);
    buySeats(base.user.id, 5, 1);

    expect(getRefundOffer(db, base.user.id, base.course.id, NOW)).toMatchObject(
      {
        purchaseId: individual.id,
        amount: 7900,
      }
    );
  });

  it("offers nothing once the purchase has been refunded", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);
    await approveRefundRequest(db, notifier, id, platformAdmin.id, null, NOW);

    expect(getRefundOffer(db, base.user.id, base.course.id, NOW)).toBeNull();
  });
});

describe("approving a Refund Request", () => {
  it("removes the buyer's Enrollment but keeps their progress", async () => {
    const purchase = buyForSelf(base.user.id);
    db.insert(schema.lessonProgress)
      .values({
        userId: base.user.id,
        lessonId: lessonIds[0],
        status: LessonProgressStatus.Completed,
      })
      .run();
    const id = await raise(purchase.id, base.user.id);

    const result = await approveRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      null,
      NOW
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(base.user.id)).toBe(false);
    expect(
      db
        .select()
        .from(schema.lessonProgress)
        .where(eq(schema.lessonProgress.userId, base.user.id))
        .all()
    ).toHaveLength(1);

    const refundRequest = db
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.id, id))
      .get();
    expect(refundRequest).toMatchObject({
      status: RefundStatus.Approved,
      amountRefunded: 7900,
      resolvedByUserId: platformAdmin.id,
    });
  });

  it("keeps the buyer's Enrollment if they also hold a Claimed Seat for the course", async () => {
    const priya = addLearner("Priya");
    const { seats } = buySeats(priya.id, 2);
    // Liam claims a Seat first, so his Enrollment came from it.
    claimSeat(seats[0].id, base.user.id);
    const purchase = db
      .insert(schema.purchases)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 7900,
        createdAt: daysBefore(2),
      })
      .returning()
      .get();
    const id = await raise(purchase.id, base.user.id);

    await approveRefundRequest(db, notifier, id, platformAdmin.id, null, NOW);

    expect(isEnrolled(base.user.id)).toBe(true);
  });

  it("makes a Team Licence's Unclaimed Seats unclaimable", async () => {
    const priya = addLearner("Priya");
    const { purchase, seats } = buySeats(priya.id, 2);
    const id = await raise(purchase.id, priya.id);

    const result = await approveRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      null,
      NOW
    );

    expect(result.ok).toBe(true);
    for (const seat of seats) {
      expect(getSeatAvailability(db, getSeat(seat.id))).toBe("refunded");
    }
  });

  it("refuses a Team Licence whose Seat was claimed after the request", async () => {
    const priya = addLearner("Priya");
    const { purchase, seats } = buySeats(priya.id, 2);
    const id = await raise(purchase.id, priya.id);
    // Seats are on hold while Open, but older data can still hold a claim.
    claimSeat(seats[0].id, addLearner("Ben").id);

    expect(
      await approveRefundRequest(db, notifier, id, platformAdmin.id, null, NOW)
    ).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(getSeatAvailability(db, getSeat(seats[1].id))).toBe("on_hold");
  });

  it("lets the first decision win", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);
    await approveRefundRequest(db, notifier, id, platformAdmin.id, null, NOW);

    expect(
      await declineRefundRequest(
        db,
        notifier,
        id,
        platformAdmin.id,
        "Too late.",
        NOW
      )
    ).toMatchObject({
      ok: false,
      status: 409,
      error: "This refund request was already approved.",
    });
  });

  it("emails the buyer that the refund is on its way", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);

    const result = await approveRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      null,
      NOW
    );

    if (!result.ok) throw new Error(result.error);
    expect(result.email.to).toBe("test@example.com");
    expect(result.email.subject).toBe("Refund approved — Test Course");
    expect(result.email.body).toContain("$79.00");
  });
});

describe("declining a Refund Request", () => {
  it("needs a note", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);

    expect(
      await declineRefundRequest(db, notifier, id, platformAdmin.id, "  ", NOW)
    ).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("keeps the buyer's Enrollment and lets them raise a new Refund Request", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);

    const result = await declineRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      "You finished the course.",
      NOW
    );

    if (!result.ok) throw new Error(result.error);
    expect(result.email.body).toContain("You finished the course.");
    expect(isEnrolled(base.user.id)).toBe(true);
    expect(checkRefundRequest(db, purchase.id, base.user.id, NOW).ok).toBe(
      true
    );
  });

  it("frees a Team Licence's Seats again", async () => {
    const priya = addLearner("Priya");
    const { purchase, seats } = buySeats(priya.id, 1);
    const id = await raise(purchase.id, priya.id);
    expect(getSeatAvailability(db, getSeat(seats[0].id))).toBe("on_hold");

    await declineRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      "Seats are in use.",
      NOW
    );

    expect(getSeatAvailability(db, getSeat(seats[0].id))).toBe("available");
  });
});

describe("listing Refund Requests", () => {
  it("shows a Platform Admin live figures and the rules a request breaks", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);
    // Since raising the request, the buyer has finished half the course.
    db.insert(schema.lessonProgress)
      .values(
        lessonIds.slice(0, 2).map((lessonId) => ({
          userId: base.user.id,
          lessonId,
          status: LessonProgressStatus.Completed,
        }))
      )
      .run();

    const [row] = listRefundRequestsForReview(db, RefundStatus.Open, NOW);

    expect(row).toMatchObject({
      id,
      buyerName: "Test User",
      daysSincePurchase: 3,
      figures: {
        kind: "individual_purchase",
        lessonsCompleted: 2,
        lessonCount: 4,
      },
      ruleBreaks: ["completed_too_much"],
      canApprove: true,
    });
  });

  it("shows a Team Licence's Seats instead of the buyer's progress", async () => {
    const priya = addLearner("Priya");
    const { purchase } = buySeats(priya.id, 3);
    await raise(purchase.id, priya.id);

    const [row] = listRefundRequestsForReview(db, RefundStatus.Open, NOW);

    expect(row.figures).toEqual({
      kind: "team_licence",
      seatCount: 3,
      claimedSeatCount: 0,
    });
  });

  it("lists only the requested status, oldest first", async () => {
    const first = buyForSelf(base.user.id);
    const ben = addLearner("Ben");
    const second = buyForSelf(ben.id);
    const firstId = await raise(first.id, base.user.id);
    const secondId = await raiseRefundRequest(
      db,
      notifier,
      second.id,
      ben.id,
      "Changed my mind.",
      new Date(NOW.getTime() + 60_000)
    );
    if (!secondId.ok) throw new Error(secondId.error);

    expect(
      listRefundRequestsForReview(db, RefundStatus.Open, NOW).map((r) => r.id)
    ).toEqual([firstId, secondId.refundRequestId]);

    await approveRefundRequest(
      db,
      notifier,
      firstId,
      platformAdmin.id,
      null,
      NOW
    );

    expect(
      listRefundRequestsForReview(db, RefundStatus.Approved, NOW)
    ).toMatchObject([{ id: firstId, decidedByName: "Pat Admin" }]);
  });

  it("shows a buyer their decided requests with the decline note", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);
    await declineRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      "Past half way.",
      NOW
    );

    expect(listRefundRequestsForBuyer(db, base.user.id)).toMatchObject([
      { id, status: RefundStatus.Declined, decisionNote: "Past half way." },
    ]);
  });

  it("lists a Team Admin's Team Licences and whether each can be refunded", async () => {
    const priya = addLearner("Priya");
    buySeats(priya.id, 2);
    const { seats } = buySeats(priya.id, 2);
    claimSeat(seats[0].id, addLearner("Ben").id);

    expect(listTeamLicences(db, priya.id, NOW)).toMatchObject([
      { seatCount: 2, claimedSeatCount: 1, canRequestRefund: false },
      { seatCount: 2, claimedSeatCount: 0, canRequestRefund: true },
    ]);
  });
});

describe("notifying the buyer of a decision", () => {
  it("sends the buyer one Refund Request approved Notification with the course, Purchase and note", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);

    await approveRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      "Sorry it wasn't a fit.",
      NOW
    );

    expect(knock.triggers).toEqual([
      {
        workflowKey: "refund-request-approved",
        idempotencyKey: `refund-request-${id}-approved`,
        recipients: [
          { id: String(base.user.id), name: "Test User", role: "student" },
        ],
        actor: {
          id: String(platformAdmin.id),
          name: "Pat Admin",
          role: "admin",
        },
        data: {
          url: "/settings#refund-requests",
          quote: "Sorry it wasn't a fit.",
          course_title: "Test Course",
          amount: "$79.00",
          purchase_kind: "Individual Purchase",
        },
      },
    ]);
  });

  it("sends the Team Admin a Refund Request declined Notification for their Team Licence, with the note", async () => {
    const priya = addLearner("Priya");
    const { purchase } = buySeats(priya.id, 2);
    const id = await raise(purchase.id, priya.id);

    await declineRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      "  Seats are booked for next week.  ",
      NOW
    );

    expect(knock.triggers).toMatchObject([
      {
        workflowKey: "refund-request-declined",
        idempotencyKey: `refund-request-${id}-declined`,
        recipients: [{ id: String(priya.id), name: "Priya" }],
        data: {
          quote: "Seats are booked for next week.",
          amount: "$158.00",
          purchase_kind: "Team Licence",
        },
      },
    ]);
  });

  it("builds the same idempotency key when the same decision is run again", async () => {
    async function approveTheFirstRequest() {
      const freshDb = createTestDb();
      const fresh = seedBaseData(freshDb);
      const admin = freshDb
        .insert(schema.users)
        .values({
          name: "Pat Admin",
          email: "pat@example.com",
          role: UserRole.Admin,
        })
        .returning()
        .get();
      const purchase = freshDb
        .insert(schema.purchases)
        .values({
          userId: fresh.user.id,
          courseId: fresh.course.id,
          amountPaid: 7900,
          createdAt: daysBefore(1),
        })
        .returning()
        .get();
      const raised = await raiseRefundRequest(
        freshDb,
        createNotifier(recordingKnock()),
        purchase.id,
        fresh.user.id,
        "No.",
        NOW
      );
      if (!raised.ok) throw new Error(raised.error);
      const freshKnock = recordingKnock();
      await approveRefundRequest(
        freshDb,
        createNotifier(freshKnock),
        raised.refundRequestId,
        admin.id,
        null,
        NOW
      );
      return freshKnock.triggers.map((trigger) => trigger.idempotencyKey);
    }

    const first = await approveTheFirstRequest();
    const second = await approveTheFirstRequest();

    expect(first).toEqual(["refund-request-1-approved"]);
    expect(second).toEqual(first);
  });

  it("leaves the Platform Admins' Open Refund Request Notifications in place when a request is decided", async () => {
    const purchase = buyForSelf(base.user.id);
    const approvedId = await raise(purchase.id, base.user.id);
    const priya = addLearner("Priya");
    const declinedId = await raise(buyForSelf(priya.id).id, priya.id);

    await approveRefundRequest(
      db,
      notifier,
      approvedId,
      platformAdmin.id,
      null,
      NOW
    );
    await declineRefundRequest(
      db,
      notifier,
      declinedId,
      platformAdmin.id,
      "Late.",
      NOW
    );

    expect(knock.archived).toEqual([]);
  });

  it("doesn't tell a Platform Admin about deciding their own Refund Request", async () => {
    const purchase = buyForSelf(platformAdmin.id);
    const id = await raise(purchase.id, platformAdmin.id);

    await approveRefundRequest(db, notifier, id, platformAdmin.id, null, NOW);

    expect(knock.triggers).toEqual([]);
  });

  it("sends nothing when the decision is refused", async () => {
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);
    await approveRefundRequest(db, notifier, id, platformAdmin.id, null, NOW);

    await declineRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      "Late.",
      NOW
    );

    expect(knock.triggers.map((trigger) => trigger.workflowKey)).toEqual([
      "refund-request-approved",
    ]);
  });

  it("still saves the decision and succeeds when Knock fails, and logs the error", async () => {
    const logged: string[] = [];
    const failingNotifier = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });
    const purchase = buyForSelf(base.user.id);
    const id = await raise(purchase.id, base.user.id);

    const result = await declineRefundRequest(
      db,
      failingNotifier,
      id,
      platformAdmin.id,
      "You finished it.",
      NOW
    );

    expect(result.ok).toBe(true);
    expect(listRefundRequestsForBuyer(db, base.user.id)).toMatchObject([
      { id, status: RefundStatus.Declined },
    ]);
    expect(logged).toEqual([
      `Knock: could not send refund-request-declined (refund-request-${id}-declined)`,
    ]);
  });
});

describe("notifying Platform Admins of a new Open Refund Request", () => {
  function addPlatformAdmin(name: string) {
    return db
      .insert(schema.users)
      .values({
        name,
        email: `${name.toLowerCase()}@example.com`,
        role: UserRole.Admin,
      })
      .returning()
      .get();
  }

  it("sends one Open Refund Request Notification to every Platform Admin, saying who asked, the course, the amount and why", async () => {
    const sam = addPlatformAdmin("Sam");
    const purchase = buyForSelf(base.user.id);

    const result = await raiseRefundRequest(
      db,
      notifier,
      purchase.id,
      base.user.id,
      "It was not what I expected.",
      NOW
    );
    if (!result.ok) throw new Error(result.error);

    expect(knock.triggers).toEqual([
      {
        workflowKey: "refund-request-opened",
        idempotencyKey: `refund-request-${result.refundRequestId}-opened`,
        recipients: [
          { id: String(platformAdmin.id), name: "Pat Admin", role: "admin" },
          { id: String(sam.id), name: "Sam", role: "admin" },
        ],
        actor: { id: String(base.user.id), name: "Test User", role: "student" },
        data: {
          url: "/admin/refunds",
          quote: "It was not what I expected.",
          buyer_name: "Test User",
          course_title: "Test Course",
          amount: "$79.00",
          purchase_kind: "Individual Purchase",
        },
      },
    ]);
  });

  it("tells a Team Licence's Refund Request to Platform Admins as a Team Licence", async () => {
    const priya = addLearner("Priya");
    const { purchase } = buySeats(priya.id, 2);

    await raiseRefundRequest(
      db,
      notifier,
      purchase.id,
      priya.id,
      "Wrong team.",
      NOW
    );

    expect(knock.triggers).toMatchObject([
      {
        workflowKey: "refund-request-opened",
        actor: { id: String(priya.id), name: "Priya" },
        data: {
          buyer_name: "Priya",
          amount: "$158.00",
          purchase_kind: "Team Licence",
        },
      },
    ]);
  });

  it("leaves out a Platform Admin who raises one on their own Purchase", async () => {
    const sam = addPlatformAdmin("Sam");
    const purchase = buyForSelf(platformAdmin.id);

    await raiseRefundRequest(
      db,
      notifier,
      purchase.id,
      platformAdmin.id,
      "Bought it by mistake.",
      NOW
    );

    expect(knock.triggers.map((trigger) => trigger.recipients)).toEqual([
      [{ id: String(sam.id), name: "Sam", role: "admin" }],
    ]);
  });

  it("sends nothing when the only Platform Admin raised it", async () => {
    const purchase = buyForSelf(platformAdmin.id);

    await raiseRefundRequest(
      db,
      notifier,
      purchase.id,
      platformAdmin.id,
      "Bought it by mistake.",
      NOW
    );

    expect(knock.triggers).toEqual([]);
  });

  it("sends nothing when the Refund Request is refused", async () => {
    const purchase = buyForSelf(base.user.id, 15);

    const result = await raiseRefundRequest(
      db,
      notifier,
      purchase.id,
      base.user.id,
      "Too late?",
      NOW
    );

    expect(result.ok).toBe(false);
    expect(knock.triggers).toEqual([]);
  });

  it("builds the same idempotency key when the same Refund Request is raised again", async () => {
    async function raiseTheFirstRequest() {
      const freshDb = createTestDb();
      const fresh = seedBaseData(freshDb);
      freshDb
        .insert(schema.users)
        .values({
          name: "Pat Admin",
          email: "pat@example.com",
          role: UserRole.Admin,
        })
        .run();
      const purchase = freshDb
        .insert(schema.purchases)
        .values({
          userId: fresh.user.id,
          courseId: fresh.course.id,
          amountPaid: 7900,
          createdAt: daysBefore(1),
        })
        .returning()
        .get();
      const freshKnock = recordingKnock();
      await raiseRefundRequest(
        freshDb,
        createNotifier(freshKnock),
        purchase.id,
        fresh.user.id,
        "No.",
        NOW
      );
      return freshKnock.triggers.map((trigger) => trigger.idempotencyKey);
    }

    const first = await raiseTheFirstRequest();
    const second = await raiseTheFirstRequest();

    expect(first).toEqual(["refund-request-1-opened"]);
    expect(second).toEqual(first);
  });

  it("still saves the Refund Request and succeeds when Knock fails, and logs the error", async () => {
    const logged: string[] = [];
    const failingNotifier = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });
    const purchase = buyForSelf(base.user.id);

    const result = await raiseRefundRequest(
      db,
      failingNotifier,
      purchase.id,
      base.user.id,
      "It was not what I expected.",
      NOW
    );

    expect(result).toMatchObject({ ok: true, kind: "individual_purchase" });
    expect(listRefundRequestsForBuyer(db, base.user.id)).toMatchObject([
      { status: RefundStatus.Open, reason: "It was not what I expected." },
    ]);
    expect(logged).toEqual([
      "Knock: could not send refund-request-opened (refund-request-1-opened)",
    ]);
  });
});
