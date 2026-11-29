// PROTOTYPE (wayfinder #21) Variant A: bell in the sidebar header, popover list.
// Badge counts UNSEEN; opening the popover marks everything seen.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Bell } from "lucide-react";
import { cn } from "~/lib/utils";
import { Body, timeAgo, useFeed } from "./feed";

export const name = "Bell + popover";

// seeAllHref (variant D): adds an "Open inbox" footer linking to the Inbox page.
export function VariantABell({ seeAllHref }: { seeAllHref?: string } = {}) {
  const feed = useFeed();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!feed) return null;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && feed) feed.markSeen(feed.items.filter((i) => !i.seen_at).map((i) => i.id));
  }

  return (
    <div ref={ref} className="relative ml-auto">
      <button
        onClick={toggle}
        title="Notifications"
        className="relative rounded-md p-1.5 text-sidebar-foreground/70 hover:bg-sidebar-accent"
      >
        <Bell className="size-4" />
        {feed.meta.unseen_count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
            {feed.meta.unseen_count > 9 ? "9+" : feed.meta.unseen_count}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed left-56 top-2 z-50 ml-2 w-96 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="text-sm font-semibold">Notifications</span>
            <button
              className="text-xs text-primary hover:underline disabled:opacity-40"
              disabled={feed.meta.unread_count === 0}
              onClick={() => feed.markRead(feed.items.filter((i) => !i.read_at).map((i) => i.id))}
            >
              Mark all as read
            </button>
          </div>
          <ul className="max-h-[70vh] divide-y overflow-y-auto">
            {feed.items.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                You're all caught up
              </li>
            )}
            {feed.items.map((item) => (
              <li key={item.id}>
                <button
                  className={cn(
                    "flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-accent",
                    !item.read_at && "bg-primary/5"
                  )}
                  onClick={async () => {
                    setOpen(false);
                    await feed.markRead([item.id]);
                    navigate(item.data.url);
                  }}
                >
                  <span
                    className={cn(
                      "mt-1.5 size-2 shrink-0 rounded-full",
                      item.read_at ? "bg-transparent" : "bg-primary"
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block leading-snug"><Body text={item.data.body} /></span>
                    {item.data.snippet && (
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        “{item.data.snippet}”
                      </span>
                    )}
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {timeAgo(item.inserted_at)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {seeAllHref && (
            <Link
              to={seeAllHref}
              onClick={() => setOpen(false)}
              className="block border-t px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-accent"
            >
              Open inbox
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
