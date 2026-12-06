// Pure search/ranking logic for the tag suggestions. No Raycast imports.
import { Tag } from "./protocol";

/** Filter the pool by a query: an exact match first (so typing a tag's full
 * name and hitting Enter always adds that tag), then prefix matches, then
 * any tag containing every typed word — so suggestions keep narrowing while
 * a multi-word name is typed, in any word order ("ho de" finds "deep house").
 * The non-exact groups rank by usage count; an empty query is the whole pool
 * by count. */
export function filterPool(pool: Tag[], query: string): Tag[] {
  const q = query.trim().toLowerCase();
  const byCount = (a: Tag, b: Tag) => b.count - a.count;
  if (q === "") {
    return [...pool].sort(byCount);
  }
  const words = q.split(/\s+/);
  const matches = pool.filter((tag) => {
    const name = tag.name.toLowerCase();
    return words.every((word) => name.includes(word));
  });
  const exact = matches.filter((tag) => tag.name.toLowerCase() === q);
  const prefix = matches
    .filter((tag) => tag.name.toLowerCase() !== q && tag.name.toLowerCase().startsWith(q))
    .sort(byCount);
  const rest = matches
    .filter((tag) => tag.name.toLowerCase() !== q && !tag.name.toLowerCase().startsWith(q))
    .sort(byCount);
  return [...exact, ...prefix, ...rest];
}

/** Parse text into tag names. Only commas split ("house, deep"); text without
 * a comma is one tag, spaces and all ("new test tag"). Whitespace collapses,
 * duplicate names drop case-insensitively, first casing wins. */
export function parseQuickTags(text: string): string[] {
  return text
    .split(",")
    .map((segment) => segment.trim().replace(/\s+/g, " "))
    .filter((segment) => segment.length > 0)
    .reduce<string[]>((kept, name) => {
      const seen = kept.some((n) => n.toLowerCase() === name.toLowerCase());
      return seen ? kept : [...kept, name];
    }, []);
}

/** "#1"–"#5" as a star rating, "#0" as clear (0); anything else null. */
export function parseRating(text: string): number | null {
  const match = text.trim().match(/^#([0-5])$/);
  return match ? Number(match[1]) : null;
}

/** parseQuickTags, but only when it yields a real multi-add (two or more). */
export function splitCandidates(query: string): string[] | null {
  const names = parseQuickTags(query);
  return names.length >= 2 ? names : null;
}

/** The tag name to offer as "Create tag …", or null when the text is empty,
 * holds a comma (commas separate several tags) or names an existing tag. */
export function createCandidate(query: string, pool: Tag[]): string | null {
  const name = query.trim();
  if (name === "" || name.includes(",")) return null;
  const exists = pool.some((tag) => tag.name.toLowerCase() === name.toLowerCase());
  return exists ? null : name;
}
