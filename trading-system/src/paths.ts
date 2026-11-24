import path from "node:path";
import { fileURLToPath } from "node:url";

const srcDir = path.dirname(fileURLToPath(import.meta.url));

export const rootDir = path.resolve(srcDir, "..");
export const fixturesDir = path.join(rootDir, "fixtures");
export const migrationsDir = path.join(rootDir, "migrations");
export const webDir = path.join(rootDir, "web");
