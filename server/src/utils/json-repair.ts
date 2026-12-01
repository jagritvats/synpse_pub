/**
 * Tolerant JSON parser for LLM-generated responses.
 * Handles code fences, leading/trailing prose, single-quoted strings,
 * unquoted property names, and trailing commas.
 *
 * Returns the parsed value, or null if no recoverable JSON was found.
 */
export function parseLooseJson<T = any>(raw: string): T | null {
  if (!raw) return null;

  // Strip common code fences
  let text = raw.replace(/```json|```/gi, "").trim();

  // Fast path
  try {
    return JSON.parse(text) as T;
  } catch {
    /* fall through */
  }

  // Trim to outermost braces/brackets
  const firstObj = text.indexOf("{");
  const firstArr = text.indexOf("[");
  let start = -1;
  let endChar = "";
  if (firstObj === -1 && firstArr === -1) return null;
  if (firstArr === -1 || (firstObj !== -1 && firstObj < firstArr)) {
    start = firstObj;
    endChar = "}";
  } else {
    start = firstArr;
    endChar = "]";
  }
  const end = text.lastIndexOf(endChar);
  if (start === -1 || end === -1 || end < start) return null;
  text = text.substring(start, end + 1);

  // Convert single-quoted property names: {'foo': → {"foo":
  text = text.replace(/([{,]\s*)'([^'\\]*(?:\\.[^'\\]*)*)'(\s*:)/g, '$1"$2"$3');
  // Convert single-quoted string values: : 'bar' → : "bar"
  text = text.replace(/:(\s*)'([^'\\]*(?:\\.[^'\\]*)*)'/g, ':$1"$2"');
  // Quote bare property names: {foo: → {"foo":
  text = text.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3');
  // Drop trailing commas
  text = text.replace(/,(\s*[}\]])/g, "$1");

  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
