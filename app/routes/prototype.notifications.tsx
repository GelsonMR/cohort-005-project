// PROTOTYPE (wayfinder #21): the Inbox page (variants C and D).
// Only Instructors, Platform Admins and Team Admins may open it. Anyone else
// gets the same 404 page as a wrong link.
import { data } from "react-router";
import { and, eq } from "drizzle-orm";
import type { Route } from "./+types/prototype.notifications";
import { VariantCInboxPage } from "~/components/notification-feed-prototype/variant-c-inbox";
import { getCurrentUserId } from "~/lib/session";
import { db } from "~/db";
import { users, teamMembers, TeamMemberRole } from "~/db/schema";
import { canUseInbox } from "./layout.app";

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  const user = userId
    ? db.select().from(users).where(eq(users.id, userId)).get()
    : undefined;
  const isTeamAdmin = userId
    ? !!db
        .select()
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.userId, userId),
            eq(teamMembers.role, TeamMemberRole.Admin)
          )
        )
        .get()
    : false;
  if (!user)
    throw data("Select a user from the DevUI panel.", { status: 401 });
  if (!canUseInbox(user.role, isTeamAdmin)) throw data(null, { status: 404 });
  return null;
}

export default function PrototypeNotifications() {
  return <VariantCInboxPage />;
}
