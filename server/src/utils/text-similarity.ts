/**
 * Lightweight text similarity utilities for deduplicating goals, memories, and inferences.
 */

/**
 * Normalize text for comparison: lowercase, strip punctuation, collapse whitespace.
 */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Generate character bigrams from text.
 */
function getBigrams(text: string): Set<string> {
  const bigrams = new Set<string>();
  const normalized = normalizeText(text);
  for (let i = 0; i < normalized.length - 1; i++) {
    bigrams.add(normalized.slice(i, i + 2));
  }
  return bigrams;
}

/**
 * Bigram-based Jaccard similarity between two strings. Returns 0-1.
 */
export function jaccardSimilarity(a: string, b: string): number {
  const bigramsA = getBigrams(a);
  const bigramsB = getBigrams(b);

  if (bigramsA.size === 0 && bigramsB.size === 0) return 1;
  if (bigramsA.size === 0 || bigramsB.size === 0) return 0;

  let intersection = 0;
  for (const bigram of bigramsA) {
    if (bigramsB.has(bigram)) intersection++;
  }

  const union = bigramsA.size + bigramsB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Deduplicate items by text similarity. Keeps first (higher-priority) occurrence.
 * Items should be pre-sorted by priority/score descending.
 *
 * @param items - Array of items to deduplicate
 * @param getText - Function to extract comparison text from an item
 * @param threshold - Jaccard similarity threshold above which items are considered duplicates (default 0.6)
 */
export function deduplicateByText<T>(
  items: T[],
  getText: (item: T) => string,
  threshold: number = 0.6
): T[] {
  const kept: T[] = [];
  const keptTexts: string[] = [];

  for (const item of items) {
    const text = getText(item);
    const isDuplicate = keptTexts.some(
      (keptText) => jaccardSimilarity(text, keptText) >= threshold
    );

    if (!isDuplicate) {
      kept.push(item);
      keptTexts.push(text);
    }
  }

  return kept;
}
