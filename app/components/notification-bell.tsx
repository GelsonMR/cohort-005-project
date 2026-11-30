import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Popover } from "radix-ui";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import Knock, {
  type Feed,
  type FeedEventPayload,
  type FeedItem,
  type FeedMetadata,
} from "@knocklabs/client";
import { cn } from "~/lib/utils";
import type { FeedAccess } from "~/lib/notifier.server";

// ─── The Notification Feed bell ───
// Reads the current user's Notification Feed straight from Knock with the
// signed user token the app layout issued, and keeps Knock's live connection
// open so new Notifications arrive without a reload. When the DevUI switches
// user, the feed and connection are torn down and started again as them.

type FeedState = {
  items: FeedItem[];
  metadata: FeedMetadata;
  /** Knock's cursor for the next page, or null on the last one. */
  after: string | null;
  /** True until the first page of the current feed has arrived. */
  loading: boolean;
  /** Whose Notifications these are, so another user's never show. */
  ownerId: string | null;
};

const EMPTY: FeedState = {
  items: [],
  metadata: { total_count: 0, unread_count: 0, unseen_count: 0 },
  after: null,
  loading: false,
  ownerId: null,
};

type ItemData = { url?: unknown; quote?: unknown };

export function itemUrl(item: FeedItem): string | null {
  const data: ItemData | null = item.data;
  return typeof data?.url === "string" ? data.url : null;
}

export function itemQuote(item: FeedItem): string | null {
  const data: ItemData | null = item.data;
  return typeof data?.quote === "string" && data.quote.length > 0
    ? data.quote
    : null;
}

/**
 * The message as Knock rendered it: HTML from the workflow's markdown body.
 * (A block's `content` is the template before Liquid ran, so it's no use.)
 */
export function itemMessage(item: FeedItem): string {
  for (const block of item.blocks) {
    if (block.type === "markdown" && block.name === "body")
      return block.rendered;
  }
  return "";
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(
    1,
    Math.round((now - new Date(iso).getTime()) / 1000)
  );
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * Knock does not escape trigger data when it renders a template, so its HTML
 * is never injected. It is parsed in an inert document and rebuilt as text,
 * keeping only bold and italic.
 */
function toReact(nodes: NodeListOf<ChildNode>): ReactNode[] {
  return Array.from(nodes).map((node, index) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (!(node instanceof Element)) return null;

    const children = toReact(node.childNodes);
    const tag = node.tagName.toLowerCase();
    if (tag === "strong" || tag === "b") {
      return (
        <strong key={index} className="font-semibold">
          {children}
        </strong>
      );
    }
    if (tag === "em" || tag === "i") return <em key={index}>{children}</em>;
    return <Fragment key={index}>{children}</Fragment>;
  });
}

export function Message({ html }: { html: string }) {
  if (typeof DOMParser === "undefined") return null;
  const body = new DOMParser().parseFromString(html, "text/html").body;
  return <>{toReact(body.childNodes)}</>;
}

/**
 * The current user's Notification Feed, live. Only one feed on a page should
 * show toasts for new arrivals: the bell's. With `categories`, Knock returns
 * only Notifications whose workflow names any of them (the Inbox's chips).
 */
