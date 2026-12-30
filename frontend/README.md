# Loreweave's web app

React and TypeScript, built with Vite and styled with Tailwind CSS. The
`loreweave` image contains the finished build, and the backend serves it, so
nothing in here is deployed on its own.

## Getting started

You need Node 22.22+, pnpm and a backend on port 8000; the
[main README](../README.md#development) says how to start one.

```bash
pnpm install
pnpm dev     # http://localhost:5173, passes /api on to the backend
```

The Docker Compose app uses port 5173 too. While it runs, `pnpm dev` picks the
next free port and says which.

| Command | What it does |
|---|---|
| `pnpm lint` | oxlint |
| `pnpm test` | Unit tests (vitest); `pnpm test src/features/maps` runs a part of them |
| `pnpm build` | Checks the types and builds into `dist/` |
| `./scripts/check-ui-foundations.sh` | The design rules below |
| `pnpm e2e` | Browser tests against a running Loreweave, see the [main README](../README.md#development) |
| `pnpm generate` | Rebuilds the API client from the backend's code |

CI checks all of it on every pull request.

## Where things are

- `src/App.tsx`: every page and its address. Large pages load when they're first
  opened. CI fails if what everyone loads at the start passes 1.2 MB.
- `src/features/`: a folder for each part of the app, with its tests beside the
  code. `public/` is what visitors of a published world see.
- `src/components/ui/`: buttons, dialogs, inputs and so on. Look here before
  making a new one. Those with a behavior of their own, like dialogs, selects
  and sliders, are built on [Base UI](https://base-ui.com).
- `src/api/`: the client for the backend.
- `src/test/`: test setup, and helpers like `renderWithProviders`.
- `e2e/`: the browser tests.

## Talking to the backend

Everything in `src/api/generated/` comes from `openapi.json`, which comes from
the backend. Don't edit either by hand: after changing an endpoint, run
`pnpm generate` and commit what it changes. CI fails if they don't match the
backend.

Components use the generated functions through TanStack Query. For a list with a
"load more" button there's `useOffsetPages`.

There are two TypeScripts in `package.json`. `tsc` is version 7, installed as
`@typescript/native`. The generator (`@hey-api/openapi-ts` 0.99) can't use that
yet, so what's installed as `typescript` is version 6. Once it can, `typescript`
can be 7 and the other line can go.

## Design rules

- **Colors** are names like `text-ink`, `bg-surface` or `border-hairline`, set in
  `src/index.css` for light and dark. Tailwind's own colors are switched off, so
  `bg-red-500` does nothing.
- **Everything lies flat**, with thin borders and `rounded` corners. Only what
  floats above the page or a map casts a shadow, like menus and dialogs. The
  script has a list of those files; add yours if it needs one.
- **Colors of entity types** are the user's choice, so `Badge` mixes them to stay
  readable. `node scripts/check-badge-contrast.mjs` checks the contrast after a
  change to the mix or the colors.
