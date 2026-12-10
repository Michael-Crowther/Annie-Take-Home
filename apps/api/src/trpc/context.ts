import type { Context as HonoContext } from "hono";

export async function createContext(_opts: unknown, c: HonoContext) {
  return {
    env: c.env,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
