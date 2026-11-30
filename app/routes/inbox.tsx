import { useState } from "react";
import {
  isRouteErrorResponse,
  Link,
  useNavigate,
  useRouteLoaderData,
} from "react-router";
import { AlertTriangle, ArrowRight } from "lucide-react";
import type { FeedItem } from "@knocklabs/client";
import type { Route } from "./+types/inbox";
import type { loader as layoutLoader } from "./layout.app";
import { db } from "~/db";
import { getCurrentUserId } from "~/lib/session";
import { requireInbox } from "~/lib/inbox.server";
import { FORBIDDEN_MESSAGE, FORBIDDEN_TITLE } from "~/lib/forbidden";
import { Button } from "~/components/ui/button";
import {
  markAllNeedsConfirmation,
  type InboxFilter,
} from "~/lib/notifications";
import {
  Message,
  itemMessage,
  itemQuote,
  itemUrl,
  timeAgo,
  useNotificationFeed,
} from "~/components/notification-bell";
import { cn } from "~/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";

// ─── The Inbox ───
// Every Notification for an Instructor, Platform Admin or Team Admin, grouped
// by day and filterable by kind. Reached from "Open inbox" in the bell; it has
// no sidebar item. Reads the same Knock feed as the bell, with the token the
// app layout issued.

