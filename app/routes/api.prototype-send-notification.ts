// PROTOTYPE (wayfinder #21), throwaway. DevUI "Send test Notification".
// The recipient is always the signed-in DevUI user, taken from the session.
import { data } from "react-router";
import type { Route } from "./+types/api.prototype-send-notification";
import { getCurrentUserId } from "~/lib/session";
import { sendTestNotification } from "~/lib/prototype-test-notification.server";

export async function action({ request }: Route.ActionArgs) {
  const userId = await getCurrentUserId(request);
  if (!userId) throw data("Select a user from the DevUI panel.", { status: 401 });
  const kind = String((await request.formData()).get("kind"));
  return sendTestNotification(userId, kind);
}
