// ─── The Notification catalogue ───
// Every kind of Notification Cadence sends, the Knock workflow that delivers
// it, and the Notification Preference category it is muted by. Safe to import
// from browser code: it names things, it never talks to Knock.
//
// A workflow lives in knock/workflows/<key>/ and is pushed with the Knock CLI.
// A category must exist in Knock's catalogue before a workflow can name it:
// see scripts/knock-preferences.ts.

export const PreferenceCategory = {
  RefundRequestDecisions: "refund-request-decisions",
  OpenRefundRequest: "open-refund-request",
  ClaimedSeat: "claimed-seat",
  Enrollment: "enrollment",
  DiscussionQuestion: "discussion-question",
  DiscussionReply: "discussion-reply",
} as const;

export type PreferenceCategory =
  (typeof PreferenceCategory)[keyof typeof PreferenceCategory];

/**
 * Whether each category is on for someone who has never touched their
 * Notification Preferences. Knock holds one default set for the whole
 * environment; Enrollment is the only kind that starts muted.
 */
export const PREFERENCE_DEFAULTS: Record<PreferenceCategory, boolean> = {
  [PreferenceCategory.RefundRequestDecisions]: true,
  [PreferenceCategory.OpenRefundRequest]: true,
  [PreferenceCategory.ClaimedSeat]: true,
  [PreferenceCategory.Enrollment]: false,
  [PreferenceCategory.DiscussionQuestion]: true,
  [PreferenceCategory.DiscussionReply]: true,
};

/** How each category reads on its switch in Settings. */
export const PREFERENCE_LABELS: Record<
  PreferenceCategory,
  { label: string; description: string }
> = {
  [PreferenceCategory.RefundRequestDecisions]: {
    label: "Refund Request decisions",
    description: "When a Refund Request you raised is approved or declined.",
  },
  [PreferenceCategory.OpenRefundRequest]: {
    label: "Open Refund Requests",
    description: "When a buyer raises a Refund Request for you to decide.",
  },
  [PreferenceCategory.ClaimedSeat]: {
    label: "Claimed Seats",
    description: "When a Student claims a Seat on one of your Team Licences.",
  },
  [PreferenceCategory.Enrollment]: {
    label: "Enrollments",
    description: "When a Student enrolls on one of your courses.",
  },
  [PreferenceCategory.DiscussionQuestion]: {
    label: "Discussion Questions",
    description: "When someone asks a question on one of your lessons.",
  },
  [PreferenceCategory.DiscussionReply]: {
    label: "Discussion Replies",
    description: "When someone replies to a question you asked.",
  },
};

/**
 * A Notification type is the key of the Knock workflow that sends it. Its
 * category is set in that workflow's workflow.json.
 */
export const NotificationType = {
  // Category: refund-request-decisions
  RefundRequestApproved: "refund-request-approved",
  // Category: refund-request-decisions
  RefundRequestDeclined: "refund-request-declined",
  // Category: discussion-question
  DiscussionQuestion: "discussion-question",
  // Category: discussion-reply
  DiscussionReply: "discussion-reply",
  // Category: open-refund-request
  RefundRequestOpened: "refund-request-opened",
  // Category: claimed-seat
  SeatClaimed: "seat-claimed",
  // Category: enrollment (muted by default)
  Enrollment: "enrollment",
} as const;

export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];

/**
 * The Inbox's filter chips, in the order they're shown. A chip matches a
 * Notification by the preference categories its Knock workflow names, so a
 * new Notification type lands under the right chip with no change here. Only
 * a new category needs adding to a chip.
 */
export const INBOX_FILTERS: {
  key: string;
  label: string;
  categories: PreferenceCategory[];
}[] = [
  {
    key: "refund-requests",
    label: "Refund Requests",
    categories: [
      PreferenceCategory.RefundRequestDecisions,
      PreferenceCategory.OpenRefundRequest,
    ],
  },
  {
    key: "seats",
    label: "Seats",
    categories: [PreferenceCategory.ClaimedSeat],
  },
  {
    key: "enrollments",
    label: "Enrollments",
    categories: [PreferenceCategory.Enrollment],
  },
  {
    key: "discussions",
    label: "Discussions",
    categories: [
      PreferenceCategory.DiscussionQuestion,
      PreferenceCategory.DiscussionReply,
    ],
  },
];

export type InboxFilter = (typeof INBOX_FILTERS)[number];

/**
 * Whether "Mark all as read" must ask first. Knock marks every Notification
 * as read, whatever chip is on, so it asks when a chip is on and some unread
 * Notifications sit outside it.
 */
export function markAllNeedsConfirmation({
  filtered,
  unreadEverywhere,
  unreadInFilter,
}: {
  filtered: boolean;
  unreadEverywhere: number;
  unreadInFilter: number;
}): boolean {
  return filtered && unreadEverywhere > unreadInFilter;
}

/**
 * What every Notification carries, whatever its type: where clicking it goes,
 * and an optional one-line quote shown under the message in the bell.
 * Each workflow's template reads its own extra fields.
 */
export type NotificationData = {
  url: string;
  quote?: string | null;
  [field: string]: string | number | null | undefined;
};
