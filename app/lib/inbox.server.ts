import { data } from "react-router";
import { and, eq } from "drizzle-orm";
import { TeamMemberRole, UserRole, teamMembers, users } from "~/db/schema";
import type { Db } from "~/lib/refunds.server";
import {
  INBOX_FILTERS,
  PreferenceCategory,
  type InboxFilter,
} from "~/lib/notifications";

// ─── Inbox access ───
// Who may open the Inbox, and which kinds of Notification it offers to filter
// by. See GLOSSARY.md. Takes the database first, so tests can hand in an
// in-memory one.

type User = typeof users.$inferSelect;

function getUser(db: Db, userId: number | null) {
  if (!userId) return undefined;
  return db.select().from(users).where(eq(users.id, userId)).get();
}

function isTeamAdmin(db: Db, userId: number) {
  return !!db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();
}

/** The kinds of Notification each role can receive (spec #25). */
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

/** A Team Admin bought a Team Licence: they hear about its Seats and refunds. */
const TEAM_ADMIN_CATEGORIES: PreferenceCategory[] = [
  PreferenceCategory.ClaimedSeat,
  PreferenceCategory.RefundRequestDecisions,
];

function canUseInbox(user: User, teamAdmin: boolean) {
  return (
    teamAdmin ||
    user.role === UserRole.Instructor ||
    user.role === UserRole.Admin
  );
}

/** Whether "Open inbox" belongs in this person's bell. */
export function canOpenInbox(db: Db, userId: number | null): boolean {
  const user = getUser(db, userId);
  return !!user && canUseInbox(user, isTeamAdmin(db, user.id));
}

/**
 * Throws 401 with nobody selected, 403 for anyone the Inbox isn't for.
 * Returns the person and the filter chips for the kinds they can receive.
 */
export function requireInbox(
  db: Db,
  userId: number | null
): { user: User; filters: InboxFilter[] } {
  const user = getUser(db, userId);
  if (!user) {
    throw data("Select a user from the DevUI panel.", { status: 401 });
  }

  const teamAdmin = isTeamAdmin(db, user.id);
  if (!canUseInbox(user, teamAdmin)) {
    throw data(
      "The Inbox is for Instructors, Platform Admins and Team Admins.",
      { status: 403 }
    );
  }

  const receivable = new Set([
    ...ROLE_CATEGORIES[user.role],
    ...(teamAdmin ? TEAM_ADMIN_CATEGORIES : []),
  ]);
  const filters = INBOX_FILTERS.filter((filter) =>
    filter.categories.some((category) => receivable.has(category))
  );

  return { user, filters };
}
