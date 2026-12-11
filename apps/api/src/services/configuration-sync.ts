import { eq } from "drizzle-orm";
import type { ClubAdapter } from "../adapters/club-adapter";
import type { AppDatabase } from "../db/client";
import { clubs, courtSports, courts, reservationTypes } from "../db/schema";

/**
 * Reloads one club's courts and reservation types. Availability is not stored.
 * Each club is its own transaction, so a failure leaves the other club in place
 * and does not keep a partial copy of the failed club.
 */
export async function syncClubConfiguration(
  db: AppDatabase,
  adapter: ClubAdapter,
  baseUrl: string,
): Promise<void> {
  const configuration = await adapter.getConfiguration();

  await db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .insert(clubs)
      .values({
        id: configuration.id,
        name: configuration.name,
        provider: configuration.id,
        timezone: configuration.timezone,
        baseUrl,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: clubs.id,
        set: {
          name: configuration.name,
          provider: configuration.id,
          timezone: configuration.timezone,
          baseUrl,
          updatedAt: now,
        },
      });

    const existingCourts = await tx
      .select()
      .from(courts)
      .where(eq(courts.clubId, configuration.id));
    const seenCourts = new Set<string>();

    for (const court of configuration.courts) {
      seenCourts.add(court.externalId);
      const [saved] = await tx
        .insert(courts)
        .values({
          clubId: configuration.id,
          externalId: court.externalId,
          name: court.name,
          active: true,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [courts.clubId, courts.externalId],
          set: { name: court.name, active: true, updatedAt: now },
        })
        .returning();
      if (!saved) {
        throw new Error(`Court ${court.externalId} was not saved`);
      }

      await tx.delete(courtSports).where(eq(courtSports.courtId, saved.id));
      await tx.insert(courtSports).values(
        court.sports.map((sport) => ({ courtId: saved.id, sport })),
      );
    }

    for (const court of existingCourts) {
      if (seenCourts.has(court.externalId)) continue;
      await tx
        .update(courts)
        .set({ active: false, updatedAt: now })
        .where(eq(courts.id, court.id));
    }

    const existingTypes = await tx
      .select()
      .from(reservationTypes)
      .where(eq(reservationTypes.clubId, configuration.id));
    const seenTypes = new Set<string>();

    for (const type of configuration.reservationTypes) {
      seenTypes.add(type.externalId);
      await tx
        .insert(reservationTypes)
        .values({
          clubId: configuration.id,
          externalId: type.externalId,
          name: type.name,
          sport: type.sport,
          durationMinutes: type.durationMinutes,
          active: true,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [reservationTypes.clubId, reservationTypes.externalId],
          set: {
            name: type.name,
            sport: type.sport,
            durationMinutes: type.durationMinutes,
            active: true,
            updatedAt: now,
          },
        });
    }

    for (const type of existingTypes) {
      if (seenTypes.has(type.externalId)) continue;
      await tx
        .update(reservationTypes)
        .set({ active: false, updatedAt: now })
        .where(eq(reservationTypes.id, type.id));
    }
  });
}
