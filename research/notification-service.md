# Which hosted in-app notification service fits Cadence?

Research for issue #2. Sources checked on 2026-11-27, using official docs, pricing pages, vendor GitHub repos and the npm registry. Prices and limits change, so check them again before signing up.

## Context

- Cadence sells video courses. Notifications go to **Students** and **Instructors**, for example "someone replied to your comment on a lesson" or "a new comment on your course".
- For now the scope is **in-app only**: a bell icon with an unread badge and a feed. Email or push may come later.
- Stack: a Node server running React Router (`react-router` **8.3.0** in `package.json`, not v7 as the ticket says), React 19, and SQLite through Drizzle. Users live in our own database.

## Recommendation

**Knock.** **Novu** is the runner-up.

Why Knock:

- Its React feed drops in and covers everything we need: real-time updates over WebSocket, plus seen, read and unread states.
- It has a typed Node SDK.
- Users are created on the fly when a notification is triggered, so we don't need a separate user-sync job.
- The free tier (10k messages/month) includes the feed, and adding email later is one more workflow step.

Main trade-off: the free-to-paid jump is steep ($0 to $250/month). There is also no local emulator, so tests need a fake on our side.

Pick Novu instead if cost after the free tier, or a self-hosted escape hatch, matters more than polish. Its paid tier starts at $30/month, and it is open source.

## Comparison

| | Knock | Novu | Courier | MagicBell | SuprSend |
|---|---|---|---|---|---|
| React feed/inbox | `@knocklabs/react`: `NotificationIconButton`, `NotificationFeedPopover`, `NotificationFeed` [K1] | `@novu/react`: `<Inbox />` with bell, feed and preferences [N1] | `@trycourier/courier-react` v9: `CourierInbox` [C2] | `@magicbell/react`: `Inbox`, `FloatingInbox` [M2] | `@suprsend/react`: drop-in or headless [S2] |
| React 19 | Yes, peer dep `^17\|\|^18\|\|^19`; the Next and TanStack peer deps are optional [npm] | Yes, `^18\|\|^19` [npm] | React 18+ [C2] | Not checked | Not checked |
| Read/unread and real-time | WebSocket feed; seen, read and unread; badge can count unread [K1] | Real-time unread count; read state syncs with the backend [N1] | Real-time sync across devices; unread badge [C2] | Read and unread [M2]; real-time not stated on the page [M2] | Not stated on the page [S2] |
| Server trigger (Node) | `@knocklabs/node` `client.workflows.trigger(key, { recipients, actor, data })` [K3] | `@novu/api` `novu.trigger({ workflowId, to: { subscriberId }, payload })` [N3] | REST or Node SDK (not checked in depth) | REST or SDK (not checked) | REST or SDK (not checked) |
| User identity and sync | Inline identify of recipients and actor on trigger, so no pre-sync [K4]. Feed auth uses a signed RS256 JWT (`signUserToken`) in "enhanced security mode" [K5] | Subscriber is created on first trigger or Inbox session [N1][N3]. Feed auth uses an HMAC-SHA256 `subscriberHash` [N4] | Backend-minted JWT, then `signIn({ userId, jwt })` [C2] | Backend-minted user JWT [M2] | Signed JWT user token [S2] |
| Free tier | 10k messages/month, feed included [K2] | 10k workflow runs/month, **5 workflows max**, unlimited subscribers, 24h log retention [N2]. Inbox on free not stated on the page | 10k sends/month (Developer) [C1] | **1k** deliveries/month [M1] | 10k notifications/month; feed carries **SuprSend branding** [S1] |
| Next tier | Starter **$250/mo**: 50k messages, then $0.005 each [K2] | Pro **from $30/mo**: 30k runs, then $1.20 per 1k [N2] | Pay as you go, **$0.005 per send, including the first 10k** [C1] | Startup $249/mo: 50k [M1] | Essentials $100/mo: 50k [S1] |
| Add email/push later | Yes, add channel steps to the same workflow; multi-channel is the core product | Yes, multi-channel workflows | Yes, multi-channel is its origin | Yes | Yes |
| Local dev and tests | Separate dev/prod environments with their own keys [K6]. `sandbox_mode` and `skip_delay` on trigger [K7]. No local emulator | Dev and Prod environments [N2]. Open source and self-hostable, but needs MongoDB, Redis and S3, and some cloud-only features are missing [N5] | Not checked | Not checked | Not checked |

### Billing units

