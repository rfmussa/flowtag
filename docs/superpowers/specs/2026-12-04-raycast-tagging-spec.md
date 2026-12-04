# Raycast × FlowTag: Tag the Playing Track

Status: draft v2 · Owner: Renato · Target platform: macOS · Supersedes "Flowtag × Raycast × Player" draft v1

## 1. Goal

Tag whatever FlowTag is playing with one hotkey, from Raycast, without switching to the FlowTag window.

**Non-goals (v1):** a new CLI, a new database, a now-playing state file, bookmarks, content hashing, Windows/Linux, streaming-service integration. The browser half of the original idea (Bandcamp in Arc → Tangle) is deferred to v1.5, per the plan parked 2026-11-12 — it is a different write path (Tangle, not the FlowTag DB) and shares no code with this.

## 2. Why v2 replaces v1

Draft v1 specced a three-component greenfield system (now-playing file + `flowtag` CLI + new `items` database). FlowTag already ships the hard parts:

- The player and the DB live in **one process** — the FlowTag app's WebSocket server on `127.0.0.1:36913` (`onetagger-shared::PORT`, localhost-only).
- The server already pushes now-playing state to every client: on connect, each WS client immediately receives a `nowPlayingChanged` message with the current snapshot, position extrapolated by wall clock (`media.rs: snapshot_now_playing`).
- Tagging through `TrackAddTag` is the same handler the UI uses: `INSERT OR IGNORE` (idempotent), name normalization via `validate_tag_name`, `needs_flush = 1` so the background flusher writes the TAGS field into the file, edit-log event recorded, change broadcast to all windows, Tangle sync untouched.

A parallel tag store would bypass the TAGS flusher, Rekordbox export, and Tangle. A CLI adds nothing in v1: when the app is closed, nothing is playing, so "tag the current track" has no meaning — Raycast shows an empty state instead.

## 3. Architecture

```
┌──────────────────┐   ws://127.0.0.1:36913/ws   ┌─────────────────────────┐
│ Raycast extension│ ◀──────────────────────────▶ │ FlowTag app             │
│ (TS/React, Node) │                              │ player + WS server + DB │
└──────────────────┘                              │ + flusher + Tangle      │
                                                  └─────────────────────────┘
```

One new WS action on the server (§4.2); everything else exists today.

## 4. Contract: the WS protocol (existing, plus one action)

Messages are JSON text frames, `{"action": "<camelCase>", ...}`. There are no request ids: replies and broadcasts are action-named messages, and handler failures come back as `{"action": "error", "message": "…"}`. The extension sends one command per connection and matches on action names, which keeps correlation trivial.

### 4.1 Existing messages the extension uses

| Direction | Message | Notes |
|---|---|---|
| server → client | `nowPlayingChanged { playing, title, artist, positionMs, durationMs, path }` | Pushed on connect (snapshot) and on every player change. Empty `path` or no message ⇒ nothing playing. |
| client → server | `{ "action": "tagPoolLoad" }` → `tagPool { tags, groups }` | Tags carry `id, name, color, groupId, count`. Suggestions = pool sorted by `count` desc. |
| client → server | `{ "action": "trackAddTag", "trackId": N, "name": "…" }` → broadcast `trackTagsChanged { trackId, tagIds, newTag }` | Creates the tag if new. Idempotent. Triggers flusher + edit log. |
| client → server | `{ "action": "trackRemoveTag", "trackId": N, "tagId": M }` → `trackTagsChanged` | |

### 4.2 New action: `trackByPath` (the only server change)

`nowPlayingChanged` carries a `path`, but tagging needs a `trackId` and the track's current tags — and the only way to get them today is `tagTracksLoad`, which ships all ~20k rows. Add:

```json
→ { "action": "trackByPath", "path": "/Users/renato/Music/…/01 Title.flac" }
← { "action": "trackByPath", "track": { …DbTrack… } }      // includes id, tagIds, title, artist
← { "action": "trackByPath", "track": null }                // path not in the library
```

Implementation: one indexed SELECT in `onetagger-db::tracks` (`track_by_path`), one `Action` arm in `socket.rs`, one handler in `tagflow.rs` using `context.send` (reply to the asking client only, not broadcast). Unit test against a fixture DB.

