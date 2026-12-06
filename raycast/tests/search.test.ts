import { describe, expect, test } from "vitest";
import { createCandidate, filterPool, parseQuickTags, parseRating, splitCandidates } from "../src/search";
import { Tag } from "../src/protocol";

const pool: Tag[] = [
  { id: 1, name: "house", color: "#0f0", count: 4 },
  { id: 2, name: "2am", color: "#00f", count: 9 },
  { id: 3, name: "vocal", color: "#f00", count: 1 },
  { id: 4, name: "deep house", color: "#0ff", count: 6 },
  { id: 5, name: "acid", color: "#ff0", count: 6 },
];

describe("filterPool", () => {
  test("empty query ranks by usage count", () => {
    expect(filterPool(pool, "").map((t) => t.name)).toEqual(["2am", "deep house", "acid", "house", "vocal"]);
  });

  test("prefix matches rank above other matches", () => {
    expect(filterPool(pool, "hou").map((t) => t.name)).toEqual(["house", "deep house"]);
  });

  test("matching is case-insensitive", () => {
    expect(filterPool(pool, "HOUSE").map((t) => t.name)).toEqual(["house", "deep house"]);
  });

  test("no match yields an empty list", () => {
    expect(filterPool(pool, "techno")).toEqual([]);
  });

  test("an exact match ranks first, above busier prefix matches", () => {
    const withDeep: Tag[] = [...pool, { id: 6, name: "deep", color: "#90f", count: 1 }];
    expect(filterPool(withDeep, "deep").map((t) => t.name)).toEqual(["deep", "deep house"]);
    expect(filterPool(withDeep, "DEEP").map((t) => t.name)).toEqual(["deep", "deep house"]);
  });

  test("every typed word must match, so suggestions survive multi-word typing", () => {
    expect(filterPool(pool, "deep ho").map((t) => t.name)).toEqual(["deep house"]);
    expect(filterPool(pool, "ho de").map((t) => t.name)).toEqual(["deep house"]);
    expect(filterPool(pool, "deep xyz")).toEqual([]);
  });
});

describe("splitCandidates", () => {
  test("spaces never split: multi-word text is one tag, not a multi-add", () => {
    expect(splitCandidates("house deep groove")).toBeNull();
    expect(splitCandidates("house")).toBeNull();
  });

  test("commas split into several tags", () => {
    expect(splitCandidates("house, deep")).toEqual(["house", "deep"]);
    expect(splitCandidates("late night, deep")).toEqual(["late night", "deep"]);
  });

  test("duplicate names collapse case-insensitively", () => {
    expect(splitCandidates("house, deep, House")).toEqual(["house", "deep"]);
  });

  test("empty text is not a multi-add", () => {
    expect(splitCandidates("   ")).toBeNull();
  });
});

describe("parseQuickTags", () => {
  test("text without commas is one tag, spaces kept", () => {
    expect(parseQuickTags("house")).toEqual(["house"]);
    expect(parseQuickTags("new test tag")).toEqual(["new test tag"]);
  });

  test("commas split into several tags", () => {
    expect(parseQuickTags("house, deep, groove")).toEqual(["house", "deep", "groove"]);
    expect(parseQuickTags("late night,")).toEqual(["late night"]);
  });

  test("repeated whitespace collapses inside a name", () => {
    expect(parseQuickTags("late   night")).toEqual(["late night"]);
  });

  test("empty text is no tags", () => {
    expect(parseQuickTags("   ")).toEqual([]);
  });
});

describe("parseRating", () => {
  test("#1 through #5 are ratings", () => {
    expect(parseRating("#1")).toBe(1);
    expect(parseRating("#5")).toBe(5);
    expect(parseRating(" #4 ")).toBe(4);
  });

  test("#0 clears the rating", () => {
    expect(parseRating("#0")).toBe(0);
  });

  test("everything else is not a rating", () => {
    expect(parseRating("#6")).toBeNull();
    expect(parseRating("#")).toBeNull();
    expect(parseRating("3")).toBeNull();
    expect(parseRating("#12")).toBeNull();
    expect(parseRating("house")).toBeNull();
    expect(parseRating("")).toBeNull();
  });
});

describe("createCandidate", () => {
  test("unknown text is offered as a new tag, trimmed", () => {
    expect(createCandidate("  late night ", pool)).toBe("late night");
  });

  test("an existing name is never offered, case-insensitively", () => {
    expect(createCandidate("House", pool)).toBeNull();
  });

  test("empty and comma-containing text is not offered", () => {
    expect(createCandidate("   ", pool)).toBeNull();
    expect(createCandidate("a,b", pool)).toBeNull();
  });
});
