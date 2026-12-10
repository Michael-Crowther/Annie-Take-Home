# Take-home monorepo

Turborepo with Next.js, TypeScript, Hono, and tRPC.

## Usage

From the repo root:

```bash
pnpm install
pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:8080

## Adding components

To add components to the app, run the following command at the root of the `web` app:

```bash
pnpm dlx shadcn@latest add button -c apps/web
```

This places UI components in `packages/ui/src/components`.