export function useNotificationFeed(
  access: FeedAccess | null,
  {
    pageSize = 20,
    toasts = true,
    categories,
  }: {
    pageSize?: number;
    toasts?: boolean;
    categories?: readonly string[];
  } = {}
) {
  const [state, setState] = useState<FeedState>(EMPTY);
  const [feed, setFeed] = useState<Feed | null>(null);
  const navigate = useNavigate();
  // The layout signs a fresh token on every navigation. Keep the newest one
  // for when the current one is about to expire, without reconnecting.
  const tokenRef = useRef(access?.userToken);
  tokenRef.current = access?.userToken;

  const userId = access?.userId;
  const publicApiKey = access?.publicApiKey;
  const feedChannelId = access?.feedChannelId;
  const firstToken = access?.userToken;
  // A stable value for the effect, so a new array with the same categories
  // doesn't restart the feed.
  const categoryKey = categories?.join(",") ?? "";

  useEffect(() => {
    if (!userId || !publicApiKey || !feedChannelId || !firstToken) return;

    const knock = new Knock(publicApiKey);
    knock.authenticate(userId, firstToken, {
      // Cadence tells Knock who the user is when it signs the token.
      identificationStrategy: "skip",
      onUserTokenExpiring: async () => tokenRef.current,
    });

    const feed = knock.feeds.initialize(feedChannelId, {
      archived: "exclude",
      page_size: pageSize,
      workflow_categories: categoryKey ? categoryKey.split(",") : undefined,
    });
    setFeed(feed);

    // Until the first page arrives, keep showing what was there (dimmed) for
    // the same user, so changing a chip doesn't flash an empty list. A new
    // user starts from nothing.
    setState((previous) =>
      previous.ownerId === userId
        ? { ...previous, loading: true }
        : { ...EMPTY, ownerId: userId, loading: true }
    );
    let firstPageArrived = false;
    let disposed = false;
    const showStore = () => {
      const next = feed.store.getState();
      setState({
        items: next.items,
        metadata: next.metadata,
        after: next.pageInfo.after,
        loading: false,
        ownerId: userId,
      });
    };

    const unsubscribe = feed.store.subscribe(() => {
      if (firstPageArrived) showStore();
    });

    feed.on("items.received.realtime", ({ items }: FeedEventPayload) => {
      if (!toasts) return;
      for (const item of items) {
        const url = itemUrl(item);
        toast(<Message html={itemMessage(item)} />, {
          description: itemQuote(item) ?? undefined,
          action: url
            ? {
                label: "Open",
                onClick: () => {
                  void feed.markAsRead(item);
                  navigate(url);
                },
              }
            : undefined,
        });
      }
    });

    feed.listenForUpdates();
    // A failed fetch also ends loading, so the empty state can show.
    void feed.fetch().finally(() => {
      if (disposed) return;
      firstPageArrived = true;
      showStore();
    });

    return () => {
      disposed = true;
      unsubscribe();
      feed.dispose();
      knock.teardown();
      setFeed(null);
    };
    // A new user or filter means a new feed. A new token for the same user
    // does not.
  }, [userId, publicApiKey, feedChannelId, pageSize, toasts, categoryKey]);

  // No user, or a different one than these Notifications belong to: show
  // nothing rather than someone else's Feed.
  const current = userId && state.ownerId === userId ? state : EMPTY;
  return { ...current, feed };
}

export function NotificationBell({
  access,
  canOpenInbox = false,
}: {
  access: FeedAccess | null;
  /** Instructors, Platform Admins and Team Admins get "Open inbox". */
  canOpenInbox?: boolean;
}) {
  const { items, metadata, feed, loading } = useNotificationFeed(access);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  if (!access) return null;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next || !feed) return;
    // The Inbox may have changed read state since the bell last fetched.
    void feed.fetch();
    if (metadata.unseen_count > 0) void feed.markAllAsSeen();
  }

  function openItem(item: FeedItem) {
    setOpen(false);
    if (feed && !item.read_at) void feed.markAsRead(item);
    const url = itemUrl(item);
    if (url) navigate(url);
  }

  const unseen = metadata.unseen_count;

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        aria-label={
          unseen > 0 ? `Notifications, ${unseen} new` : "Notifications"
        }
        className="relative ml-auto rounded-md p-1.5 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
      >
        <Bell className="size-4" />
        {unseen > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
            {unseen > 9 ? "9+" : unseen}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={12}
          className="z-50 w-96 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl"
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="text-sm font-semibold">Notifications</span>
            <button
              type="button"
              className="text-xs text-primary hover:underline disabled:opacity-40 disabled:hover:no-underline"
              disabled={!feed || metadata.unread_count === 0}
              onClick={() => feed && void feed.markAllAsRead()}
            >
              Mark all as read
            </button>
          </div>
          <ul className="max-h-[70vh] divide-y overflow-y-auto">
            {!loading && items.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                You're all caught up
              </li>
            )}
            {items.map((item) => {
              const quote = itemQuote(item);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-accent",
                      !item.read_at && "bg-primary/5"
                    )}
                    onClick={() => openItem(item)}
                  >
                    <span
                      aria-label={item.read_at ? undefined : "Unread"}
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        item.read_at ? "bg-transparent" : "bg-primary"
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block leading-snug">
                        <Message html={itemMessage(item)} />
                      </span>
                      {quote && (
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          “{quote}”
                        </span>
                      )}
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {timeAgo(item.inserted_at)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {canOpenInbox && (
            <Link
              to="/inbox"
              onClick={() => setOpen(false)}
              className="block border-t px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-accent"
            >
              Open inbox
            </Link>
          )}
          <Link
            to="/settings#notifications"
            onClick={() => setOpen(false)}
            className="block border-t px-4 py-2.5 text-center text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            Notification settings
          </Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
