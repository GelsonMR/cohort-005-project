// PROTOTYPE (wayfinder #21), throwaway. Sends one catalogue Notification to a
// user through the Knock prototype-feed workflow, filled with a random other
// person and course.
import { and, eq, ne } from "drizzle-orm";
import { db } from "~/db";
import { users, courses, teamMembers, TeamMemberRole } from "~/db/schema";
import { CATALOGUE } from "~/components/notification-feed-prototype/catalogue";
import "./notification-feed-prototype.server"; // loads .env

type Ctx = { actor: string; course: string; slug: string; courseId: number; amount: number };

const catalogue: Record<string, (c: Ctx) => { body: string; snippet?: string; url: string }> = {
  refund_request_approved: (c) => ({
    body: `Your refund for *${c.course}* was **approved**`,
    snippet: "Refunded in full, sorry it wasn't a fit.",
    url: `/courses/${c.slug}`,
  }),
  refund_request_declined: (c) => ({
    body: `Your refund for *${c.course}* was **declined**. You can ask again.`,
    snippet: "Refunds are available within 14 days of purchase.",
    url: `/courses/${c.slug}`,
  }),
  refund_request_opened: (c) => ({
    body: `**${c.actor}** asked for a refund of **$${c.amount}** on *${c.course}*`,
    snippet: "This course wasn't what I expected.",
    url: "/admin/refunds",
  }),
  seat_claimed: (c) => ({
    body: `**${c.actor}** claimed a Seat on *${c.course}*. **${(c.amount % 5) + 1} Seats** left.`,
    url: "/team",
  }),
  enrollment: (c) => ({
    body: `**${c.actor}** enrolled in *${c.course}*`,
    url: `/instructor/${c.courseId}/students`,
  }),
  discussion_question: (c) => ({
    body: `**${c.actor}** asked a question on *${c.course}*`,
    snippet: "Could you explain the second example again? I got lost halfway.",
    url: `/courses/${c.slug}`,
  }),
  discussion_reply: (c) => ({
    body: `**${c.actor}** replied to your question on *${c.course}*`,
    snippet: "Good catch, I ran into the same thing. Restarting the dev server fixed it.",
    url: `/courses/${c.slug}`,
  }),
};


const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export async function sendTestNotification(userId: number, kind: string) {
  const build = catalogue[kind];
  const me = db.select().from(users).where(eq(users.id, userId)).get();
  if (!build || !me) return { ok: false as const, error: "Unknown Notification or user" };
  const isTeamAdmin = !!db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.userId, userId), eq(teamMembers.role, TeamMemberRole.Admin)))
    .get();
  const entry = CATALOGUE.find((n) => n.kind === kind)!;
  if (!entry.canReceive({ role: me.role, isTeamAdmin }))
    return { ok: false as const, error: `${me.name} can't receive "${entry.label}"` };

  const actor = pick(db.select().from(users).where(ne(users.id, userId)).all());
  const course = pick(db.select().from(courses).all());
  const ctx: Ctx = {
    actor: actor.name,
    course: course.title,
    slug: course.slug,
    courseId: course.id,
    amount: 20 + Math.floor(Math.random() * 80),
  };

  const res = await fetch("https://api.knock.app/v1/workflows/prototype-feed/trigger", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.KNOCK_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      recipients: [{ id: String(userId), name: me.name }],
      data: { kind, actor: ctx.actor, course: ctx.course, ...build(ctx) },
    }),
  });
  if (!res.ok) return { ok: false as const, error: `Knock ${res.status}` };
  return { ok: true as const, label: entry.label, to: me.name };
}
