import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashSessionToken, SESSION_COOKIE, SESSION_TTL_MS } from "../src/auth/session";
import { createServer } from "../src/app";
import { createDatabase } from "../src/db/client";
import { userSessions } from "../src/db/schema";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const connectionString = process.env.TEST_DATABASE_URL;

function sessionCookie(setCookie: string | null): string {
  const match = setCookie?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  if (!match?.[1]) {
    throw new Error("Session cookie was not set");
  }
  return `${SESSION_COOKIE}=${match[1]}`;
}

function tokenFromCookie(cookie: string): string {
  const token = cookie.slice(SESSION_COOKIE.length + 1);
  if (!token) {
    throw new Error("Session cookie was empty");
  }
  return token;
}

describe.skipIf(!connectionString)("guest sessions", () => {
  const { db, pool } = createDatabase(connectionString ?? "");
  const app = createServer(db);

  beforeAll(async () => {
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db, { migrationsFolder: "src/db/migrations" });
  });

  beforeEach(async () => {
    await db.delete(userSessions);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates a session, stores only the hash, and round-trips the cookie", async () => {
    const created = await app.request("/api/session", {
      method: "POST",
      headers: { Origin: "http://localhost:3000" },
    });
    const setCookie = created.headers.get("set-cookie");
    const body = (await created.json()) as {
      authenticated: boolean;
      session: { id: string; expiresAt: string };
    };
    const cookie = sessionCookie(setCookie);
    const token = tokenFromCookie(cookie);

    expect(created.status).toBe(201);
    expect(body.authenticated).toBe(true);
    expect(JSON.stringify(body)).not.toContain(token);
    expect(setCookie?.toLowerCase()).toContain("httponly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Secure");
    expect(created.headers.get("access-control-allow-credentials")).toBe("true");

    const expiresAt = new Date(body.session.expiresAt).getTime();
    expect(expiresAt - Date.now()).toBeGreaterThan(SESSION_TTL_MS - 5_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(SESSION_TTL_MS + 5_000);

    const [row] = await db.select().from(userSessions);
    expect(row?.tokenHash).toBe(hashSessionToken(token));
    expect(row?.tokenHash).not.toBe(token);
    expect(row?.id).toBe(body.session.id);

    const read = await app.request("/api/session", { headers: { Cookie: cookie } });
    const again = await app.request("/api/session", { headers: { Cookie: cookie } });
    const readBody = await read.json();
    const againBody = await again.json();

    expect(read.status).toBe(200);
    expect(readBody).toEqual(body);
    expect(againBody).toEqual(body);

    const [afterRead] = await db.select().from(userSessions);
    expect(afterRead?.expiresAt.toISOString()).toBe(body.session.expiresAt);

    const bookings = await app.request("/api/bookings", { headers: { Cookie: cookie } });
    expect(bookings.status).toBe(200);
    expect(await bookings.json()).toEqual({ bookings: [] });
  });

  it("treats a missing or tampered cookie as anonymous", async () => {
    const created = await app.request("/api/session", { method: "POST" });
    const cookie = sessionCookie(created.headers.get("set-cookie"));
    const tampered = `${SESSION_COOKIE}=${tokenFromCookie(cookie)}x`;

    const missingSession = await app.request("/api/session");
    const missingBookings = await app.request("/api/bookings");
    const tamperedSession = await app.request("/api/session", {
      headers: { Cookie: tampered },
    });
    const tamperedBookings = await app.request("/api/bookings", {
      headers: { Cookie: tampered },
    });

    expect(await missingSession.json()).toEqual({ authenticated: false });
    expect(missingBookings.status).toBe(401);
    expect(await missingBookings.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "A session is required." },
    });
    expect(await tamperedSession.json()).toEqual({ authenticated: false });
    expect(tamperedBookings.status).toBe(401);
  });

  it("treats an expired session as anonymous", async () => {
    const token = "expired-session-token";
    await db.insert(userSessions).values({
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() - 1_000),
    });

    const session = await app.request("/api/session", {
      headers: { Cookie: `${SESSION_COOKIE}=${token}` },
    });
    const bookings = await app.request("/api/bookings", {
      headers: { Cookie: `${SESSION_COOKIE}=${token}` },
    });

    expect(await session.json()).toEqual({ authenticated: false });
    expect(bookings.status).toBe(401);

    const [row] = await db.select().from(userSessions);
    expect(row?.tokenHash).toBe(hashSessionToken(token));
  });
});
