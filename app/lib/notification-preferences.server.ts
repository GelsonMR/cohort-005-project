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

/** Whoever owns a Team Licence that still stands hears about it, whatever their role. */
const TEAM_LICENCE_CATEGORIES: PreferenceCategory[] = [
  PreferenceCategory.RefundRequestDecisions,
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
  if (ownsUnrefundedTeamLicence(db, person.id)) {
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
  if (!receivableCategories(db, person).includes(category)) {
    return { ok: false, error: "You don't get that kind of Notification." };
  }
  const saved = await notifier.setPreference(person, category, enabled);
  return saved
    ? { ok: true }
    : { ok: false, error: "Couldn't save that. Please try again." };
}
