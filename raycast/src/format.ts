// Pure display formatting. No Raycast imports.

/** "6:42" or "1:00:00"; null when the duration is missing or zero. */
export function formatDuration(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const totalSeconds = Math.round(ms / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** "★★★★☆" for a 1–5 rating; null when unrated or out of range. */
export function ratingStars(rating: number | null | undefined): string | null {
  if (!rating || !Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  return "★".repeat(rating) + "☆".repeat(5 - rating);
}
