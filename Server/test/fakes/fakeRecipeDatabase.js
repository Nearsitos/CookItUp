export function createFakeRecipeDatabase({ collectionRows = [], detailRows = collectionRows, failure } = {}) {
  const calls = [];
  return {
    calls,
    async execute(sql, params = []) {
      calls.push({ sql, params: [...params] });
      if (failure) throw failure;

      const normalizedSql = sql.replace(/\s+/g, ' ').trim();
      if (!normalizedSql.includes('FROM recipes AS r')) {
        throw new Error(`Unrecognized fake SQL: ${normalizedSql}`);
      }
      if (normalizedSql.includes('WHERE r.id = ?')) {
        const [id] = params;
        const rows = detailRows.filter((row) => String(row.id) === String(id));
        rows.sort((left, right) => (left.position ?? -1) - (right.position ?? -1));
        return [rows.map((row) => ({ ...row }))];
      }
      if (params.length > 0) throw new Error('Collection query must not unexpectedly bind values');
      const rows = [...collectionRows].sort((left, right) => {
        const byRecipe = String(left.id).localeCompare(String(right.id));
        return byRecipe || (left.position ?? -1) - (right.position ?? -1);
      });
      return [rows.map((row) => ({ ...row }))];
    },
  };
}
