/** Preview and Dev share the qualified SQLite product stack. */
function isSqliteProductVariant(variant = process.env.ANYCHESS_VARIANT, extraVariant) {
  const value = String(variant || extraVariant || '')
    .trim()
    .toLowerCase();
  return value === 'preview' || value === 'development' || value === 'sqlitepreview';
}

module.exports = { isSqliteProductVariant };
