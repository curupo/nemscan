import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Seed a database as the old id-keyed code left it, then let db.js open it.
const dir = mkdtempSync(join(tmpdir(), "nemscan-db-migrate-test-"));
process.env.NEMSCAN_DB_DIR = dir;

const seed = new DatabaseSync(join(dir, "cache.db"));
seed.exec(`
  CREATE TABLE namespaces (id INTEGER PRIMARY KEY, fqn TEXT NOT NULL, owner TEXT NOT NULL, height INTEGER NOT NULL);
  CREATE TABLE mosaics (id INTEGER PRIMARY KEY, namespace TEXT NOT NULL, name TEXT NOT NULL, creator TEXT NOT NULL,
    description TEXT, divisibility INTEGER NOT NULL DEFAULT 0, supply INTEGER NOT NULL DEFAULT 0,
    transferable INTEGER NOT NULL DEFAULT 1);
  INSERT INTO namespaces VALUES (1, 'sexy', 'O', 20), (2, 'sexy', 'O', 10);
  INSERT INTO mosaics (id, namespace, name, creator) VALUES
    (4066, 'sexy', '4', 'C'), (4538, 'sexy', '4', 'C'), (4065, 'sexy', '3', 'C');
`);
seed.close();

const { getCachedMosaics, getCachedNamespaces } = await import("../src/db.js");

test("opening an old database removes duplicate live rows", () => {
  assert.deepEqual(getCachedMosaics(10).map((m) => m.name).sort(), ["3", "4"]);
  assert.deepEqual(getCachedNamespaces(10).map((n) => n.height), [20]);
});
