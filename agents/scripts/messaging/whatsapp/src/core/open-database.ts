/**
 * open-database.ts — abre la base del bot. El CRM y los respaldos leen el mismo archivo: si uno lo tiene tomado justo al
 * confirmar, la escritura ESPERA en vez de fallar con «database is locked», y con WAL quien lee ya no frena a quien escribe.
 */
import { DatabaseSync } from "node:sqlite";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/index.ts";
import { nodeSqliteAdapter, sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";

/** Lo que una escritura espera a que otro proceso suelte la base. */
const WAIT_MS = 10_000;

export function openDatabase(path: string): Database {
  const file = new DatabaseSync(path);
  file.exec(`pragma busy_timeout = ${WAIT_MS}; pragma journal_mode = wal; pragma synchronous = normal;`);
  return sqliteDatabase(nodeSqliteAdapter(file));
}
