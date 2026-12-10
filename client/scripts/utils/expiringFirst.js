// Ranks recipes so the ones that use up food about to expire come first.
// "About to expire" matches the app's "Expiring soon" alerts: today through
// 3 days from now. Food that has already expired isn't promoted; suggesting
// recipes for spoiled food would be the wrong nudge.
import { daysUntil, isISODate } from "./dates.js";

export const EXPIRING_WINDOW_DAYS = 3;
// Only recipes you have at least this much of (pantry match %) move up; a
// recipe that needs 12 more ingredients isn't a good way to use up eggs.
export const MIN_MATCH_TO_PROMOTE = 50;

const normalizedName = (name) => String(name ?? "").trim().toLowerCase();

// The pantry items a recipe would use up that expire within the window,
// soonest first: [{ name, days }]. `hits` are the recipe ingredients the
// pantry has (as recipeMatch returns them).
export function expiringItemsUsed(hits, inventory, today = new Date()) {
  const wanted = new Set(hits.map(normalizedName));
  const soonest = new Map(); // ingredient -> fewest days left
  for (const item of inventory) {
    const key = normalizedName(item.name);
    if (!wanted.has(key) || !(Number(item.quantity) > 0) || !isISODate(item.expiryDate)) continue;
    const days = daysUntil(item.expiryDate, today);
    if (days < 0 || days > EXPIRING_WINDOW_DAYS) continue;
    if (!soonest.has(key) || days < soonest.get(key).days)
      soonest.set(key, { name: item.name, days });
  }
  return [...soonest.values()].sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
}

// Sort comparator: recipes using expiring food first, the soonest expiry
// first, then the one using up more expiring items. 0 when neither uses any
// (so the existing order, like pantry match, decides).
export function compareExpiringUse(a, b) {
  const aDays = a.length ? a[0].days : Infinity;
  const bDays = b.length ? b[0].days : Infinity;
  if (aDays !== bDays) return aDays - bDays;
  return b.length - a.length;
}

// "Uses spinach (expires tomorrow)" / "Uses spinach and eggs (expire within
// 3 days)". Empty string when nothing is expiring.
export function expiringUseLabel(items) {
  if (!items.length) return "";
  const names = items.map((item) => item.name.toLowerCase());
  const list =
    names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  if (items.length === 1) {
    const { days } = items[0];
    const when = days === 0 ? "expires today" : days === 1 ? "expires tomorrow" : `expires in ${days} days`;
    return `Uses ${list} (${when})`;
  }
  const first = items[0].days;
  const when = first === 0 ? "first one expires today" : first === 1 ? "first one expires tomorrow" : `expire within ${items.at(-1).days} days`;
  return `Uses ${list} (${when})`;
}

// The expiring items that count for ranking: none unless the recipe is a
// realistic way to use them up (see MIN_MATCH_TO_PROMOTE).
export function promotedExpiring({ expiring, percent }) {
  return percent >= MIN_MATCH_TO_PROMOTE ? expiring : [];
}