export function meta() {
  return [{ title: "Inbox — Cadence" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  const { filters } = requireInbox(db, userId);
  return { filters };
}

function matches(item: FeedItem, filter: InboxFilter) {
  const categories: string[] = item.source.categories;
  return filter.categories.some((category) => categories.includes(category));
}

function kindLabel(item: FeedItem, filters: InboxFilter[]) {
  return filters.find((filter) => matches(item, filter))?.label ?? null;
}

function dayLabel(iso: string, now = new Date()) {
  const day = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day.toDateString() === now.toDateString()) return "Today";
  if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
  return day.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: day.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

/** Newest first, as Knock returns them, in runs of the same day. */
function groupByDay(items: FeedItem[]) {
  const groups: { day: string; items: FeedItem[] }[] = [];
  for (const item of items) {
    const day = dayLabel(item.inserted_at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

export default function Inbox({ loaderData }: Route.ComponentProps) {
  const { filters } = loaderData;
  const layout = useRouteLoaderData<typeof layoutLoader>("routes/layout.app");
  const [filterKey, setFilterKey] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const navigate = useNavigate();

  // A chip asks Knock for only its kinds, so older pages are filtered too.
  const filter = filters.find((f) => f.key === filterKey) ?? null;
  const { items, metadata, after, feed, loading } = useNotificationFeed(
    layout?.feedAccess ?? null,
    { pageSize: 50, toasts: false, categories: filter?.categories }
  );
  // Knock's "mark all" ignores the chip, so an unfiltered count says whether
  // it would reach Notifications the chip hides. Kept open across chips, so
  // the count is ready the moment one is picked.
  const everywhere = useNotificationFeed(layout?.feedAccess ?? null, {
    pageSize: 1,
    toasts: false,
  });
  const [confirmingMarkAll, setConfirmingMarkAll] = useState(false);
  const selected = items.find((item) => item.id === selectedId) ?? null;

  function markAll() {
    if (!feed) return;
    const needsConfirmation = markAllNeedsConfirmation({
      filtered: filter !== null,
      unreadEverywhere: everywhere.metadata.unread_count,
      unreadInFilter: metadata.unread_count,
    });
    if (needsConfirmation) setConfirmingMarkAll(true);
    else void feed.markAllAsRead();
  }

  function select(item: FeedItem) {
    setSelectedId(item.id);
    if (feed && !item.read_at) void feed.markAsRead(item);
  }

  function open(item: FeedItem) {
    const url = itemUrl(item);
    if (url) navigate(url);
  }

  return (
    <div className="flex h-full">
      <section className="flex w-[420px] shrink-0 flex-col border-r">
        <header className="border-b px-5 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold">Inbox</h1>
            <button
              type="button"
              className="text-xs text-primary hover:underline disabled:opacity-40 disabled:hover:no-underline"
              // While a chip loads, the counts still belong to the last one.
              disabled={!feed || loading || metadata.unread_count === 0}
              onClick={markAll}
            >
              Mark all as read
            </button>
          </div>
          <AlertDialog
            open={confirmingMarkAll}
            onOpenChange={setConfirmingMarkAll}
          >
            <AlertDialogContent>
              <AlertDialogTitle>Mark every Notification as read?</AlertDialogTitle>
              <AlertDialogDescription>
                This marks all your Notifications as read, not just{" "}
                {filter?.label ?? "this kind"}.
              </AlertDialogDescription>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => feed && void feed.markAllAsRead()}
                >
                  Mark all as read
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[null, ...filters].map((chip) => {
              const key = chip?.key ?? null;
              return (
                <button
                  key={key ?? "all"}
                  type="button"
                  aria-pressed={filterKey === key}
                  onClick={() => setFilterKey(key)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs",
                    filterKey === key
                      ? "border-primary bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent"
                  )}
                >
                  {chip?.label ?? "All"}
                </button>
              );
            })}
          </div>
        </header>

        <div
          aria-busy={loading}
          className={cn(
            "flex-1 overflow-y-auto transition-opacity",
            loading && "pointer-events-none opacity-50"
          )}
        >
          {!loading && items.length === 0 && (
            <p className="px-5 py-16 text-center text-sm text-muted-foreground">
              Nothing here yet
            </p>
          )}
          {groupByDay(items).map(({ day, items: dayItems }) => (
            <div key={day}>
              <div className="sticky top-0 bg-muted/80 px-5 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                {day}
              </div>
              {dayItems.map((item) => {
                const label = kindLabel(item, filters);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => select(item)}
                    className={cn(
                      "block w-full border-b px-5 py-3 text-left text-sm",
                      selectedId === item.id
                        ? "bg-accent"
                        : "hover:bg-accent/50",
                      !item.read_at && "border-l-4 border-l-primary"
                    )}
                  >
                    {!item.read_at && <span className="sr-only">Unread: </span>}
                    <span
                      className={cn(
                        "block truncate",
                        item.read_at ? "text-muted-foreground" : "font-medium"
                      )}
                    >
                      <Message html={itemMessage(item)} />
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {label ? `${label} · ` : ""}
                      {timeAgo(item.inserted_at)}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {after && feed && (
            <div className="p-4 text-center">
              <button
                type="button"
                className="text-sm text-primary hover:underline"
                onClick={() => void feed.fetchNextPage()}
              >
                Load older Notifications
              </button>
            </div>
          )}
        </div>

        <footer className="border-t px-5 py-3 text-center">
          <Link
            to="/settings#notifications"
            className="text-sm text-primary hover:underline"
          >
            Notification settings
          </Link>
        </footer>
      </section>

      <section className="flex-1 p-10">
        {selected ? (
          <Detail
            item={selected}
            label={kindLabel(selected, filters)}
            onOpen={() => open(selected)}
            onMarkUnread={() => feed && void feed.markAsUnread(selected)}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            Pick a Notification to see it here
          </div>
        )}
      </section>
    </div>
  );
}

function Detail({
  item,
  label,
  onOpen,
  onMarkUnread,
}: {
  item: FeedItem;
  label: string | null;
  onOpen: () => void;
  onMarkUnread: () => void;
}) {
  const quote = itemQuote(item);
  const url = itemUrl(item);

  return (
    <article className="max-w-xl">
      {label && (
        <div className="text-xs uppercase tracking-wide text-muted-foreground">
          {label}
        </div>
      )}
      <h2 className="mt-2 text-2xl leading-snug">
        <Message html={itemMessage(item)} />
      </h2>
      {quote && (
        <blockquote className="mt-6 border-l-4 pl-4 text-lg text-muted-foreground">
          {quote}
        </blockquote>
      )}
      <div className="mt-2 text-sm text-muted-foreground">
        {new Date(item.inserted_at).toLocaleString()}
      </div>
      <div className="mt-8 flex gap-2">
        {url && (
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Open <ArrowRight className="size-4" />
          </button>
        )}
        <button
          type="button"
          disabled={!item.read_at}
          onClick={onMarkUnread}
          className="rounded-md border px-4 py-2 text-sm disabled:opacity-40"
        >
          Mark as unread
        </button>
      </div>
    </article>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading the Inbox.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = FORBIDDEN_TITLE;
      message = FORBIDDEN_MESSAGE;
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
