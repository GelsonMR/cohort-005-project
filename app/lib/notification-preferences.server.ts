import { data } from "react-router";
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
import type { Db } from "~/db/types";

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
 * Whether this person made a Purchase that still stands: one without an
 * Approved Refund Request, so they can still ask for a refund on it or are
 * waiting on a decision. An Open Refund Request doesn't count as refunded.
 * With `teamLicence`, only a Team Licence counts.
 */
function ownsUnrefundedPurchase(
  db: Db,
  userId: number,
  { teamLicence = false }: { teamLicence?: boolean } = {}
): boolean {
  const isTeamLicence = exists(
    db
      .select({ id: coupons.id })
      .from(coupons)
      .where(eq(coupons.purchaseId, purchases.id))
  );
  const notRefunded = notExists(
    db
      .select({ id: refunds.id })
      .from(refunds)
      .where(
        and(
          eq(refunds.purchaseId, purchases.id),
          eq(refunds.status, RefundStatus.Approved)
        )
      )
  );
  const purchase = db
    .select({ id: purchases.id })
    .from(purchases)
    .where(
      and(
        eq(purchases.userId, userId),
        notRefunded,
        teamLicence ? isTeamLicence : undefined
      )
    )
    .get();
  return purchase !== undefined;
}

/** The kinds of Notification each role can get (spec #25). */
const ROLE_CATEGORIES: Record<UserRole, PreferenceCategory[]> = {
  [UserRole.Student]: [
    PreferenceCategory.RefundRequestDecisions,
    PreferenceCategory.DiscussionReply,
  ],
  [UserRole.Instructor]: [
    PreferenceCategory.Enrollment,
    PreferenceCategory.DiscussionQuestion,
    PreferenceCategory.DiscussionReply,
  ],
  [UserRole.Admin]: [
    PreferenceCategory.OpenRefundRequest,
    PreferenceCategory.DiscussionReply,
  ],
};

/** Whoever made a Purchase that still stands hears its decisions, whatever their role. */
const PURCHASE_CATEGORIES: PreferenceCategory[] = [
  PreferenceCategory.RefundRequestDecisions,
];

/** Whoever owns a Team Licence that still stands hears about it, whatever their role. */
const TEAM_LICENCE_CATEGORIES: PreferenceCategory[] = [
  PreferenceCategory.ClaimedSeat,
];

/**
 * The kinds of Notification this person can get, in the catalogue's order.
 * The one rule for this: Settings shows a switch for each, and the Inbox a
 * filter chip.
 */
export function receivableCategories(
  db: Db,
  person: Pick<Person, "id" | "role">
): PreferenceCategory[] {
  const receivable = new Set(ROLE_CATEGORIES[person.role]);
  if (ownsUnrefundedPurchase(db, person.id)) {
    for (const category of PURCHASE_CATEGORIES) receivable.add(category);
  }
  if (ownsUnrefundedPurchase(db, person.id, { teamLicence: true })) {
    for (const category of TEAM_LICENCE_CATEGORIES) receivable.add(category);
  }
  return Object.values(PreferenceCategory).filter((category) =>
    receivable.has(category)
  );
}

/** One switch per kind of Notification this person can get, and whether it's on. */
export async function listNotificationSwitches(
  db: Db,
  notifier: Notifier,
  userId: number
): Promise<NotificationSwitch[]> {
  const person = findPerson(db, userId);
  const preferences = await notifier.getPreferences(person);
  return receivableCategories(db, person).map((category) => ({
    category,
    enabled: preferences[category],
  }));
}

/**
 * Mutes or unmutes one kind of Notification the person can get. Throws 403
 * for a kind they don't get. Says whether Knock saved it: when it couldn't,
 * the person stays on Settings and can try again.
 */
export async function setNotificationPreference(
  db: Db,
  notifier: Notifier,
  userId: number,
  category: PreferenceCategory,
  enabled: boolean
): Promise<{ saved: boolean }> {
  const person = findPerson(db, userId);
  if (!receivableCategories(db, person).includes(category)) {
    throw data("You don't get that kind of Notification.", { status: 403 });
  }
  const saved = await notifier.setPreference(person, category, enabled);
  return { saved };
}
