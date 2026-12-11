import { Hono } from "hono";
import {
  issueSession,
  publicSession,
  setSessionCookie,
  type AppEnv,
} from "../auth/session";
import type { AppDatabase } from "../db/client";

export function registerSessionRoutes(app: Hono<AppEnv>, db: AppDatabase): void {
  app.post("/api/session", async (c) => {
    const issued = await issueSession(db);
    setSessionCookie(c, issued);
    return c.json({ authenticated: true, session: publicSession(issued) }, 201);
  });

  app.get("/api/session", (c) => {
    const session = c.get("session");
    if (!session) {
      return c.json({ authenticated: false });
    }
    return c.json({ authenticated: true, session: publicSession(session) });
  });
}
