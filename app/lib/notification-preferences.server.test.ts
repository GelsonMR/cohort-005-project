import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import { recordingKnock, type RecordingKnock } from "~/test/recording-knock";
import { createNotifier, type Notifier } from "./notifier.server";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { buyIndividualPurchase, buyTeamLicence } from "./purchases.server";
import { approveRefundRequest, raiseRefundRequest } from "./refunds.server";
import {
  listNotificationSwitches,
  setNotificationPreference,
} from "./notification-preferences.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;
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
});

function buySeats() {
  return buyTeamLicence(db, base.user.id, base.course.id, 15800, "US", 2);
}

async function raise(purchaseId: number) {
  const result = await raiseRefundRequest(
    db,
    notifier,
    purchaseId,
    base.user.id,
    "We changed plans.",
    new Date()
  );
  if (!result.ok) throw new Error(result.error);
  return result.refundRequestId;
}

/** The status and message of the response an action would fail with. */
async function rejection(run: Promise<unknown>) {
  try {
    await run;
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

async function categoriesFor(userId: number) {
  const switches = await listNotificationSwitches(db, notifier, userId);
  return switches.map((s) => s.category);
}

describe("which switches a person gets", () => {
  it("gives a Student Refund Request decisions and Discussion Reply", async () => {
    expect(await categoriesFor(base.user.id)).toEqual([
      "refund-request-decisions",
      "discussion-reply",
    ]);
  });

  it("gives an Instructor Enrollment, Discussion Question and Discussion Reply", async () => {
    expect(await categoriesFor(base.instructor.id)).toEqual([
      "enrollment",
      "discussion-question",
      "discussion-reply",
    ]);
  });

  it("gives a Platform Admin Open Refund Request and Discussion Reply", async () => {
    expect(await categoriesFor(platformAdmin.id)).toEqual([
      "open-refund-request",
      "discussion-reply",
    ]);
  });

  it("adds Claimed Seat for a Student who owns a Team Licence", async () => {
    buySeats();

    expect(await categoriesFor(base.user.id)).toEqual([
      "refund-request-decisions",
      "claimed-seat",
      "discussion-reply",
    ]);
  });

  it("doesn't add Claimed Seat for an Individual Purchase", async () => {
    await buyIndividualPurchase(
      db,
      notifier,
      base.user.id,
      base.course.id,
      7900,
      "US"
    );

    expect(await categoriesFor(base.user.id)).not.toContain("claimed-seat");
  });

  it("doesn't add Claimed Seat when the only Team Licence was refunded", async () => {
    const { purchase } = buySeats();
    const id = await raise(purchase.id);
    await approveRefundRequest(
      db,
      notifier,
      id,
      platformAdmin.id,
      null,
      new Date()
    );

    expect(await categoriesFor(base.user.id)).not.toContain("claimed-seat");
  });

  it("still adds Claimed Seat while the Team Licence has an Open Refund Request", async () => {
    const { purchase } = buySeats();
    await raise(purchase.id);

    expect(await categoriesFor(base.user.id)).toContain("claimed-seat");
  });

  it("adds Claimed Seat when one Team Licence was refunded but another wasn't", async () => {
    const { purchase } = buySeats();
    await approveRefundRequest(
      db,
      notifier,
      await raise(purchase.id),
      platformAdmin.id,
      null,
      new Date()
    );
    buySeats();

    expect(await categoriesFor(base.user.id)).toContain("claimed-seat");
  });

  it("adds Refund Request decisions and Claimed Seat for an Instructor who owns a Team Licence", async () => {
    buyTeamLicence(db, base.instructor.id, base.course.id, 15800, "US", 2);

    expect(await categoriesFor(base.instructor.id)).toEqual([
      "refund-request-decisions",
      "claimed-seat",
      "enrollment",
      "discussion-question",
      "discussion-reply",
    ]);
  });
});

describe("Refund Request decisions for buyers of any role", () => {
  it("adds it for an Instructor who bought a course for themselves", async () => {
    await buyIndividualPurchase(
      db,
      notifier,
      base.instructor.id,
      base.course.id,
      7900,
      "US"
    );

    expect(await categoriesFor(base.instructor.id)).toEqual([
      "refund-request-decisions",
      "enrollment",
      "discussion-question",
      "discussion-reply",
    ]);
  });

  it("adds it for a Platform Admin who bought a course for themselves", async () => {
    await buyIndividualPurchase(
      db,
      notifier,
      platformAdmin.id,
      base.course.id,
      7900,
      "US"
    );

    expect(await categoriesFor(platformAdmin.id)).toEqual([
      "refund-request-decisions",
      "open-refund-request",
      "discussion-reply",
    ]);
  });

  it("drops it once that Purchase was refunded", async () => {
    const result = await buyIndividualPurchase(
      db,
      notifier,
      base.instructor.id,
      base.course.id,
      7900,
      "US"
    );
    if (!result.ok) throw new Error(result.reason);
    const raised = await raiseRefundRequest(
      db,
      notifier,
      result.purchase.id,
      base.instructor.id,
      "No.",
      new Date()
    );
    if (!raised.ok) throw new Error(raised.error);
    await approveRefundRequest(
      db,
      notifier,
      raised.refundRequestId,
      platformAdmin.id,
      null,
      new Date()
    );

    expect(await categoriesFor(base.instructor.id)).not.toContain(
      "refund-request-decisions"
    );
  });

  it("keeps it while that Purchase has an Open Refund Request", async () => {
    const result = await buyIndividualPurchase(
      db,
      notifier,
      base.instructor.id,
      base.course.id,
      7900,
      "US"
    );
    if (!result.ok) throw new Error(result.reason);
    const raised = await raiseRefundRequest(
      db,
      notifier,
      result.purchase.id,
      base.instructor.id,
      "No.",
      new Date()
    );
    if (!raised.ok) throw new Error(raised.error);

    expect(await categoriesFor(base.instructor.id)).toContain(
      "refund-request-decisions"
    );
  });
});

describe("whether each switch is on", () => {
  it("starts with everything on except Enrollment", async () => {
    expect(
      await listNotificationSwitches(db, notifier, base.instructor.id)
    ).toEqual([
      { category: "enrollment", enabled: false },
      { category: "discussion-question", enabled: true },
      { category: "discussion-reply", enabled: true },
    ]);
  });

  it("shows what the person chose in Knock", async () => {
    await setNotificationPreference(
      db,
      notifier,
      base.instructor.id,
      "enrollment",
      true
    );
    await setNotificationPreference(
      db,
      notifier,
      base.instructor.id,
      "discussion-reply",
      false
    );

    expect(
      await listNotificationSwitches(db, notifier, base.instructor.id)
    ).toEqual([
      { category: "enrollment", enabled: true },
      { category: "discussion-question", enabled: true },
      { category: "discussion-reply", enabled: false },
    ]);
  });

  it("keeps one person's choices away from another's", async () => {
    await setNotificationPreference(
      db,
      notifier,
      base.user.id,
      "discussion-reply",
      false
    );

    expect(
      await listNotificationSwitches(db, notifier, platformAdmin.id)
    ).toContainEqual({
      category: "discussion-reply",
      enabled: true,
    });
  });

  it("falls back to the defaults, and logs, when Knock can't be read", async () => {
    const logged: string[] = [];
    const failing = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });

    expect(await listNotificationSwitches(db, failing, base.user.id)).toEqual([
      { category: "refund-request-decisions", enabled: true },
      { category: "discussion-reply", enabled: true },
    ]);
    expect(logged).toEqual([
      `Knock: could not read preferences for user ${base.user.id}`,
    ]);
  });
});

