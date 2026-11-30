import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import { and, eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import {
  buyIndividualPurchase,
  buyTeamLicence,
  isEnrolled,
} from "./purchases.server";
import { recordingKnock, type RecordingKnock } from "~/test/recording-knock";
import { createNotifier, type Notifier } from "./notifier.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let knock: RecordingKnock;
let notifier: Notifier;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  knock = recordingKnock();
  notifier = createNotifier(knock);
});

describe("buyIndividualPurchase", () => {
  it("enrolls the buyer in the course", async () => {
    const result = await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
  });

  it("refuses a second purchase while the buyer is still enrolled", async () => {
    await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    const result = await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(result).toEqual({ ok: false, reason: "already_enrolled" });
    expect(purchaseCount(base.user.id)).toBe(1);
  });

  it("enrolls a Lapsed Student again", async () => {
    await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );
    db.delete(schema.enrollments)
      .where(
        and(
          eq(schema.enrollments.userId, base.user.id),
          eq(schema.enrollments.courseId, base.course.id)
        )
      )
      .run();

    const result = await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
  });
});

describe("notifying the Instructor of an Individual Purchase", () => {
  it("sends the course's Instructor one Enrollment Notification with the Student and the course", async () => {
    const result = await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    if (!result.ok) throw new Error("purchase refused");
    expect(knock.triggers).toEqual([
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
        actor: { id: String(base.user.id), name: "Test User", role: "student" },
        data: {
          url: `/instructor/${base.course.id}/students`,
          student_name: "Test User",
          course_title: "Test Course",
        },
      },
    ]);
  });

  it("sends another one when a Lapsed Student enrolls again", async () => {
    const first = await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );
    unenroll(base.user.id);

    const second = await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    if (!first.ok || !second.ok) throw new Error("purchase refused");
    expect(knock.triggers.map((t) => t.idempotencyKey)).toEqual([
      `enrollment-${first.enrollment.id}-created`,
      `enrollment-${second.enrollment.id}-created`,
    ]);
  });

  it("sends nothing when the purchase is refused", async () => {
    await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );
    knock.triggers.length = 0;

    await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(knock.triggers).toEqual([]);
  });

  it("keeps the purchase and the Enrollment when Knock fails", async () => {
    const logged: string[] = [];
    const failing = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });

    const result = await buyIndividualPurchase(
      db,
      failing,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    if (!result.ok) throw new Error("purchase refused");
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
    expect(purchaseCount(base.user.id)).toBe(1);
    expect(logged).toEqual([
      `Knock: could not send enrollment (enrollment-${result.enrollment.id}-created)`,
    ]);
  });
});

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

describe("buyTeamLicence", () => {
  it("grants the requested Seats without enrolling the buyer", () => {
    const { seats } = buyTeamLicence(
      db,
      base.user.id,
      base.course.id,
      3 * 7900,
      "US",
      3
    );

    expect(seats).toHaveLength(3);
    expect(new Set(seats.map((seat) => seat.code)).size).toBe(3);
    expect(seats.every((seat) => seat.redeemedByUserId === null)).toBe(true);
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(false);
  });

  it("makes the buyer the Team Admin of one team across Team Licences", () => {
    const first = buyTeamLicence(
      db,
      base.user.id,
      base.course.id,
      7900,
      "US",
      1
    );
    const second = buyTeamLicence(
      db,
      base.user.id,
      base.course.id,
      7900,
      "US",
      1
    );

    expect(second.team.id).toBe(first.team.id);
    const admins = db
      .select()
      .from(schema.teamMembers)
      .where(eq(schema.teamMembers.teamId, first.team.id))
      .all();
    expect(admins).toEqual([
      expect.objectContaining({
        userId: base.user.id,
        role: schema.TeamMemberRole.Admin,
      }),
    ]);
  });
});

function purchaseCount(userId: number) {
  return db
    .select()
    .from(schema.purchases)
    .where(eq(schema.purchases.userId, userId))
    .all().length;
}

describe("an Individual Purchase's idempotency key", () => {
  /** Buys the course in a brand-new database; returns each key sent. */
  async function buyInAFreshWorld() {
    const freshDb = createTestDb();
    const fresh = seedBaseData(freshDb);
    const freshKnock = recordingKnock();

    await buyIndividualPurchase(
      freshDb,
      createNotifier(freshKnock),
      fresh.user.id,
      fresh.course.id,
      7900,
      "US"
    );

    return freshKnock.triggers.map((trigger) => trigger.idempotencyKey);
  }

  it("is the same for Enrollment when the same purchase runs again", async () => {
    const first = await buyInAFreshWorld();
    const second = await buyInAFreshWorld();

    expect(first).toEqual(["enrollment-1-created"]);
    expect(second).toEqual(first);
  });
});
