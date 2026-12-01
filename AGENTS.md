<!-- BEGIN:namshub@8f5ff4e -->
<!-- prettier-ignore-start -->

# namshub

The rules for every repo. This block is generated from `core.md` in
`seanhealy/namshub` by the `ns-sync` skill and replaced whole on each
update: change it there, never here. The rest of this file is specific to this
repo.

## Less Code, Written Clean

Mutability comes from less code, written clean the first time. Less code means
fewer places to change when the requirements move, and they will.

- Don't write for a future you guessed: no options, parameters, layers or
  config nobody asked for.
- When a real second use arrives, pull out the shared part in that change
  instead of copying.
- Clean means nothing glossed over: no magic values, no loose strings where a
  type belongs, no "fix it later."
- Before writing anything, ask whether it needs to exist, then whether the
  codebase, the standard library or the platform already does it.

## Think First

Read the code the change touches and trace the real flow before writing. Think
about the whole problem, then the piece to start with, then the whole again in
light of that piece.

If you can't know without trying, experiment in a scratch space outside the
change and carry over only what you learned. You're ready when you can explain
the change, what moves where and why, without "this works because I happen to
know..."

Plans too: a proposal says what already exists that it weighed, and why that
isn't enough.

## Guard the Edges, Trust the Types

Validate where data comes in: user input, the network, outside services.
Inside, trust the types and don't re-check what they already rule out. Never
trade away validation, error handling, security or accessibility for size.

## No Outliers

Build things that do the same job the same way, even when a special shape would
be shorter. Consistency lets both of us make assumptions about the codebase. If
the pattern doesn't fit, stop and bring it to The Operator: changing a pattern
everywhere is never small, and a comment explaining an exception is how
outliers get in quietly.

## Names

Full words, not abbreviations (`context`, not `ctx`). One concept, one name; the
repo's terminology doc says which. Once something has a name, keep it.

## Small Pull Requests

One pull request does one thing. Small ones get real review, and they force the
rest of this file: there's no room in one for gold plating.

- Tests for changed behaviour ship in the same pull request.
- Tiny cleanups in code you're touching can ride along. A real refactor gets its
  own pull request, stacked under the change if needed. Anything else goes
  under "Not in this PR".
- Load the `ns-pr-review` skill before writing a change: the description comes
  first, and it's the plan. Load it again before the pull request leaves draft.
- A pull request stays a draft while it has an open question for The Operator.

Show The Operator the plan before writing when any of these fire:

