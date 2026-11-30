import { data } from "react-router";

// ─── Forbidden ───
// Every 403 page says the same thing and never hints at who can open it. The
// thrown payload reaches the browser, so it stays generic too.

export const FORBIDDEN_TITLE = "Access denied";
export const FORBIDDEN_MESSAGE = "You don't have access to this page.";

/** The 403 to throw from a loader, an action or an access helper. */
export function forbidden() {
  return data(FORBIDDEN_MESSAGE, { status: 403 });
}
