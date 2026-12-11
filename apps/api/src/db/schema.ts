import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
};

export const clubs = pgTable("clubs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  provider: text("provider").notNull(),
  timezone: text("timezone").notNull(),
  baseUrl: text("base_url").notNull(),
  ...timestamps,
});

export const courts = pgTable(
  "courts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (table) => [unique("courts_club_external_id").on(table.clubId, table.externalId)],
);

export const courtSports = pgTable(
  "court_sports",
  {
    courtId: uuid("court_id")
      .notNull()
      .references(() => courts.id, { onDelete: "cascade" }),
    sport: text("sport").notNull(),
  },
  (table) => [
    unique("court_sports_court_sport").on(table.courtId, table.sport),
    check("court_sports_sport_check", sql`${table.sport} in ('tennis', 'pickleball')`),
  ],
);

export const reservationTypes = pgTable(
  "reservation_types",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    sport: text("sport").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (table) => [
    unique("reservation_types_club_external_id").on(table.clubId, table.externalId),
    check(
      "reservation_types_sport_check",
      sql`${table.sport} in ('tennis', 'pickleball')`,
    ),
  ],
);

export const people = pgTable(
  "people",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    normalizedPhone: text("normalized_phone").notNull(),
    ...timestamps,
  },
  (table) => [index("people_normalized_phone_idx").on(table.normalizedPhone)],
);

export const externalMemberships = pgTable(
  "external_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id),
    externalMemberId: text("external_member_id").notNull(),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("external_memberships_club_member").on(table.clubId, table.externalMemberId),
  ],
);

export const clubMembers = pgTable(
  "club_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id),
    externalMemberId: text("external_member_id").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    normalizedPhone: text("normalized_phone").notNull(),
    email: text("email"),
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("club_members_club_member").on(table.clubId, table.externalMemberId),
    index("club_members_phone_idx").on(table.clubId, table.normalizedPhone),
  ],
);

export const memberSyncState = pgTable("member_sync_state", {
  clubId: text("club_id")
    .primaryKey()
    .references(() => clubs.id),
  lastSuccessfulSyncAt: timestamp("last_successful_sync_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [unique("user_sessions_token_hash").on(table.tokenHash)],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id").references(() => people.id),
    sessionId: uuid("session_id").references(() => userSessions.id),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id),
    courtId: uuid("court_id").references(() => courts.id),
    reservationTypeId: uuid("reservation_type_id").references(() => reservationTypes.id),
    externalBookingId: text("external_booking_id"),
    sport: text("sport").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status").notNull(),
    ...timestamps,
  },
  (table) => [
    index("bookings_session_id_idx").on(table.sessionId),
    index("bookings_external_booking_id_idx").on(table.externalBookingId),
    unique("bookings_club_external_id").on(table.clubId, table.externalBookingId),
    check("bookings_sport_check", sql`${table.sport} in ('tennis', 'pickleball')`),
    check(
      "bookings_status_check",
      sql`${table.status} in ('pending', 'booking', 'confirmed', 'failed', 'unknown', 'cancelling', 'cancelled')`,
    ),
  ],
);

export const bookingAttempts = pgTable("booking_attempts", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id")
    .notNull()
    .references(() => bookings.id),
  clubId: text("club_id")
    .notNull()
    .references(() => clubs.id),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }).defaultNow().notNull(),
  outcome: text("outcome").notNull(),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
});

export const idempotencyKeys = pgTable("idempotency_keys", {
  key: text("key").primaryKey(),
  requestHash: text("request_hash").notNull(),
  bookingId: uuid("booking_id").references(() => bookings.id),
  status: text("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