describe("flipping a switch", () => {
  it("saves the person's choice for that kind in Knock", async () => {
    await setNotificationPreference(
      db,
      notifier,
      base.user.id,
      "refund-request-decisions",
      false
    );

    expect(knock.preferenceWrites).toEqual([
      {
        userId: String(base.user.id),
        category: "refund-request-decisions",
        enabled: false,
      },
    ]);
  });

  it("refuses a kind the person doesn't get, and doesn't touch Knock", async () => {
    expect(
      await rejection(
        setNotificationPreference(
          db,
          notifier,
          base.user.id,
          "enrollment",
          true
        )
      )
    ).toEqual({
      status: 403,
      message: "You don't get that kind of Notification.",
    });
    expect(knock.preferenceWrites).toEqual([]);
  });

  it("reports it wasn't saved, and logs, when Knock fails", async () => {
    const logged: string[] = [];
    const failing = createNotifier(recordingKnock({ fail: true }), {
      log: (message) => logged.push(message),
    });

    expect(
      await rejection(
        setNotificationPreference(
          db,
          failing,
          base.user.id,
          "discussion-reply",
          false
        )
      )
    ).toEqual({
      status: 503,
      message: "Couldn't save that. Please try again.",
    });
    expect(logged).toEqual([
      `Knock: could not save discussion-reply preference for user ${base.user.id}`,
    ]);
  });
});
