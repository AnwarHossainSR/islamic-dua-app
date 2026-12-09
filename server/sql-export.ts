import type { Client } from '@libsql/client';

function identifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}
function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (value instanceof ArrayBuffer || value instanceof Uint8Array)
    return `X'${Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value).toString('hex')}'`;
  const text = String(value);
  if (text.includes('\0')) return `CAST(X'${Buffer.from(text).toString('hex')}' AS TEXT)`;
  return `'${text.replaceAll("'", "''")}'`;
}

/** Consistent, portable snapshot including schema, indexes and all persisted data. */
export async function exportSql(client: Client): Promise<string> {
  const tx = await client.transaction('read');
  try {
    const tables = (
      await tx.execute(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid"
      )
    ).rows;
    const indexes = (
      await tx.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY rowid"
      )
    ).rows;
    const chunks = [
      '-- Islamic Dua App: SQLite / Turso import\n-- Private: may contain accounts, password hashes and personal data.\n-- Import into a NEW EMPTY database.\nPRAGMA foreign_keys = OFF;\nBEGIN TRANSACTION;',
    ];
    for (const table of tables) chunks.push(`${table.sql};`);
    for (const table of tables) {
      if (table.name === 'webauthn_challenges') continue; // Challenges expire and must never migrate.
      const result = await tx.execute(`SELECT * FROM ${identifier(String(table.name))}`);
      for (const row of result.rows)
        chunks.push(
          `INSERT INTO ${identifier(String(table.name))} (${result.columns.map(identifier).join(', ')}) VALUES (${result.columns.map((c) => literal(row[c])).join(', ')});`
        );
    }
    for (const index of indexes) chunks.push(`${index.sql};`);
    chunks.push('COMMIT;\nPRAGMA foreign_keys = ON;\n');
    await tx.commit();
    return chunks.join('\n\n');
  } finally {
    tx.close();
  }
}
