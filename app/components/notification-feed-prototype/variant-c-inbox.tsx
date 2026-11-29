// PROTOTYPE (wayfinder #21) Variant C: a full "Inbox" page. Sidebar nav item
// with an UNREAD count links to it; two panes (list grouped by day, detail on
// the right). Selecting a row marks it read; "Open" goes to the thing itself.
import { useState } from "react";
import { NavLink, useNavigate } from "react-router";
import { ArrowRight, Inbox } from "lucide-react";
import { cn } from "~/lib/utils";
import { Body, kindLabel, timeAgo, useFeed, type FeedItem } from "./feed";

export const name = "Inbox page";

export function VariantCNavItem() {
  const feed = useFeed();
  if (!feed) return null;
  return (
    <NavLink
      to="/prototype/notifications"
      className={({ isActive }) =>
        cn(
          "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )
      }
    >
      <Inbox className="size-4" />
      Inbox
      {feed.meta.unread_count > 0 && (
        <span className="ml-auto text-xs font-semibold">{feed.meta.unread_count}</span>
      )}
    </NavLink>
  );
}

function groupByDay(items: FeedItem[]) {
  const today = new Date().toDateString();
  const groups: Record<string, FeedItem[]> = {};
  for (const i of items) {
    const d = new Date(i.inserted_at);
    const key = d.toDateString() === today ? "Today" : d.toLocaleDateString();
    (groups[key] ??= []).push(i);
  }
  return Object.entries(groups);
}

export function VariantCInboxPage({ showFilters = true }: { showFilters?: boolean } = {}) {
  const feed = useFeed();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const navigate = useNavigate();

  if (!feed) {
    return <div className="p-8 text-muted-foreground">Select a user in the DevUI panel.</div>;
  }

  const kinds = [...new Set(feed.items.map((i) => kindLabel[i.data.kind] ?? i.data.kind))];
  const shown = kind ? feed.items.filter((i) => (kindLabel[i.data.kind] ?? i.data.kind) === kind) : feed.items;
  const selected = feed.items.find((i) => i.id === selectedId) ?? null;

  return (
    <div className="flex h-full">
      <section className="flex w-[420px] shrink-0 flex-col border-r">
        <header className="border-b px-5 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold">Inbox</h1>
            <button
              className="text-xs text-primary hover:underline disabled:opacity-40"
              disabled={feed.meta.unread_count === 0}
              onClick={() => feed.markRead(feed.items.filter((i) => !i.read_at).map((i) => i.id))}
            >
              Mark all as read
            </button>
          </div>
          {showFilters && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[null, ...kinds].map((k) => (
              <button
                key={k ?? "all"}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs",
                  kind === k ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground"
                )}
              >
                {k ?? "All"}
              </button>
            ))}
          </div>
          )}
        </header>
        <div className="flex-1 overflow-y-auto">
          {shown.length === 0 && (
            <p className="px-5 py-16 text-center text-sm text-muted-foreground">Nothing here yet</p>
          )}
          {groupByDay(shown).map(([day, items]) => (
            <div key={day}>
              <div className="sticky top-0 bg-muted/80 px-5 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                {day}
              </div>
              {items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setSelectedId(item.id);
                    if (!item.read_at) feed.markRead([item.id]);
                  }}
                  className={cn(
                    "block w-full border-b px-5 py-3 text-left text-sm",
                    selectedId === item.id ? "bg-accent" : "hover:bg-accent/50",
                    !item.read_at && "border-l-4 border-l-primary"
                  )}
                >
                  <span className={cn("block truncate", !item.read_at ? "font-medium" : "text-muted-foreground")}>
                    <Body text={item.data.body} />
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {kindLabel[item.data.kind]} · {timeAgo(item.inserted_at)}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="flex-1 p-10">
        {selected ? (
          <article className="max-w-xl">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              {kindLabel[selected.data.kind]} · {selected.data.course}
            </div>
            <h2 className="mt-2 text-2xl leading-snug">
              <Body text={selected.data.body} />
            </h2>
            {selected.data.snippet && (
              <blockquote className="mt-6 border-l-4 pl-4 text-lg text-muted-foreground">
                {selected.data.snippet}
              </blockquote>
            )}
            <div className="mt-2 text-sm text-muted-foreground">
              From {selected.data.actor} · {new Date(selected.inserted_at).toLocaleString()}
            </div>
            <div className="mt-8 flex gap-2">
              <button
                onClick={() => navigate(selected.data.url)}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              >
                Open <ArrowRight className="size-4" />
              </button>
              <button
                onClick={() => feed.markUnread([selected.id])}
                className="rounded-md border px-4 py-2 text-sm"
              >
                Mark as unread
              </button>
            </div>
          </article>
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            Pick a Notification to see it here
          </div>
        )}
      </section>
    </div>
  );
}
