/**
 * Application JS entry for AnyChess Preview and AnyChess Dev.
 * Both variants boot the qualified SQLite product stack.
 */
const { assertSqlitePreviewEnv } = require('./lib/app/sqlitePreviewEnv.cjs');

assertSqlitePreviewEnv(process.env);
require('./sqlitePreview/entry.js');
