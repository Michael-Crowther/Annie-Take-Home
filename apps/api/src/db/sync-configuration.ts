import { config } from "dotenv";
import { NORTHSIDE_BASE_URL, northsideAdapterFromEnv } from "../adapters/northside";
import { RIVERSIDE_BASE_URL, riversideAdapterFromEnv } from "../adapters/riverside";
import { syncClubConfiguration } from "../services/configuration-sync";
import { databaseFromEnv } from "./client";

config();

const { db, pool } = databaseFromEnv();

try {
  await syncClubConfiguration(
    db,
    northsideAdapterFromEnv(),
    process.env.NORTHSIDE_BASE_URL || NORTHSIDE_BASE_URL,
  );
  await syncClubConfiguration(
    db,
    riversideAdapterFromEnv(),
    process.env.RIVERSIDE_BASE_URL || RIVERSIDE_BASE_URL,
  );
} finally {
  await pool.end();
}
