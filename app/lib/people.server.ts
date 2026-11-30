import { eq } from "drizzle-orm";
import { users } from "~/db/schema";
import type { Queryable } from "~/db/types";
import type { Person } from "~/lib/notifier.server";

// ─── People ───
// A user as a Person: just what the Notifier needs to know about them.

/** The columns that make a user a Person. Use in any select or join. */
export const personColumns = {
  id: users.id,
  name: users.name,
  role: users.role,
};

/** This user as a Person, or undefined if there is no such user. */
export function findPerson(db: Queryable, userId: number): Person | undefined {
  return db.select(personColumns).from(users).where(eq(users.id, userId)).get();
}
