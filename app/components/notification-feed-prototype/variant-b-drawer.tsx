// PROTOTYPE (wayfinder #21) Variant B: "Notifications" nav item with an UNREAD
// count, opening a full-height drawer on the right with Unread / All tabs and
// per-row actions (mark read/unread, dismiss). Seen isn't used at all.
import { useState } from "react";
import { useNavigate } from "react-router";
import { Bell, Check, Circle, X } from "lucide-react";
import { cn } from "~/lib/utils";
import { Body, kindLabel, timeAgo, useFeed } from "./feed";

export const name = "Nav item + drawer";

function initials(name: string) {
  return name.split(" ").map((p) => p[0]).slice(0, 2).join("");
}

export function VariantBDrawer() {
  const feed = useFeed();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const navigate = useNavigate();
  if (!feed) return null;

  const shown = tab === "unread" ? feed.items.filter((i) => !i.read_at) : feed.items;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <Bell className="size-4" />
        Notifications
        {feed.meta.unread_count > 0 && (
          <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
            {feed.meta.unread_count}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => setOpen(false)}>
          <aside
            className="flex h-full w-[440px] flex-col bg-background shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b px-5 py-4">
              <h2 className="text-lg font-semibold">Notifications</h2>
              <button onClick={() => setOpen(false)} className="rounded p-1 hover:bg-accent">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex items-center gap-1 border-b px-5 py-2 text-sm">
              {(["unread", "all"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cn(
                    "rounded-md px-3 py-1 capitalize",
                    tab === t ? "bg-accent font-medium" : "text-muted-foreground"
                  )}
                >
                  {t}
                  {t === "unread" && ` (${feed.meta.unread_count})`}
                </button>
              ))}
              <button
                className="ml-auto text-xs text-primary hover:underline disabled:opacity-40"
                disabled={feed.meta.unread_count === 0}
                onClick={() => feed.markRead(feed.items.filter((i) => !i.read_at).map((i) => i.id))}
              >
                Mark all as read
              </button>
            </div>
            <ul className="flex-1 overflow-y-auto">
              {shown.length === 0 && (
                <li className="px-5 py-16 text-center text-sm text-muted-foreground">
                  {tab === "unread" ? "No unread Notifications" : "No Notifications yet"}
                </li>
              )}
              {shown.map((item) => (
                <li key={item.id} className="group relative border-b">
                  <button
                    className="flex w-full gap-3 px-5 py-4 text-left hover:bg-accent/60"
                    onClick={async () => {
                      setOpen(false);
                      await feed.markRead([item.id]);
                      navigate(item.data.url);
                    }}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                      {initials(item.data.actor)}
                    </span>
                    <span className="min-w-0 flex-1 pr-14">
                      <span className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium">
                          {kindLabel[item.data.kind] ?? item.data.kind}
                        </span>
                        {timeAgo(item.inserted_at)}
                        {!item.read_at && <Circle className="size-2 fill-primary text-primary" />}
                      </span>
                      <span className={cn("block text-sm leading-snug", item.read_at && "text-muted-foreground")}>
                        <Body text={item.data.body} />
                      </span>
                      {item.data.snippet && (
                        <span className="mt-1 line-clamp-2 block border-l-2 pl-2 text-sm text-muted-foreground">
                          {item.data.snippet}
                        </span>
                      )}
                      <span className="mt-1 block text-xs text-muted-foreground">{item.data.course}</span>
                    </span>
                  </button>
                  <div className="absolute right-4 top-4 hidden gap-1 group-hover:flex">
                    <button
                      title={item.read_at ? "Mark as unread" : "Mark as read"}
                      className="rounded border bg-background p-1 hover:bg-accent"
                      onClick={() => (item.read_at ? feed.markUnread([item.id]) : feed.markRead([item.id]))}
                    >
                      {item.read_at ? <Circle className="size-3.5" /> : <Check className="size-3.5" />}
                    </button>
                    <button
                      title="Dismiss"
                      className="rounded border bg-background p-1 hover:bg-accent"
                      onClick={() => feed.archive([item.id])}
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </>
  );
}
