import { and, eq, exists, notExists } from "drizzle-orm";
import {
  coupons,
  purchases,
  refunds,
  RefundStatus,
  UserRole,
  users,
} from "~/db/schema";
import { PreferenceCategory } from "~/lib/notifications";
import type { Notifier } from "~/lib/notifier.server";
import type { Db } from "~/lib/refunds.server";

// ─── Notification Preferences ───
// Which kinds of Notification a person can mute, and muting them. Knock holds
// the choices (and skips a muted kind when it delivers). Which switches a
// person sees is worked out from Cadence's data every time.

export type NotificationSwitch = {
  category: PreferenceCategory;
  enabled: boolean;
};

type Person = typeof users.$inferSelect;

function findPerson(db: Db, userId: number): Person {
  const person = db.select().from(users).where(eq(users.id, userId)).get();
  if (!person) throw new Error(`No user ${userId}`);
  return person;
}

/**
 * Whether this person bought a Team Licence that still stands: one without an
 * Approved Refund Request. An Open Refund Request doesn't count as refunded.
 */
function ownsUnrefundedTeamLicence(db: Db, userId: number): boolean {
  const licence = db
    .select({ id: purchases.id })
    .from(purchases)
    .where(
      and(
        eq(purchases.userId, userId),
        exists(
          db
            .select({ id: coupons.id })
            .from(coupons)
            .where(eq(coupons.purchaseId, purchases.id))
        ),
        notExists(
          db
            .select({ id: refunds.id })
            .from(refunds)
            .where(
              and(
                eq(refunds.purchaseId, purchases.id),
                eq(refunds.status, RefundStatus.Approved)
              )
            )
        )
      )
    )
    .get();
  return licence !== undefined;
}

/** The kinds of Notification this person can get, in the order they're shown. */
function categoriesFor(db: Db, person: Person): PreferenceCategory[] {
  switch (person.role) {
    case UserRole.Instructor:
      return [
        PreferenceCategory.Enrollment,
        PreferenceCategory.DiscussionQuestion,
        PreferenceCategory.DiscussionReply,
      ];
    case UserRole.Admin:
      return [
        PreferenceCategory.OpenRefundRequest,
        PreferenceCategory.DiscussionReply,
      ];
    case UserRole.Student:
      return [
        PreferenceCategory.RefundRequestDecisions,
        ...(ownsUnrefundedTeamLicence(db, person.id)
          ? [PreferenceCategory.ClaimedSeat]
          : []),
        PreferenceCategory.DiscussionReply,
      ];
  }
}

/** One switch per kind of Notification this person can get, and whether it's on. */
export async function listNotificationSwitches(
  db: Db,
  notifier: Notifier,
  userId: number
): Promise<NotificationSwitch[]> {
  const person = findPerson(db, userId);
  const preferences = await notifier.getPreferences(person);
  return categoriesFor(db, person).map((category) => ({
    category,
    enabled: preferences[category],
  }));
}

export type SetPreferenceResult = { ok: true } | { ok: false; error: string };

/** Mutes or unmutes one kind of Notification the person can get. */
export async function setNotificationPreference(
  db: Db,
  notifier: Notifier,
  userId: number,
  category: PreferenceCategory,
  enabled: boolean
): Promise<SetPreferenceResult> {
  const person = findPerson(db, userId);
  if (!categoriesFor(db, person).includes(category)) {
    return { ok: false, error: "You don't get that kind of Notification." };
  }
  const saved = await notifier.setPreference(person, category, enabled);
  return saved
    ? { ok: true }
    : { ok: false, error: "Couldn't save that. Please try again." };
}
