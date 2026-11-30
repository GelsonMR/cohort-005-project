import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import { and, eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import {
  buyIndividualPurchase,
  buyTeamLicence,
  isEnrolled,
} from "./purchases.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

describe("buyIndividualPurchase", () => {
  it("enrolls the buyer in the course", () => {
    const result = buyIndividualPurchase(
      db,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
  });

  it("refuses a second purchase while the buyer is still enrolled", () => {
    buyIndividualPurchase(db, base.user.id, base.course.id, 7900, "US");

    const result = buyIndividualPurchase(
      db,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(result).toEqual({ ok: false, reason: "already_enrolled" });
    expect(purchaseCount(base.user.id)).toBe(1);
  });

  it("enrolls a Lapsed Student again", () => {
    buyIndividualPurchase(db, base.user.id, base.course.id, 7900, "US");
    db.delete(schema.enrollments)
      .where(
        and(
          eq(schema.enrollments.userId, base.user.id),
          eq(schema.enrollments.courseId, base.course.id)
        )
      )
      .run();

    const result = buyIndividualPurchase(
      db,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
  });
});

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