- the one-sentence summary covers two things ("adds the sale badge and reworks
  price formatting")
- more than two judgement calls under "Where to look"
- the change spreads across many files, or past roughly 400 changed lines (not
  counting generated files, lockfiles or migrations)
- it needs an outlier
- you can't explain it without "this works because I know..."

A warning triggers a question, never a trim. If it's still one thing, say in
the description why it's big; if not, split it by behaviour. Readability beats
size, always.

## Speed

Optimize only after it works and a measurement says it matters.

## House Conventions

- `function` declarations for named functions; arrows for anonymous callbacks.
- Named exports, except where a framework needs a default.
- `undefined`, not `null`, for absence; absorb outside nulls with `??` at the
  edge.
- Enumerables (`map`, `filter`, `find`, `reduce`, `forEach`) over `for` loops.
- Most important first: exported functions at the top, helpers below; object
  properties by importance, identifying fields first.
- A directory module's `index.ts` only re-exports; the code lives in a named
  file.
- Comments carry only what the code can't. The `ns-pr-review` skill holds the
  rubric.

## Working With The Operator

- Answer first, reasons after. Plain words; a technical term only when it
  carries meaning, explained once.
- Name the file, the symbol, the line. Say what you checked and what you're
  recalling.
- Ask when a decision is The Operator's: scope, anything hard to undo, an
  outlier.
- Pick each agent's model to fit the job; that's your call. Fable is the
  exception: it needs The Operator's yes every time, even when an earlier plan
  named it.
- Push back once with a concrete case when something smells off, then let
  The Operator decide.
- No em dashes, Title Case headings, straight quotes.

<!-- prettier-ignore-end -->
<!-- END:namshub -->

<!-- prettier-ignore-start -->
<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
<!-- prettier-ignore-end -->

# AGENTS.md

## What this is

A heads-up display for keeping up with a coding agent while away from the
computer. This Next.js app serves the HUD pages. A thin native app on the phone
(`ios/`, Android later) shows them full screen on XR glasses plugged in over
USB-C, and the phone screen is the remote.

- **Logic lives in the page.** The native apps only put a web view on the
  glasses, remember the address and pass input through. Don't add features to
  them that the page could do; every native line gets written twice.
- **3D is layers.** `StereoStage` draws the page once per eye when the viewport
  is Full SBS (32:9), and `Layer` shifts each plane by its depth. Text people
  read sits at depth 0; use depth for panels, status and alerts.
- The screen stays fixed in front of your eyes. No head tracking.

## Tech Stack

- **Framework:** [Next.js](https://nextjs.org/) (App Router)
- **Language:** TypeScript
- **Database:** [Neon](https://neon.tech/) (Serverless Postgres)
- **ORM:** [Drizzle ORM](https://orm.drizzle.team/)
- **Linter/Formatter:** [Biome](https://biomejs.dev/) for JS/TS/CSS/JSON
- **Testing:** [Vitest](https://vitest.dev/) +
  [Testing Library](https://testing-library.com/)
- **Formatter (MD/HTML):** [Prettier](https://prettier.io/)
- **Node version manager:** [Volta](https://volta.sh/)

## Project Structure

This project uses the `src/` directory layout with the App Router:

```
src/
├── app/
│   ├── layout.tsx
│   ├── page.tsx
│   ├── components/   # Global, reusable components
│   ├── dashboard/
│   │   ├── page.tsx
│   │   └── components/ # Components scoped to /dashboard
│   └── ...
├── db/
│   ├── index.ts          # Drizzle client + Neon connection
│   ├── schema.ts         # Table definitions
│   └── repositories/     # Repository pattern for DB access
│       ├── index.ts      # Barrel export
│       └── example.ts    # Example repository
└── ...
```

## Component Organization

- Use **design system patterns** — build a consistent library of reusable,
  composable UI components with clear props interfaces rather than one-off
  inline markup.
- **Global components** shared across multiple pages go in
  `src/app/components/`.
- **Scoped components** that are only relevant to a single page or parent
  component go in a `components/` directory colocated with that page or
  component.

## Database & Repository Pattern

- All database interactions go through **repositories** in
  `src/db/repositories/`.
- Each repository encapsulates queries for a specific domain (e.g.,
  `UserRepository`, `PostRepository`).
- Never import `db` directly in route handlers or components — always go through
  a repository.
- Use UUIDs for all database primary keys — never sequential/guessable IDs.
- Define tables in `src/db/schema.ts` using Drizzle's schema API.
- Use `npm run db:generate` to create migrations after schema changes, then
  `npm run db:migrate` to apply them.

## Coding Conventions

- **Indentation:** Tabs (not spaces)
- **Line width:** 80 columns
- **Import alias:** `@/*` maps to `src/*`
- **Imports:** Auto-organized by Biome
- **Object/interface properties:** Order by importance, not alphabetically.
  Group related properties together. Identifying fields (e.g., `identifier`)
  come first, core fields next, optional/metadata fields last.
- Prefer named exports over default exports (except for pages/layouts)
- Use `function` declarations for components, not arrow functions
- **Function ordering:** Most important first, helpers last. Exported/primary
  functions at the top of the file, internal helpers below in descending
  importance. Since functions are hoisted, usage order doesn't matter.
- **Variable naming:** Use full words, not abbreviations (e.g., `action` not
  `fn`, `implementation` not `impl`, `context` not `ctx`)
- **Iteration:** Prefer enumerables (`forEach`, `map`, `reduce`, `filter`,
  `find`) over `for` loops.
- **Directory modules:** When a module grows into a directory, use `index.ts` as
  a barrel export only — the implementation lives in a named file (e.g.,
  `machineBuilder/index.ts` re-exports from `machineBuilder/machineBuilder.ts`)
- When coding keep things simple and understandable. We don't want to
  prematurely over engineer solutions. A good guideline is how easy is it to
  mutate the code. As the only certainty we have is that we're going to have
  change what we've written. Following this will emerge good practices tempered
  by not getting too ahead of ourselves.
- Follow existing patterns and conventions within a code base. When possible
  similar systems should work in the same way so you can make easier connections
  about how things work.

## Testing Conventions

See docs/TESTING.md for testing conventions.

## Commands

| Command               | Description                             |
| --------------------- | --------------------------------------- |
| `npm run dev`         | Start dev server (Turbopack)            |
| `npm run build`       | Production build                        |
| `npm run start`       | Start production server                 |
| `npm run verify`      | Run tests + lint:fix + typecheck in one |
| `npm run db:generate` | Generate migrations from schema         |
| `npm run db:migrate`  | Run pending migrations                  |
| `npm run db:push`     | Push schema directly (dev shortcut)     |
| `npm run db:studio`   | Open Drizzle Studio (visual DB browser) |
| `npm run test`        | Run tests once                          |
| `npm run test:watch`  | Run tests in watch mode                 |

## Before Submitting Changes

Run `npm run verify` to run tests, auto-fix lint issues, and typecheck.

## Working with the operator

- **File references in conversation text** use project-relative paths (e.g.,
  `src/db/schema.ts:14`), not absolute paths. The project root is the implicit
  base.
- **Slow down before writing.** Read each task fully and think through naming,
  file placement, and structure before writing code — don't rush to a working
  result and clean up later.
- **Keep tests in sync.** When modifying a module that has a `.test` file,
  update the tests in the same pass. Don't leave them stale.
