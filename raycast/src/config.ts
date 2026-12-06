// Shared preference parsing. No Raycast imports.

export interface PortPreferences {
  port?: string;
}

/** The FlowTag server port from preferences: 36913 when unset, null when invalid. */
export function resolvePort(preferences: PortPreferences): number | null {
  const raw = (preferences.port ?? "").trim();
  if (raw === "") return 36913;
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}
