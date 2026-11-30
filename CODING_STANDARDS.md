# Coding standards

## Fail with a thrown response, not a return value

A loader or an action that cannot continue throws. It does not return an
error shape for the component to unpack.

```ts
if (!course) throw data("Course not found", { status: 404 });
```

The route then has one success path. A returned error shape gives every
component a second path to forget about.

## Parse untrusted input with a schema

Form data, search parameters and request bodies get a zod schema before the
values reach any query. Do not read `formData.get("x") as string`. The cast
is a lie the type checker believes.

## Do not write `any`, and do not write `!`

Both switch the type checker off at the exact point you are least sure. If a
value can be missing, narrow it with a check. If you cannot name the type,
the shape is wrong — fix the shape.

## Every action checks access itself

Each action intent checks access on its own, even when the loader already
did: content access to the Course, and that every id in the URL belongs to
its parent (the Lesson belongs to the Course in the URL). A loader check
guards the page; anyone can post to the action.

## Private data is shown only to its owner

A person's private data (a Student's Note, a Bookmark) appears only on that
person's own screens. Instructor and Platform Admin screens never read it,
even in aggregate.

## Lightweight personal things clear without friction

A person can clear a Note or a Bookmark in one move, with no confirmation:
saving an empty Note deletes it, toggling a Bookmark again removes it.

## Comments describe what the code does now

A comment that contradicts its code is a defect, worse than no comment. When
code changes, its comment changes with it or goes.

## Rules live in a tested server module

Business rules live in `app/lib/<name>.server.ts`, which takes the database
as its first argument, with `<name>.server.test.ts` beside it. Route files
parse input, check access, call the module and render.
