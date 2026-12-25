const keys = ['concise', 'minimal', 'restructure'];
const storageKey = 'isogrammer-choice-counts-v1';

export function normalizeCounts(value) {
  return Object.fromEntries(keys.map(key => {
    const n = value?.[key];
    return [key, Number.isSafeInteger(n) && n > 0 ? Math.min(n, 10000) : 0];
  }));
}

export function readCounts() {
  try { return normalizeCounts(JSON.parse(localStorage.getItem(storageKey))); }
  catch { return normalizeCounts(); }
}

// A single available strategy is not a choice. Store only counts after Word accepts the edit.
export function recordChoice(key, alternatives) {
  const choices = new Set(alternatives.filter(item => keys.includes(item)));
  if (!choices.has(key) || choices.size < 2) return;
  const counts = readCounts();
  if (counts[key] >= 100) {
    for (const k of keys) counts[k] = Math.floor(counts[k] / 2);
  }
  counts[key]++;
  try { localStorage.setItem(storageKey, JSON.stringify(counts)); }
  catch { /* A disabled store must not interfere with applying edits. */ }
}

export function resetCounts() {
  localStorage.removeItem(storageKey);
}
