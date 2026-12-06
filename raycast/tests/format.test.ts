import { describe, expect, test } from "vitest";
import { formatDuration, ratingStars } from "../src/format";

describe("formatDuration", () => {
  test("minutes and zero-padded seconds", () => {
    expect(formatDuration(402000)).toBe("6:42");
    expect(formatDuration(61000)).toBe("1:01");
  });

  test("hour-long mixes get an hours part", () => {
    expect(formatDuration(3600000)).toBe("1:00:00");
    expect(formatDuration(3599000)).toBe("59:59");
  });

  test("missing or zero duration is null", () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(undefined)).toBeNull();
    expect(formatDuration(0)).toBeNull();
  });
});

describe("ratingStars", () => {
  test("filled and empty stars out of five", () => {
    expect(ratingStars(4)).toBe("★★★★☆");
    expect(ratingStars(1)).toBe("★☆☆☆☆");
    expect(ratingStars(5)).toBe("★★★★★");
  });

  test("unrated and out-of-range are null", () => {
    expect(ratingStars(null)).toBeNull();
    expect(ratingStars(undefined)).toBeNull();
    expect(ratingStars(0)).toBeNull();
    expect(ratingStars(6)).toBeNull();
  });
});
