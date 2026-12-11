import { Hono } from "hono";
import type { AppEnv } from "../auth/session";
import { publicConfiguration } from "../services/availability";

export function registerConfigurationRoutes(
  app: Hono<AppEnv>,
  options?: { now?: () => Date },
): void {
  app.get("/api/configuration", (c) => {
    return c.json(publicConfiguration(options?.now?.() ?? new Date()));
  });
}
