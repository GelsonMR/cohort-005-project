# Giving the agent a browser

This is how you drive a page in the app, and ask it questions.

It uses [agent-browser](https://github.com/vercel-labs/agent-browser), a CLI
built for exactly this — one command per action, an answer on stdout.

## Once, per machine

The factory workflows install it before the agent starts. On your own machine:

```bash
npm install -g agent-browser
agent-browser install
```

## Asking your own question

Start the app with `npm run dev` first. The examples below use
`http://localhost:5173`, the dev server's default address — if `npm run dev`
printed a different one, use that.

A screenshot is pixels. To verify a fix you need a yes or a no, so read the
DOM:

```bash
agent-browser open http://localhost:5173/courses
agent-browser find placeholder "Search courses..." fill "typescript"
agent-browser find role button click --name "Search"

# Did the search reach the URL?
agent-browser get url

# How many course cards came back?
agent-browser get count 'a[href^="/courses/"]'

# What does the empty state say, if there is one?
agent-browser get text main

# Did anything break?
agent-browser errors
agent-browser console
```

The commands worth knowing: `open`, `click`, `fill`,
`find <role|text|label|placeholder> …`, `wait`, `get text|html|attr|count|url`,
`is visible|enabled|checked`, `eval`, `snapshot` (the accessibility tree, with
refs), `screenshot`, `console`, `errors`, `close`. `agent-browser --help` has
the rest.

**Ask the page, do not ask the person.** A change you have not looked at is a
change you are reporting on trust.

Screenshots are PR evidence: a before and an after for a change that shows in
the UI.

## Acting as someone

The app reads the current user from the session. Switch it with a POST from
the page, then reload:

```bash
agent-browser eval "fetch('/api/switch-user',{method:'POST',body:new URLSearchParams({userId:'5'})}).then(r=>r.status)"
```

The seed (`npm run db:seed`) makes these users, in this order:

| id  | Who                                    | Role       | Enrolled in                              |
| --- | -------------------------------------- | ---------- | ---------------------------------------- |
| 1   | Alex Rivera                            | admin      | none                                     |
| 2–4 | Sarah Chen, Marcus Johnson, Priya Nair | instructor | none                                     |
| 5   | Emma Wilson                            | student    | both courses                             |
| 6   | James Park                             | student    | `introduction-to-typescript` (completed) |
| 7   | Olivia Martinez                        | student    | both courses                             |
| 8   | Liam Thompson                          | student    | `building-rest-apis-with-nodejs`         |
| 9   | Sophia Davis                           | student    | `introduction-to-typescript`             |
| 10  | Bossy McBossface                       | student    | none                                     |

So a student who sees a lesson of `building-rest-apis-with-nodejs` is 5, and
one who meets its paywall is 6.

The DevUI panel sits over the bottom-right corner of every page and can cover
a button you need. Minimise it with the chevron at its top right.

## Wait for the page, not the clock

Wait for what you expect to see, never a fixed `sleep`:

```bash
agent-browser wait --text "<text you expect>"
agent-browser wait '<css selector>'
```

For the dev server, poll until it answers:
`until curl -sf localhost:5173 >/dev/null; do sleep 1; done`.

## Two things that will bite you

**Hydration lags "networkidle".** The button is in the server HTML before
React attaches its `onClick`, so the first click can be a silent no-op. Poll
for the click's effect and click again, rather than waiting a fixed time.

**Vite re-optimizes on the first load.** On a fresh checkout, the first page
load discovers dependencies Vite has not pre-bundled, and pushes a full-page
reload a moment after the response has finished. Absorb it once against a
throwaway load before the real loop; otherwise it lands mid-interaction and
every click after it hits a page that is already navigating away.
