import type {
  ArchiveMatch,
  KnockClient,
  KnockTrigger,
  KnockUser,
} from "~/lib/notifier.server";

// A stand-in for Knock that records what Cadence would have sent, so tests
// never call the real Knock. Pass `{ fail: true }` to make every call throw,
// the way Knock does once the SDK has given up retrying.

export type RecordedTrigger = KnockTrigger & {
  workflowKey: string;
  idempotencyKey: string;
};

export type RecordingKnock = KnockClient & {
  triggers: RecordedTrigger[];
  identified: KnockUser[];
  /** The trigger data each archive request matched on, in order. */
  archived: ArchiveMatch[];
};

export function recordingKnock(
  options: { fail?: boolean } = {}
): RecordingKnock {
  const triggers: RecordedTrigger[] = [];
  const identified: KnockUser[] = [];
  const archived: ArchiveMatch[] = [];

  function maybeFail() {
    if (options.fail) throw new Error("Knock is down (recording stand-in)");
  }

  return {
    triggers,
    identified,
    archived,
    async trigger(workflowKey, trigger, idempotencyKey) {
      maybeFail();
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
  };
}
