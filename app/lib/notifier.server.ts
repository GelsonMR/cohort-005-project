import Knock, { signUserToken } from "@knocklabs/node";
import type { UserRole } from "~/db/schema";
import type { NotificationData, NotificationType } from "~/lib/notifications";

// ─── The Notifier ───
// The one place in Cadence that talks to Knock. Domain actions take a Notifier
// and call it right after their change is saved.
//
// It talks to Knock through a swappable KnockClient, the same idea as the
// mailer's transport: the real Knock client in the app, and a recording
// stand-in in tests (app/test/recording-knock.ts). Nothing else may import
// @knocklabs/node.
//
// A Knock failure never fails the person's action. The SDK already retries
// twice on network, 429 and 5xx errors; if it still fails, the Notifier logs
// it and returns normally, and that Notification is lost.

/** A Cadence person as Knock knows them. Knock's ids are strings. */
export type KnockUser = { id: string; name: string; role: UserRole };

export type KnockTrigger = {
  recipients: KnockUser[];
  actor: KnockUser;
  data: NotificationData;
};

/** The few Knock calls Cadence makes. */
export interface KnockClient {
  trigger(
    workflowKey: string,
    trigger: KnockTrigger,
    idempotencyKey: string
  ): Promise<void>;
  identify(user: KnockUser): Promise<void>;
  /**
   * Archives every message, for every recipient, whose trigger data contains
   * all of these fields.
   */
  archiveMessages(triggerData: ArchiveMatch): Promise<void>;
}

/** Trigger data fields a message must have to be archived. */
export type ArchiveMatch = Record<string, string | number>;

/** Someone in Cadence's database, with the details Knock is kept up to date with. */
export type Person = { id: number; name: string; role: UserRole };

export type Notification = {
  type: NotificationType;
  /** Each recipient's current details. Knock creates or updates them first. */
  recipients: Person[];
  /** Whoever caused it. They are never told about their own action. */
  actor: Person;
  data: NotificationData;
  /**
   * Built from the thing it is about and what happened to it, for example
   * "refund-request-42-approved". Knock drops a repeat within 24 hours.
   */
  idempotencyKey: string;
};

/** What the browser needs to read its own user's Notification Feed. */
export type FeedAccess = {
  userId: string;
  userToken: string;
  publicApiKey: string;
  feedChannelId: string;
};

export type Notifier = {
  send(notification: Notification): Promise<void>;
  /**
   * Signs a user token for this person, so their browser can read only their
   * own Feed, and tells Knock their current details. Null when Knock isn't
   * configured.
   */
  issueFeedAccess(person: Person): Promise<FeedAccess | null>;
  /**
   * Archives the Notifications about one Discussion comment, for every
   * recipient. Notifications about its replies are left alone.
   */
  archiveCommentNotifications(commentId: number): Promise<void>;
};

export type NotifierConfig = {
  signingKey?: string;
  publicApiKey?: string;
  feedChannelId?: string;
  log?: (message: string, error: unknown) => void;
};

function toKnockUser(person: Person): KnockUser {
  return { id: String(person.id), name: person.name, role: person.role };
}

export function createNotifier(
  client: KnockClient,
  config: NotifierConfig = {}
): Notifier {
  const log = config.log ?? ((message, error) => console.error(message, error));

  return {
    async send(notification) {
      const recipients = notification.recipients.filter(
        (recipient) => recipient.id !== notification.actor.id
      );
      if (recipients.length === 0) return;

      try {
        await client.trigger(
          notification.type,
          {
            recipients: recipients.map(toKnockUser),
            actor: toKnockUser(notification.actor),
            data: notification.data,
          },
          notification.idempotencyKey
        );
      } catch (error) {
        log(
          `Knock: could not send ${notification.type} (${notification.idempotencyKey})`,
          error
        );
      }
    },

    async archiveCommentNotifications(commentId) {
      try {
        await client.archiveMessages({ comment_id: commentId });
      } catch (error) {
        log(
          `Knock: could not archive Notifications about comment ${commentId}`,
          error
        );
      }
    },

    async issueFeedAccess(person) {
      const { signingKey, publicApiKey, feedChannelId } = config;
      if (!signingKey || !publicApiKey || !feedChannelId) return null;

      try {
        await client.identify(toKnockUser(person));
      } catch (error) {
        log(`Knock: could not update user ${person.id}`, error);
      }

      return {
        userId: String(person.id),
        userToken: await signUserToken(String(person.id), {
          signingKey,
          expiresInSeconds: 60 * 60 * 12,
        }),
        publicApiKey,
        feedChannelId,
      };
    },
  };
}

// ─── The real Knock ───

export function knockClient(apiKey: string): KnockClient {
  const knock = new Knock({ apiKey });

  return {
    async trigger(workflowKey, trigger, idempotencyKey) {
      await knock.workflows.trigger(
        workflowKey,
        {
          recipients: trigger.recipients,
          actor: trigger.actor,
          data: trigger.data,
        },
        { idempotencyKey }
      );
    },
    async identify({ id, ...details }) {
      await knock.users.update(id, details);
    },
    async archiveMessages(triggerData) {
      const messageIds: string[] = [];
      for await (const message of knock.messages.list({
        trigger_data: JSON.stringify(triggerData),
        engagement_status: ["unarchived"],
      })) {
        messageIds.push(message.id);
      }
      // Knock's batch endpoints take up to 50 message IDs at a time.
      for (let i = 0; i < messageIds.length; i += 50) {
        await knock.messages.batch.archive({
          message_ids: messageIds.slice(i, i + 50),
        });
      }
    },
  };
}

/** Used when Knock isn't configured (no KNOCK_API_KEY): sends nothing. */
const offlineKnock: KnockClient = {
  async trigger(workflowKey, _trigger, idempotencyKey) {
    console.info(
      `Knock is not configured: skipped ${workflowKey} (${idempotencyKey})`
    );
  },
  async identify() {},
  async archiveMessages(triggerData) {
    console.info(
      `Knock is not configured: skipped archiving ${JSON.stringify(triggerData)}`
    );
  },
};

let appNotifier: Notifier | undefined;

/** The app's Notifier, built from the environment on first use. */
export function getNotifier(): Notifier {
  if (appNotifier) return appNotifier;

  try {
    process.loadEnvFile(".env");
  } catch {
    // No .env file: use whatever the environment already has.
  }

  const {
    KNOCK_API_KEY,
    KNOCK_SIGNING_KEY,
    KNOCK_PUBLIC_API_KEY,
    KNOCK_FEED_CHANNEL_ID,
  } = process.env;

  appNotifier = createNotifier(
    KNOCK_API_KEY ? knockClient(KNOCK_API_KEY) : offlineKnock,
    {
      signingKey: KNOCK_SIGNING_KEY,
      publicApiKey: KNOCK_PUBLIC_API_KEY,
      feedChannelId: KNOCK_FEED_CHANNEL_ID,
    }
  );
  return appNotifier;
}
