import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { TeamMemberRole, UserRole } from "~/db/schema";
import { canOpenInbox, requireInbox } from "./inbox.server";
import { buyIndividualPurchase, buyTeamLicence } from "./purchases.server";
import { approveRefundRequest, raiseRefundRequest } from "./refunds.server";
import { createNotifier } from "./notifier.server";
import { recordingKnock } from "~/test/recording-knock";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

function addUser(name: string, role: UserRole) {
  return db
    .insert(schema.users)
    .values({ name, email: `${name.toLowerCase()}@example.com`, role })
    .returning()
    .get();
}

function notifier() {
  return createNotifier(recordingKnock());
}

async function refund(purchaseId: number) {
  const admin = addUser("Pat", UserRole.Admin);
  const raised = await raiseRefundRequest(
    db,
    notifier(),
    purchaseId,
    base.user.id,
    "No.",
    new Date()
  );
  if (!raised.ok) throw new Error(raised.error);
  await approveRefundRequest(
    db,
    notifier(),
    raised.refundRequestId,
    admin.id,
    null,
    new Date()
  );
}

/** The status and message of the response a loader would fail with. */
function rejection(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (
      error instanceof Object &&
      "data" in error &&
      "init" in error &&
      error.init instanceof Object &&
      "status" in error.init
    ) {
      return { status: error.init.status, message: error.data };
    }
    throw error;
  }
  throw new Error("Expected it to throw");
}

function chipLabels(userId: number) {
  return requireInbox(db, userId).filters.map((filter) => filter.label);
}

describe("who may open the Inbox", () => {
  it("asks for a DevUI user when nobody is selected", () => {
    expect(rejection(() => requireInbox(db, null))).toEqual({
      status: 401,
      message: "Select a user from the DevUI panel.",
    });
  });

  it("asks for a DevUI user when the selected user no longer exists", () => {
    expect(rejection(() => requireInbox(db, 9999)).status).toBe(401);
  });

  it("turns away a Student who isn't a Team Admin, saying who it's for", () => {
    expect(rejection(() => requireInbox(db, base.user.id))).toEqual({
      status: 403,
      message: "The Inbox is for Instructors, Platform Admins and Team Admins.",
    });
  });

  it("lets an Instructor in", () => {
    expect(requireInbox(db, base.instructor.id).user.id).toBe(
      base.instructor.id
    );
  });

  it("lets a Platform Admin in", () => {
    const admin = addUser("Pat", UserRole.Admin);

    expect(requireInbox(db, admin.id).user.id).toBe(admin.id);
  });

  it("lets a Team Admin in", () => {
    buyTeamLicence(db, base.user.id, base.course.id, 15800, "US", 2);

    expect(requireInbox(db, base.user.id).user.id).toBe(base.user.id);
  });

  it("still lets a Team Admin in once their only Team Licence was refunded", async () => {
    const { purchase } = buyTeamLicence(
      db,
      base.user.id,
      base.course.id,
      15800,
      "US",
      2
    );
    await refund(purchase.id);

    expect(requireInbox(db, base.user.id).user.id).toBe(base.user.id);
  });

  it("turns away a Student whose only Purchase is an Individual Purchase", async () => {
    await buyIndividualPurchase(
      db,
      notifier(),
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(rejection(() => requireInbox(db, base.user.id)).status).toBe(403);
  });

  it("doesn't count team membership without a Team Licence", () => {
    const team = db.insert(schema.teams).values({}).returning().get();
    db.insert(schema.teamMembers)
      .values({
        teamId: team.id,
        userId: base.user.id,
        role: TeamMemberRole.Admin,
      })
      .run();

    expect(rejection(() => requireInbox(db, base.user.id)).status).toBe(403);
  });
});

describe('who sees "Open inbox" in the bell', () => {
  it("shows it to Instructors, Platform Admins and Team Admins", () => {
    const admin = addUser("Pat", UserRole.Admin);
    const teamAdmin = addUser("Tara", UserRole.Student);
    buyTeamLicence(db, teamAdmin.id, base.course.id, 15800, "US", 2);

    expect(canOpenInbox(db, base.instructor.id)).toBe(true);
    expect(canOpenInbox(db, admin.id)).toBe(true);
    expect(canOpenInbox(db, teamAdmin.id)).toBe(true);
  });

  it("hides it from other Students and from nobody", () => {
    expect(canOpenInbox(db, base.user.id)).toBe(false);
    expect(canOpenInbox(db, null)).toBe(false);
  });
});

describe("which filter chips the Inbox offers", () => {
  it("offers an Instructor Enrollments and Discussions", () => {
    expect(chipLabels(base.instructor.id)).toEqual([
      "Enrollments",
      "Discussions",
    ]);
  });

  it("offers a Platform Admin Refund Requests and Discussions", () => {
    const admin = addUser("Pat", UserRole.Admin);

    expect(chipLabels(admin.id)).toEqual(["Refund Requests", "Discussions"]);
  });

  // Seats come from owning a Team Licence that hasn't been refunded (the
  // shared rule in notification-preferences.server.ts), not team membership.
  it("offers a Team Admin Refund Requests, Seats and Discussions", () => {
    buyTeamLicence(db, base.user.id, base.course.id, 15800, "US", 2);

    expect(chipLabels(base.user.id)).toEqual([
      "Refund Requests",
      "Seats",
      "Discussions",
    ]);
  });

  it("adds Seats for an Instructor who is also a Team Admin", () => {
    buyTeamLicence(db, base.instructor.id, base.course.id, 15800, "US", 2);

    expect(chipLabels(base.instructor.id)).toEqual([
      "Refund Requests",
      "Seats",
      "Enrollments",
      "Discussions",
    ]);
  });
});
