function normalizeCategory(value) {
  return typeof value === "string" && value.trim()
    ? value.trim().toLowerCase()
    : "uncategorized";
}

function categoryLabel(value) {
  return typeof value === "string" && value.trim() ? value : "Uncategorized";
}

export function categoryOptions(recipes) {
  const labels = new Map();
  for (const recipe of recipes) {
    const label = categoryLabel(recipe.category);
    const key = normalizeCategory(recipe.category);
    if (!labels.has(key)) labels.set(key, label);
  }
  return [
    { value: "", label: "All Categories" },
    ...[...labels.entries()]
      .sort(([, left], [, right]) => left.localeCompare(right))
      .map(([value, label]) => ({ value, label })),
  ];
}

export function filterRecipes(items, query = "", category = "", getRecipe = (item) => item) {
  const normalizedQuery = String(query).trim().toLowerCase();
  return items.filter((item) => {
    const recipe = getRecipe(item);
    const matchesCategory = !category || normalizeCategory(recipe.category) === category;
    const searchable = `${recipe.name} ${categoryLabel(recipe.category)} ${(recipe.ingredients ?? []).join(" ")}`;
    return matchesCategory && searchable.toLowerCase().includes(normalizedQuery);
  });
}