`track: null` is a real state the extension must handle: the playing file may be outside the library folders (e.g. a Pioneer demo track). Show "Not in library" rather than failing.

### 4.3 Normalization and validation

Tag name rules live in `onetagger-db::tags::validate_tag_name` and are **not respecified here** — the extension sends raw user input and relies on the core, exactly like the UI does. The extension only splits its "new tags" text field on commas and trims, so tags may not contain commas (matching the UI's chip input).

## 5. Raycast extension

Stack: TypeScript, `@raycast/api`, `ws` (Raycast's Node runtime has no native WebSocket). Private extension, not for the Store.

### 5.1 Preferences

- `port`: default `36913`. No path preferences — there is no file contract.

### 5.2 Command: Tag Current Track (view, form)

**On open** (one connection, sequential):
1. Connect to `ws://127.0.0.1:36913/ws`. Connection refused ⇒ empty state "FlowTag isn't running".
2. Await the first `nowPlayingChanged` (timeout ~500 ms). Missing, `playing: false` with empty path, or empty `path` ⇒ empty state "Nothing playing".
3. Send `trackByPath` with that path. `track: null` ⇒ "Playing file isn't in the library".
4. Send `tagPoolLoad`; render.

**Form:** header shows artist — title. `Form.TagPicker` pre-selected with the track's current tags, items = pool sorted by count. A `Form.TextField` "New tags" (comma-separated) exists because TagPicker can't create new values — verify against the current Raycast API while building; if it can by now, drop the field.

**Submit:** diff picker selection against the tags loaded at open ⇒ a series of `trackAddTag` / `trackRemoveTag` calls **pinned to the `trackId` resolved at open**, never re-read at submit — if the track changed while the form was up, tags go on what the user was looking at. Await the matching `trackTagsChanged` echoes (or an `error` message), then success toast "Tagged: house, 2am" and close. Connection drop mid-submit ⇒ failure toast naming the tags not yet applied.

### 5.3 Rules

- Never open the SQLite DB directly; the WS server is the only interface.
- No shell-outs, no network beyond localhost.
- The connection is per-invocation: open on command launch, close on submit/cancel. No daemon, no reconnect loop.

## 6. Milestones

| # | Deliverable | Done when |
|---|---|---|
| M0 | `trackByPath` action | Action merged on `feat/flowtag` with a fixture-DB test; manually verified with `websocat` against the running app. |
| M1 | Tag Current Track | Hotkey → form shows the playing track in < 500 ms → submit → chips update live in the FlowTag window, TAGS field flushed to the file. |
| M2 (optional) | Search Library command | Raycast list over `tagTracksLoad` (or a leaner `trackSearch` action if 20k rows prove slow). Decide after M1 ships. |
| v1.5 (parked) | Browser half | Bandcamp-in-Arc → Tangle, per the 2026-11-12 plan. Separate spec when resumed. |

## 7. Acceptance criteria (v1 = M0–M1)

1. With a track playing, the Raycast command opens and shows the correct track in under 500 ms.
2. Submitted tags appear in the open FlowTag window without any refresh (they ride the existing broadcast).
3. Tags reach the file's TAGS field via the flusher and sync to Tangle — identical to a UI edit; nothing writes to Tangle directly.
4. Tagging the same track twice is a no-op, not a duplicate (existing `INSERT OR IGNORE`).
5. Paths with spaces, quotes, `&`, and non-ASCII work (JSON frames, no shell anywhere).
6. FlowTag not running, nothing playing, and file-not-in-library each show a distinct, clear empty state; none crashes.
7. Removing a tag from the form removes the chip in FlowTag and marks the track for flush.

## 8. Open questions

1. Should `trackByPath` fold into a single `remoteNowPlaying` round trip (snapshot + resolved track in one reply)? Only worth it if the two-step open misses the 500 ms budget.
2. M2 search: ship `tagTracksLoad` as-is or add a server-side `trackSearch { query, limit }`? Measure first.
3. Does the edit log want a distinct source marker for remote edits (e.g. "via Raycast" in the Journal)? Nice-to-have, not v1.
