import type { PreferenceCategory } from "~/lib/notifications";
import type {
  ArchiveMatch,
  KnockClient,
  KnockTrigger,
  KnockUser,
} from "~/lib/notifier.server";

// A stand-in for Knock that records what Cadence would have sent, so tests
// never call the real Knock. Pass `{ fail: true }` to make every call throw,
// the way Knock does once the SDK has given up retrying, or
// `{ failWorkflow: "<key>" }` to make only that workflow's triggers throw.

export type RecordedTrigger = KnockTrigger & {
  workflowKey: string;
  idempotencyKey: string;
};

export type PreferenceWrite = {
  userId: string;
  category: PreferenceCategory;
  enabled: boolean;
};

export type RecordingKnock = KnockClient & {
  triggers: RecordedTrigger[];
  identified: KnockUser[];
  /** The trigger data each archive request matched on, in order. */
  archived: ArchiveMatch[];
  /** Every preference Cadence saved, in order. Reads reflect them. */
  preferenceWrites: PreferenceWrite[];
};

export function recordingKnock(
  options: { fail?: boolean; failWorkflow?: string } = {}
): RecordingKnock {
  const triggers: RecordedTrigger[] = [];
  const identified: KnockUser[] = [];
  const archived: ArchiveMatch[] = [];
  const preferenceWrites: PreferenceWrite[] = [];

  function maybeFail() {
    if (options.fail) throw new Error("Knock is down (recording stand-in)");
  }

  return {
    triggers,
    identified,
    archived,
    preferenceWrites,
    async trigger(workflowKey, trigger, idempotencyKey) {
      maybeFail();
      if (workflowKey === options.failWorkflow) {
        throw new Error(
          `Knock is down for ${workflowKey} (recording stand-in)`
        );
      }
      triggers.push({ workflowKey, idempotencyKey, ...trigger });
    },
    async identify(user) {
      maybeFail();
      identified.push(user);
    },
    async archiveMessages(triggerData) {
      maybeFail();
      archived.push(triggerData);
    },
    async getPreferences(userId) {
      maybeFail();
      const chosen: Record<string, boolean> = {};
      for (const write of preferenceWrites) {
        if (write.userId === userId) chosen[write.category] = write.enabled;
      }
      return chosen;
    },
    async setPreference(userId, category, enabled) {
      maybeFail();
      preferenceWrites.push({ userId, category, enabled });
    },
  };
}