Each vendor counts something different, and that matters for a fan-out like "notify every student in a course":

- **Knock** bills each message to one user on one channel. Triggering a workflow is not billed, and messages blocked by preferences are not billed [K2].
- **Novu** bills workflow *runs* [N2]. One run per recipient is the usual model, but check this.

## Fit with Cadence

```
 comment/reply saved (server action, SQLite via Drizzle)
          |
          v
 notifier.notify({ type: "comment.reply", recipients: [userId...], actor, data })
          |                       (thin wrapper we own)
          v
 Knock: workflows.trigger("comment-reply", { recipients, actor, data })
          |
          v  WebSocket
 <KnockProvider user={{ id }} userToken=...>  bell + feed popover in app shell
```

- **Who:** Students and Instructors are both Knock "users", keyed by our user id. The trigger identifies them inline with name and email, so a user who has never logged in still gets one [K4].
- **Comment replies:** when someone replies, the trigger goes to the parent comment's author. When someone comments, it goes to the course's Instructor. The actor is whoever commented.
- **Auth:** the server signs a short-lived user token with `signUserToken`, using the same lifetime as our session, and hands it to the root layout. Turn on enhanced security before production. Without it, anyone who has the feed id can read the feed [K1][K5].
- **Tests:** keep the service behind a small server-side interface. Unit and integration tests (`npm run test`) use an in-memory fake that records calls, so the real service is never needed. For manual or end-to-end checks, use the Knock development environment with `settings.sandbox_mode` [K7]. None of these vendors documents a local emulator, so this holds for every option.
- **Effort to swap:** the same interface keeps a later move to Novu cheap on the server side. Only the React bell and feed would need replacing.

## Trade-offs

- **Knock's cost cliff:** $0 to $250/month once we pass 10k messages. Novu ($30) and SuprSend ($100) are gentler. Courier charges for every send once we leave the free tier.
- **Novu's 5-workflow cap on free:** one workflow per notification type (reply, new comment, …) uses that up quickly. Logs also last only 24h, which hurts debugging.
- **Self-hosting:** only Novu offers it, and it is a real ops cost (MongoDB, Redis, S3; 4 vCPU and 8 GB suggested). It is an escape hatch, not a dev tool.
- **Real-time:** confirmed in the docs for Knock, Novu and Courier. Not confirmed on the MagicBell and SuprSend pages I read.
- **Weaker fits:** MagicBell (1k free) and SuprSend (branded free feed) fit a small app less well.

## Gaps (not verified)

- Whether Novu's Inbox is on the free plan. The pricing page didn't say clearly.
- Exact Courier, MagicBell and SuprSend server SDK calls, and their testing stories.
- Whether Novu bills one run per recipient when a trigger has many recipients.

## Sources

- [K1] Knock React feed: https://docs.knock.app/in-app-ui/react/feed
- [K2] Knock pricing: https://knock.app/pricing
- [K3] Knock Node SDK README: https://github.com/knocklabs/knock-node
- [K4] Knock trigger API (inline identification): https://docs.knock.app/api-reference/workflows/trigger
- [K5] Knock in-app security: https://docs.knock.app/in-app-ui/security-and-authentication
- [K6] Knock environments: https://docs.knock.app/concepts/environments
- [K7] Knock testing workflows: https://docs.knock.app/send-notifications/testing-workflows
- [N1] Novu Inbox overview: https://docs.novu.co/platform/inbox/overview
- [N2] Novu pricing: https://novu.co/pricing
- [N3] Novu TypeScript SDK: https://docs.novu.co/platform/sdks/server/typescript
- [N4] Novu Inbox production (HMAC): https://docs.novu.co/platform/inbox/prepare-for-production
- [N5] Novu self-hosting: https://docs.novu.co/community/self-hosting-novu/overview
- [C1] Courier pricing: https://www.courier.com/pricing
- [C2] Courier Inbox: https://www.courier.com/docs/platform/inbox/inbox-overview
- [M1] MagicBell pricing: https://www.magicbell.com/pricing
- [M2] MagicBell React: https://www.magicbell.com/docs/libraries/react
- [S1] SuprSend pricing: https://www.suprsend.com/pricing
- [S2] SuprSend React inbox: https://docs.suprsend.com/docs/inbox-react
- [npm] `npm view` for `@knocklabs/react@0.15.1`, `@knocklabs/node@1.41.1` and `@novu/react@3.21.0` (peer dependencies)
