// PROTOTYPE (wayfinder #21), throwaway. Headless Knock feed: real reads
// against the Development environment, using the user token signed server-side.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import type { KnockFeedConfig } from "~/lib/notification-feed-prototype.server";

const API = "https://api.knock.app/v1";

export type FeedItem = {
  id: string;
  inserted_at: string;
  seen_at: string | null;
  read_at: string | null;
  archived_at: string | null;
  data: {
    kind: string;
    actor: string;
    course: string;
    body: string;
    snippet?: string;
    url: string;
  };
};

export type FeedMeta = { total_count: number; unread_count: number; unseen_count: number };

export type Feed = {
  items: FeedItem[];
  meta: FeedMeta;
  lastAction: string;
  loading: boolean;
  markSeen: (ids: string[]) => Promise<void>;
  markRead: (ids: string[]) => Promise<void>;
  markUnread: (ids: string[]) => Promise<void>;
  archive: (ids: string[]) => Promise<void>;
  refresh: () => Promise<void>;
};

const empty: FeedMeta = { total_count: 0, unread_count: 0, unseen_count: 0 };
const FeedContext = createContext<Feed | null>(null);

export function useFeed() {
  return useContext(FeedContext);
}

export function FeedProvider({
  config,
  children,
}: {
  config: KnockFeedConfig | null;
  children: React.ReactNode;
}) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [meta, setMeta] = useState<FeedMeta>(empty);
  const [lastAction, setLastAction] = useState("loaded");
  const [loading, setLoading] = useState(true);
  // Ids already shown, so only Notifications that arrive after the first load toast.
  const known = useRef<Set<string> | null>(null);
  const navigate = useNavigate();

  const headers = config
    ? {
        Authorization: `Bearer ${config.publicKey}`,
        "X-Knock-User-Token": config.userToken,
        "Content-Type": "application/json",
      }
    : undefined;

  const refresh = useCallback(async () => {
    if (!config || !headers) return;
    const res = await fetch(
      `${API}/users/${config.userId}/feeds/${config.channelId}?page_size=50`,
      { headers }
    );
    const json = await res.json();
    const entries: FeedItem[] = json.entries ?? [];
    if (known.current) {
      for (const e of entries) {
        if (known.current.has(e.id) || e.seen_at) continue;
        toast(<Body text={e.data.body} />, {
          description: e.data.snippet,
          action: { label: "Open", onClick: () => navigate(e.data.url) },
        });
      }
    }
    known.current = new Set(entries.map((e) => e.id));
    setItems(entries);
    setMeta(json.meta ?? empty);
    setLoading(false);
  }, [config?.userId, config?.userToken]);

  useEffect(() => {
    known.current = null; // new user: don't toast their existing feed
    setItems([]);
    setMeta(empty);
    setLoading(true);
    refresh();
    // Polls every 3s. Knock also offers a real-time socket; not prototyped here.
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const batch = (status: string) => async (ids: string[]) => {
    if (!headers || ids.length === 0) return;
    await fetch(`${API}/messages/batch/${status}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message_ids: ids }),
    });
    setLastAction(`${status} ×${ids.length}`);
    await refresh();
  };

  const value: Feed = {
    items: items.filter((i) => !i.archived_at),
    meta,
    lastAction,
    loading,
    markSeen: batch("seen"),
    markRead: batch("read"),
    markUnread: batch("unread"),
    archive: batch("archived"),
    refresh,
  };

  return <FeedContext.Provider value={value}>{children}</FeedContext.Provider>;
}

export function timeAgo(iso: string) {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// Minimal markdown for the seeded bodies: **bold** and *italic*.
export function Body({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") ? (
          <strong key={i} className="font-semibold">{p.slice(2, -2)}</strong>
        ) : p.startsWith("*") ? (
          <em key={i}>{p.slice(1, -1)}</em>
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </>
  );
}

export const kindLabel: Record<string, string> = {
  refund_request_opened: "Refund Request",
  refund_request_approved: "Refund",
  refund_request_declined: "Refund",
  seat_claimed: "Seat",
  enrollment: "Enrollment",
  discussion_question: "Discussion",
  discussion_reply: "Discussion",
};
