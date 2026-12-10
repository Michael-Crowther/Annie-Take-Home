"use client";

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "../trpc/client";

export default function HomePage() {
  const trpc = useTRPC();
  const hello = useQuery(trpc.hello.queryOptions({ text: "world" }));

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-3 p-8">
      <p className="text-sm text-muted-foreground">Turborepo</p>
      <h1 className="text-3xl font-semibold tracking-tight">Take-home shell</h1>
      <p className="text-muted-foreground">
        Next.js, TypeScript, Hono, and tRPC.
      </p>
      <p className="mt-4 font-mono text-sm">
        {hello.isPending
          ? "Calling the API…"
          : hello.isError
            ? "API unavailable. Start the monorepo with pnpm dev."
            : hello.data.greeting}
      </p>
    </main>
  );
}
