import Knock, { signUserToken } from "@knocklabs/node";
import type { UserRole } from "~/db/schema";
import {
  PREFERENCE_DEFAULTS,
  PreferenceCategory,
  type NotificationData,
  type NotificationType,
} from "~/lib/notifications";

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
  /**
   * The categories this user has set in their default preference set. A
   * category they never touched may be missing.
   */
  getPreferences(userId: string): Promise<Record<string, boolean>>;
  /** Sets one category in the user's default preference set, keeping the rest. */
  setPreference(
    userId: string,
    category: PreferenceCategory,
    enabled: boolean
  ): Promise<void>;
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
   * own Feed, and tells Knock their current details without waiting for it
   * (a failure is logged). Null when Knock isn't configured.
   */
  issueFeedAccess(person: Person): Promise<FeedAccess | null>;
  /**
   * Archives the Notifications about one Discussion comment, for every
   * recipient. Notifications about its replies are left alone.
   */
  archiveCommentNotifications(commentId: number): Promise<void>;
  /**
   * Whether each kind of Notification is on for this person. Knock skips a
   * muted kind when it delivers. If Knock can't be read, the defaults.
   */
  getPreferences(person: Person): Promise<Record<PreferenceCategory, boolean>>;
  /** Mutes or unmutes one kind for this person. False if Knock failed. */
  setPreference(
    person: Person,
    category: PreferenceCategory,
    enabled: boolean
  ): Promise<boolean>;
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

      // The token is signed here, without Knock. Telling Knock the person's
      // details runs in the background, so a slow or down Knock never holds
      // up the page.
      void client.identify(toKnockUser(person)).catch((error: unknown) => {
        log(`Knock: could not update user ${person.id}`, error);
      });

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

    async getPreferences(person) {
      try {
        const chosen = await client.getPreferences(String(person.id));
        const preferences = { ...PREFERENCE_DEFAULTS };
        for (const category of Object.values(PreferenceCategory)) {
          const value = chosen[category];
          if (typeof value === "boolean") preferences[category] = value;
        }
        return preferences;
      } catch (error) {
        log(`Knock: could not read preferences for user ${person.id}`, error);
        return { ...PREFERENCE_DEFAULTS };
      }
    },

    async setPreference(person, category, enabled) {
      try {
        await client.setPreference(String(person.id), category, enabled);
        return true;
      } catch (error) {
        log(
          `Knock: could not save ${category} preference for user ${person.id}`,
          error
        );
        return false;
      }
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
    async getPreferences(userId) {
      const set = await knock.users.getPreferences(userId, "default");
      // A category can also hold per-channel settings. Cadence only ever
      // writes plain on/off, so anything else is left to the default.
      const categories: Record<string, boolean> = {};
      for (const [category, value] of Object.entries(set.categories ?? {})) {
        if (typeof value === "boolean") categories[category] = value;
      }
      return categories;
    },
    async setPreference(userId, category, enabled) {
      await knock.users.setPreferences(userId, "default", {
        __persistence_strategy__: "merge",
        categories: { [category]: enabled },
      });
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
  async getPreferences() {
    return {};
  },
  async setPreference(userId, category, enabled) {
    console.info(
      `Knock is not configured: skipped setting ${category}=${enabled} for user ${userId}`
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
