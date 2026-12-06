import { describe, expect, test } from "vitest";
import { resolvePort } from "../src/config";

describe("resolvePort", () => {
  test("empty or missing preference falls back to 36913", () => {
    expect(resolvePort({})).toBe(36913);
    expect(resolvePort({ port: "  " })).toBe(36913);
  });

  test("a valid port is parsed", () => {
    expect(resolvePort({ port: "4111" })).toBe(4111);
  });

  test("garbage and out-of-range values are rejected", () => {
    expect(resolvePort({ port: "abc" })).toBeNull();
    expect(resolvePort({ port: "0" })).toBeNull();
    expect(resolvePort({ port: "70000" })).toBeNull();
    expect(resolvePort({ port: "36913.5" })).toBeNull();
  });
});
