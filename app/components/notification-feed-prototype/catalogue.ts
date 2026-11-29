// PROTOTYPE (wayfinder #21), throwaway. The v1 Notification catalogue (#17):
// who receives each one. Safe to import from browser code.

export type Recipient = { role: string; isTeamAdmin: boolean };

export const CATALOGUE: {
  kind: string;
  label: string;
  recipient: string;
  canReceive: (r: Recipient) => boolean;
}[] = [
  { kind: "refund_request_approved", label: "Refund Request approved", recipient: "the buyer", canReceive: (r) => r.role === "student" },
  { kind: "refund_request_declined", label: "Refund Request declined", recipient: "the buyer", canReceive: (r) => r.role === "student" },
  { kind: "refund_request_opened", label: "New Refund Request", recipient: "every Platform Admin", canReceive: (r) => r.role === "admin" },
  { kind: "seat_claimed", label: "Seat claimed", recipient: "the Team Admin", canReceive: (r) => r.isTeamAdmin },
  { kind: "enrollment", label: "New Enrollment", recipient: "the course's Instructor", canReceive: (r) => r.role === "instructor" },
  { kind: "discussion_question", label: "New Discussion Question", recipient: "the course's Instructor", canReceive: (r) => r.role === "instructor" },
  { kind: "discussion_reply", label: "Discussion Reply", recipient: "the question's author", canReceive: (r) => r.role !== "instructor" },
];

export function receivableBy(r: Recipient) {
  return CATALOGUE.filter((n) => n.canReceive(r));
}
