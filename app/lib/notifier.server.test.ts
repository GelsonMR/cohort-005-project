import { describe, it, expect } from "vitest";
import { generateKeyPairSync } from "crypto";
import { UserRole } from "~/db/schema";
import { recordingKnock } from "~/test/recording-knock";
import { createNotifier, type KnockClient } from "./notifier.server";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const signingKey = privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();

const configured = {
  signingKey,
  publicApiKey: "pk_test",
  feedChannelId: "feed-channel",
};

const sam = { id: 7, name: "Sam", role: UserRole.Student };

/** Lets work the Notifier started without waiting on finish. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("issuing a person's Feed access", () => {
  it("gives the browser a signed token for that person's own Feed", async () => {
    const notifier = createNotifier(recordingKnock(), configured);

    const access = await notifier.issueFeedAccess(sam);

    expect(access).toMatchObject({
      userId: "7",
      publicApiKey: "pk_test",
      feedChannelId: "feed-channel",
    });
    expect(access?.userToken.split(".")).toHaveLength(3);
  });

  it("sends the person's current details to Knock", async () => {
    const knock = recordingKnock();
    const notifier = createNotifier(knock, configured);

    await notifier.issueFeedAccess(sam);
    await settle();

    expect(knock.identified).toEqual([
      { id: "7", name: "Sam", role: UserRole.Student },
    ]);
  });

  it("doesn't wait for Knock before handing out the token", async () => {
    const stalled: KnockClient = {
      ...recordingKnock(),
      identify: () => new Promise<void>(() => {}),
    };
    const notifier = createNotifier(stalled, configured);

    const access = await notifier.issueFeedAccess(sam);

    expect(access?.userId).toBe("7");
  });

  it("still issues the token, and logs, when Knock fails", async () => {
    const logged: string[] = [];
    const notifier = createNotifier(recordingKnock({ fail: true }), {
      ...configured,
      log: (message) => logged.push(message),
    });

    const access = await notifier.issueFeedAccess(sam);
    await settle();

    expect(access?.userId).toBe("7");
    expect(logged).toEqual(["Knock: could not update user 7"]);
  });

  it("issues nothing, and tells Knock nothing, when Knock isn't configured", async () => {
    const knock = recordingKnock();
    const notifier = createNotifier(knock);

    const access = await notifier.issueFeedAccess(sam);
    await settle();

    expect(access).toBeNull();
    expect(knock.identified).toEqual([]);
  });
});
