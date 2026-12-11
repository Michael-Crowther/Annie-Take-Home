import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { AppDatabase } from "../db/client";
import { userSessions } from "../db/schema";

export const SESSION_COOKIE = "session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type GuestSession = {
  id: string;
  expiresAt: Date;
};

export type IssuedSession = GuestSession & {
  token: string;
};

export type AppEnv = {
  Variables: {
    session: GuestSession | null;
  };
};

/** SHA-256 of the cookie value. The raw token is never stored. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueSession(db: AppDatabase, now = new Date()): Promise<IssuedSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const [row] = await db
    .insert(userSessions)
    .values({ tokenHash: hashSessionToken(token), expiresAt })
    .returning({ id: userSessions.id, expiresAt: userSessions.expiresAt });
  if (!row) {
    throw new Error("Session was not saved");
  }
  return { id: row.id, expiresAt: row.expiresAt, token };
}

/**
 * A missing, unknown, or expired token is anonymous. Expiry is the stored
 * `expires_at` and does not slide when the cookie is presented again.
 */
export async function findSession(
  db: AppDatabase,
  token: string,
  now = new Date(),
): Promise<GuestSession | null> {
  const [row] = await db
    .select({ id: userSessions.id, expiresAt: userSessions.expiresAt })
    .from(userSessions)
    .where(eq(userSessions.tokenHash, hashSessionToken(token)))
    .limit(1);
  if (!row || row.expiresAt.getTime() <= now.getTime()) {
    return null;
  }
  return row;
}

export function setSessionCookie(c: Context, issued: IssuedSession): void {
  setCookie(c, SESSION_COOKIE, issued.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "Lax",
    path: "/",
    expires: issued.expiresAt,
  });
}

export function sessionMiddleware(db: AppDatabase): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? await findSession(db, token) : null;
    c.set("session", session);
    await next();
  };
}

export function requireSession(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.get("session")) {
      return c.json(
        { error: { code: "UNAUTHORIZED", message: "A session is required." } },
        401,
      );
    }
    await next();
  };
}

export function publicSession(session: GuestSession) {
  return { id: session.id, expiresAt: session.expiresAt.toISOString() };
}
