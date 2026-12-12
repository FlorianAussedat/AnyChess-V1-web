/**
 * In-memory SQLite-ish driver for Node unit tests.
 * Supports the narrow SQL dialect used by openings corpus code only.
 */
import type { OpeningsSqlDatabase, SqlValue } from './OpeningsSqliteDatabase.ts';

type Row = Record<string, SqlValue>;

type Table = {
  columns: string[];
  rows: Row[];
  primaryKey: string;
};

function splitStatements(sql: string): string[] {
  return sql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('PRAGMA'));
}

export class MemoryOpeningsSqlDatabase implements OpeningsSqlDatabase {
  private readonly tables = new Map<string, Table>();
  private depth = 0;
  private snapshot: Map<string, Table> | null = null;

  async exec(sql: string): Promise<void> {
    for (const stmt of splitStatements(sql)) {
      await this.run(stmt);
    }
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<void> {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (/^CREATE TABLE IF NOT EXISTS/i.test(normalized)) {
      this.createTable(normalized);
      return;
    }
    if (/^CREATE INDEX IF NOT EXISTS/i.test(normalized)) return;
    if (/^DELETE FROM/i.test(normalized)) {
      this.deleteFrom(normalized, params);
      return;
    }
    if (/^INSERT INTO/i.test(normalized)) {
      this.insert(normalized, params);
      return;
    }
    if (/^UPDATE /i.test(normalized)) {
      this.update(normalized, params);
      return;
    }
    throw new Error(`MemoryOpeningsSqlDatabase: unsupported SQL: ${normalized.slice(0, 120)}`);
  }

  async getFirst<T extends Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<T | null> {
    const rows = await this.getAll<T>(sql, params);
    return rows[0] ?? null;
  }

  async getAll<T extends Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'PRAGMA user_version') return [{user_version:0}] as unknown as T[];
    if (normalized === 'PRAGMA foreign_key_list(files)')
      return [{table:'folders',from:'folder_id',to:'id'}] as unknown as T[];
    if (normalized === 'PRAGMA foreign_key_list(games)')
      return [{table:'game_folders',from:'folder_id',to:'id'}] as unknown as T[];
    if (normalized === 'PRAGMA foreign_key_check') return [];
    if (normalized.includes('FROM sqlite_master')) return [...this.tables.keys()].map(name => ({name})) as unknown as T[];
    const select = normalized.match(
      /^SELECT (.+) FROM (\w+)(?: WHERE (.+))?(?: ORDER BY (.+))?$/i,
    );
    if (!select) {
      throw new Error(`MemoryOpeningsSqlDatabase: unsupported SELECT: ${normalized.slice(0, 120)}`);
    }
    const [, colsRaw, tableName, whereRaw] = select;
    const table = this.tables.get(tableName);
    if (!table) return [];
    let rows = [...table.rows];
    if (whereRaw) {
      rows = rows.filter((row) => this.matchWhere(whereRaw, row, params));
    }
    if (colsRaw.trim() === '*') return rows as T[];
    if (/^key$/i.test(colsRaw.trim())) {
      return rows.map((r) => ({ key: r.key }) as unknown as T);
    }
    return rows as T[];
  }

  async withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    if (this.depth === 0) {
      this.snapshot = new Map(
        [...this.tables.entries()].map(([k, v]) => [
          k,
          { columns: [...v.columns], primaryKey: v.primaryKey, rows: v.rows.map((r) => ({ ...r })) },
        ]),
      );
    }
    this.depth += 1;
    try {
      const result = await fn(this);
      this.depth -= 1;
      if (this.depth === 0) this.snapshot = null;
      return result;
    } catch (error) {
      this.depth -= 1;
      if (this.depth === 0 && this.snapshot) {
        this.tables.clear();
        for (const [k, v] of this.snapshot) this.tables.set(k, v);
        this.snapshot = null;
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    this.tables.clear();
  }

  /** Test helper — force SQLITE_FULL-like failures. */
  failWrites = false;

  private createTable(sql: string): void {
    const match = sql.match(/CREATE TABLE IF NOT EXISTS (\w+) \((.+)\)/i);
    if (!match) throw new Error(`bad CREATE TABLE: ${sql}`);
    const name = match[1];
    if (this.tables.has(name)) return;
    const body = match[2];
    const columns: string[] = [];
    let primaryKey = 'id';
    for (const part of body.split(',')) {
      const bit = part.trim();
      if (/^FOREIGN KEY/i.test(bit) || /^PRIMARY KEY/i.test(bit)) continue;
      const col = bit.split(/\s+/)[0];
      if (!col) continue;
      columns.push(col);
      if (/PRIMARY KEY/i.test(bit)) primaryKey = col;
    }
    this.tables.set(name, { columns, rows: [], primaryKey });
  }

  private insert(sql: string, params: readonly SqlValue[]): void {
    if (this.failWrites) throw new Error('SQLITE_FULL database or disk is full');
    const match = sql.match(
      /^INSERT INTO (\w+) \((.+)\) VALUES \((.+)\)$/i,
    );
    if (!match) throw new Error(`bad INSERT: ${sql}`);
    const table = this.requireTable(match[1]);
    const cols = match[2].split(',').map((c) => c.trim());
    const row: Row = {};
    for (let i = 0; i < cols.length; i++) {
      row[cols[i]] = params[i] ?? null;
    }
    const pk = table.primaryKey;
    table.rows = table.rows.filter((r) => r[pk] !== row[pk]);
    table.rows.push(row);
  }

  private update(sql: string, params: readonly SqlValue[]): void {
    if (this.failWrites) throw new Error('SQLITE_FULL database or disk is full');
    const match = sql.match(/^UPDATE (\w+) SET (.+) WHERE (.+)$/i);
    if (!match) throw new Error(`bad UPDATE: ${sql}`);
    const table = this.requireTable(match[1]);
    const setParts = match[2].split(',').map((s) => s.trim());
    const where = match[3];
    // params: set values first, then where values
    const setCount = setParts.length;
    for (const row of table.rows) {
      if (!this.matchWhere(where, row, params.slice(setCount))) continue;
      for (let i = 0; i < setParts.length; i++) {
        const col = setParts[i].split('=')[0].trim();
        row[col] = params[i] ?? null;
      }
    }
  }

  private deleteFrom(sql: string, params: readonly SqlValue[]): void {
    if (this.failWrites) throw new Error('SQLITE_FULL database or disk is full');
    const match = sql.match(/^DELETE FROM (\w+)(?: WHERE (.+))?$/i);
    if (!match) throw new Error(`bad DELETE: ${sql}`);
    const table = this.requireTable(match[1]);
    if (!match[2]) {
      table.rows = [];
      return;
    }
    table.rows = table.rows.filter(
      (row) => !this.matchWhere(match[2], row, params),
    );
  }

  private matchWhere(where: string, row: Row, params: readonly SqlValue[]): boolean {
    const clauses = where.split(/\s+AND\s+/i).map((c) => c.trim());
    let paramIndex = 0;
    for (const clause of clauses) {
      const like = clause.match(/^(\w+) LIKE \?$/i);
      if (like) {
        const pattern = String(params[paramIndex++] ?? '');
        const value = String(row[like[1]] ?? '');
        if (pattern.endsWith('%')) {
          if (!value.startsWith(pattern.slice(0, -1))) return false;
        } else if (value !== pattern) return false;
        continue;
      }
      const eq = clause.match(/^(\w+) = \?$/i);
      if (eq) {
        if (row[eq[1]] !== params[paramIndex++]) return false;
        continue;
      }
      throw new Error(`unsupported WHERE clause: ${clause}`);
    }
    return true;
  }

  private requireTable(name: string): Table {
    const table = this.tables.get(name);
    if (!table) throw new Error(`unknown table ${name}`);
    return table;
  }
}
