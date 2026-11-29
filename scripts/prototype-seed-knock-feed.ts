// PROTOTYPE, wipe me. Seeds Knock (Development) feeds with catalogue
// Notifications for the Notification Feed prototype (wayfinder #21).
// Run: npx tsx --env-file=.env scripts/prototype-seed-knock-feed.ts [--reset]

const API = "https://api.knock.app/v1";
const key = process.env.KNOCK_API_KEY!;
const channel = process.env.KNOCK_FEED_CHANNEL_ID!;
const headers = {
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
};

type Seed = {
  kind: string;
  actor: string;
  course: string;
  body: string;
  snippet?: string;
  url: string;
  state?: "unseen" | "seen" | "read";
};

const ts = "/courses/introduction-to-typescript";
const seeds: Record<string, { name: string; items: Seed[] }> = {
  // Platform Admin
  "1": {
    name: "Alex Rivera",
    items: [
      { kind: "refund_request_opened", actor: "James Park", course: "Building REST APIs with Node.js", body: "**James Park** asked for a refund of **$49** on *Building REST APIs with Node.js*", snippet: "The course moved too fast for me.", url: "/admin/refunds", state: "read" },
      { kind: "refund_request_opened", actor: "Olivia Martinez", course: "Design Systems with Tailwind", body: "**Olivia Martinez** asked for a refund of **$79** on *Design Systems with Tailwind*", snippet: "Bought the wrong course by mistake.", url: "/admin/refunds", state: "seen" },
      { kind: "refund_request_opened", actor: "Liam Thompson", course: "Introduction to TypeScript", body: "**Liam Thompson** asked for a refund of **$39** on *Introduction to TypeScript*", snippet: "Videos won't play on my work laptop.", url: "/admin/refunds" },
    ],
  },
  // Instructor
  "2": {
    name: "Sarah Chen",
    items: [
      { kind: "enrollment", actor: "Sophia Davis", course: "Introduction to TypeScript", body: "**Sophia Davis** enrolled in *Introduction to TypeScript*", url: "/instructor/1/students", state: "read" },
      { kind: "discussion_question", actor: "Emma Wilson", course: "Introduction to TypeScript", body: "**Emma Wilson** asked a question on *Primitive Types*", snippet: "Why does `typeof null` return \"object\"?", url: `${ts}/lessons/4`, state: "seen" },
      { kind: "discussion_question", actor: "James Park", course: "Introduction to TypeScript", body: "**James Park** asked a question on *Your First TypeScript Program*", snippet: "tsc says it can't find my file, what am I missing?", url: `${ts}/lessons/3` },
      { kind: "enrollment", actor: "Ava Nakamura", course: "Design Systems with Tailwind", body: "**Ava Nakamura** enrolled in *Design Systems with Tailwind*", url: "/instructor/3/students" },
    ],
  },
  // Student
  "5": {
    name: "Emma Wilson",
    items: [
      { kind: "refund_request_approved", actor: "Alex Rivera", course: "Practical Data Visualisation", body: "Your refund for *Practical Data Visualisation* was **approved**", snippet: "Sorry it wasn't a fit, refunded in full.", url: "/dashboard", state: "read" },
      { kind: "discussion_reply", actor: "Sarah Chen", course: "Introduction to TypeScript", body: "**Sarah Chen** replied to your question on *Primitive Types*", snippet: "Great question! It's a historical bug from the first JavaScript engine…", url: `${ts}/lessons/4` },
      { kind: "discussion_reply", actor: "James Park", course: "Introduction to TypeScript", body: "**James Park** replied to your question on *Primitive Types*", snippet: "I wondered the same thing, thanks for asking.", url: `${ts}/lessons/4` },
    ],
  },
  // Team Admin
  "10": {
    name: "Bossy McBossface",
    items: [
      { kind: "refund_request_declined", actor: "Alex Rivera", course: "Shipping with Docker and Kubernetes", body: "Your refund for *Shipping with Docker and Kubernetes* was **declined**. You can ask again.", snippet: "Team Licences are refundable within 14 days.", url: "/team", state: "read" },
      { kind: "seat_claimed", actor: "Noah Blackwood", course: "Introduction to TypeScript", body: "**Noah Blackwood** claimed a Seat on *Introduction to TypeScript*. **3 Seats** left.", url: "/team", state: "seen" },
      { kind: "seat_claimed", actor: "Isla Fernandes", course: "Introduction to TypeScript", body: "**Isla Fernandes** claimed a Seat on *Introduction to TypeScript*. **2 Seats** left.", url: "/team" },
    ],
  },
};

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok && res.status !== 404) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  for (const [id, { name, items }] of Object.entries(seeds)) {
    if (process.argv.includes("--reset")) await api("DELETE", `/users/${id}`);
    for (const item of items) {
      await api("POST", "/workflows/prototype-feed/trigger", {
        recipients: [{ id, name }],
        data: item,
      });
      await sleep(1200); // keep inserted_at in seed order
    }
  }
  await sleep(4000);
  for (const [id, { items }] of Object.entries(seeds)) {
    const feed = await api("GET", `/users/${id}/feeds/${channel}?page_size=50`);
    for (const entry of feed.entries) {
      const seed = items.find((i) => i.body === entry.data.body);
      if (seed?.state === "seen" || seed?.state === "read") await api("PUT", `/messages/${entry.id}/seen`);
      if (seed?.state === "read") await api("PUT", `/messages/${entry.id}/read`);
    }
    const after = await api("GET", `/users/${id}/feeds/${channel}`);
    console.log(id, seeds[id].name, after.meta);
  }
}

main();
