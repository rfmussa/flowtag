import { afterEach, describe, expect, test } from "vitest";
import { startMockServer, MockServer } from "./mock-server";
import { describeUnavailable, FlowTagClient } from "../src/protocol";

const NOW_PLAYING = {
  action: "nowPlayingChanged",
  playing: true,
  title: "Demo Track 1",
  artist: "Loopmasters",
  positionMs: 1000,
  durationMs: 200000,
  path: "/music/Demo Track 1.mp3",
};

const TRACK = {
  id: 7,
  path: "/music/Demo Track 1.mp3",
  title: "Demo Track 1",
  artist: "Loopmasters",
  tagIds: [1, 3],
  durationMs: 402000,
  bpm: 124,
  key: "8A",
  year: 2021,
  rating: 4,
};

const POOL = {
  action: "tagPool",
  tags: [
    { id: 1, name: "house", color: "#0f0", count: 4 },
    { id: 2, name: "2am", color: "#00f", count: 9 },
    { id: 3, name: "vocal", color: "#f00", count: 1 },
  ],
  groups: [],
};

let server: MockServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function openClient(): Promise<FlowTagClient> {
  if (!server) throw new Error("start the mock server first");
  return FlowTagClient.connect(server.port);
}

describe("loadContext", () => {
  test("returns the playing track with its pool sorted by count", async () => {
    server = await startMockServer({
      onConnect: [NOW_PLAYING],
      replies: {
        trackByPath: () => [{ action: "trackByPath", track: TRACK }],
        tagPoolLoad: () => [POOL],
      },
    });
    const client = await openClient();
    const context = await client.loadContext();
    client.close();

    expect(context.nowPlaying?.path).toBe("/music/Demo Track 1.mp3");
    expect(context.track?.id).toBe(7);
    expect(context.track?.tagIds).toEqual([1, 3]);
    expect(context.track?.bpm).toBe(124);
    expect(context.track?.key).toBe("8A");
    expect(context.track?.year).toBe(2021);
    expect(context.track?.rating).toBe(4);
    expect(context.track?.durationMs).toBe(402000);
    expect(context.pool.map((t) => t.name)).toEqual(["2am", "house", "vocal"]);
    expect(server.received.find((m) => m.action === "trackByPath")?.path).toBe("/music/Demo Track 1.mp3");
  });

  test("a paused track is still a taggable context", async () => {
    server = await startMockServer({
      onConnect: [{ ...NOW_PLAYING, playing: false }],
      replies: {
        trackByPath: () => [{ action: "trackByPath", track: TRACK }],
        tagPoolLoad: () => [POOL],
      },
    });
    const client = await openClient();
    const context = await client.loadContext();
    client.close();
    expect(context.track?.id).toBe(7);
  });

  test("no snapshot within the timeout means nothing playing", async () => {
    server = await startMockServer({ onConnect: [] });
    const client = await openClient();
    const context = await client.loadContext({ nowPlayingTimeoutMs: 100 });
    client.close();

    expect(context.nowPlaying).toBeNull();
    expect(context.track).toBeNull();
    expect(server.received).toHaveLength(0);
  });

  test("an empty path means nothing playing", async () => {
    server = await startMockServer({ onConnect: [{ ...NOW_PLAYING, playing: false, path: "" }] });
    const client = await openClient();
    const context = await client.loadContext({ nowPlayingTimeoutMs: 100 });
    client.close();

    expect(context.nowPlaying).toBeNull();
    expect(context.track).toBeNull();
  });

  test("a path outside the library resolves to a null track, pool still loaded", async () => {
    server = await startMockServer({
      onConnect: [NOW_PLAYING],
      replies: {
        trackByPath: () => [{ action: "trackByPath", track: null }],
        tagPoolLoad: () => [POOL],
      },
    });
    const client = await openClient();
    const context = await client.loadContext();
    client.close();

    expect(context.nowPlaying?.path).toBe("/music/Demo Track 1.mp3");
    expect(context.track).toBeNull();
    expect(context.pool).toHaveLength(3);
  });

  test("a second loadContext on the same connection reuses the snapshot", async () => {
    server = await startMockServer({
      onConnect: [NOW_PLAYING],
      replies: {
        trackByPath: () => [{ action: "trackByPath", track: TRACK }],
        tagPoolLoad: () => [POOL],
      },
    });
    const client = await openClient();
    await client.loadContext();
    const again = await client.loadContext({ nowPlayingTimeoutMs: 100 });
    client.close();

    expect(again.nowPlaying?.path).toBe("/music/Demo Track 1.mp3");
    expect(again.track?.id).toBe(7);
  });

  test("connect rejects when nothing listens on the port", async () => {
    await expect(FlowTagClient.connect(1)).rejects.toThrow();
  });
});

describe("setRating", () => {
  test("sends tracksSetRating and returns the echoed rating", async () => {
    server = await startMockServer({
      replies: {
        tracksSetRating: () => [{ action: "tracksRatingChanged", trackIds: [7], rating: 4 }],
      },
    });
    const client = await openClient();
    const rating = await client.setRating(7, 4);
    client.close();

    expect(rating).toBe(4);
    const sent = server.received.find((m) => m.action === "tracksSetRating");
    expect(sent?.trackIds).toEqual([7]);
    expect(sent?.rating).toBe(4);
  });

  test("null clears and echoes null", async () => {
    server = await startMockServer({
      replies: {
        tracksSetRating: () => [{ action: "tracksRatingChanged", trackIds: [7], rating: null }],
      },
    });
    const client = await openClient();
    const rating = await client.setRating(7, null);
    client.close();

    expect(rating).toBeNull();
    expect(server.received.find((m) => m.action === "tracksSetRating")?.rating).toBeNull();
  });
});

describe("toggleSkip", () => {
  test("sends stageSkip, waits for stageState, returns the fresh skip flag", async () => {
    server = await startMockServer({
      replies: {
        stageSkip: () => [{ action: "stageState", ready: 0, total: 1 }],
        trackByPath: () => [{ action: "trackByPath", track: { ...TRACK, skip: true, staged: true } }],
      },
    });
    const client = await openClient();
    const skipped = await client.toggleSkip(7, "/music/Demo Track 1.mp3");
    client.close();

    expect(skipped).toBe(true);
    expect(server.received.find((m) => m.action === "stageSkip")?.trackId).toBe(7);
  });

  test("toggling back reports false", async () => {
    server = await startMockServer({
      replies: {
        stageSkip: () => [{ action: "stageState", ready: 0, total: 0 }],
        trackByPath: () => [{ action: "trackByPath", track: { ...TRACK, skip: false } }],
      },
    });
    const client = await openClient();
    const skipped = await client.toggleSkip(7, "/music/Demo Track 1.mp3");
    client.close();

    expect(skipped).toBe(false);
  });
});

describe("applyChanges", () => {
  test("sends one add per name and one remove per id, awaiting each echo", async () => {
    server = await startMockServer({
      onConnect: [NOW_PLAYING],
      replies: {
        trackAddTag: (msg) => [{ action: "trackTagsChanged", trackId: msg.trackId, tagIds: [1, 3, 9] }],
        trackRemoveTag: (msg) => [{ action: "trackTagsChanged", trackId: msg.trackId, tagIds: [3, 9] }],
      },
    });
    const client = await openClient();
    await client.applyChanges(7, { add: ["deep", "late night"], removeTagIds: [1] });
    client.close();

    const sent = server.received.map((m) => [m.action, m.name ?? m.tagId]);
    expect(sent).toEqual([
      ["trackAddTag", "deep"],
      ["trackAddTag", "late night"],
      ["trackRemoveTag", 1],
    ]);
    expect(server.received.every((m) => m.trackId === 7)).toBe(true);
  });

  test("ignores echoes for other tracks while waiting for its own", async () => {
    server = await startMockServer({
      onConnect: [],
      replies: {
        trackAddTag: (msg) => [
          { action: "trackTagsChanged", trackId: 999, tagIds: [] },
          { action: "trackTagsChanged", trackId: msg.trackId, tagIds: [9] },
        ],
      },
    });
    const client = await openClient();
    await expect(client.applyChanges(7, { add: ["deep"], removeTagIds: [] })).resolves.toBeUndefined();
    client.close();
  });

  test("rejects with the server's message on an error action", async () => {
    server = await startMockServer({
      onConnect: [],
      replies: {
        trackAddTag: () => [{ action: "error", message: "Invalid tag name" }],
      },
    });
    const client = await openClient();
    await expect(client.applyChanges(7, { add: ["x"], removeTagIds: [] })).rejects.toThrow("Invalid tag name");
    client.close();
  });

  test("rejects when no echo arrives within the timeout", async () => {
    server = await startMockServer({ onConnect: [], replies: { trackAddTag: () => [] } });
    const client = await openClient();
    await expect(
      client.applyChanges(7, { add: ["deep"], removeTagIds: [] }, { timeoutMs: 100 }),
    ).rejects.toThrow(/timed out/i);
    client.close();
  });
});

describe("addTag / removeTag", () => {
  test("addTag resolves with the track's new tagIds and the created tag", async () => {
    server = await startMockServer({
      onConnect: [],
      replies: {
        trackAddTag: (msg) => [
          {
            action: "trackTagsChanged",
            trackId: msg.trackId,
            tagIds: [1, 3, 9],
            newTag: { id: 9, name: "deep", color: "#123", count: 1 },
          },
        ],
      },
    });
    const client = await openClient();
    const result = await client.addTag(7, "deep");
    client.close();
    expect(result.tagIds).toEqual([1, 3, 9]);
    expect(result.newTag?.name).toBe("deep");
  });

  test("addTag of an existing tag carries no newTag", async () => {
    server = await startMockServer({
      onConnect: [],
      replies: {
        trackAddTag: (msg) => [{ action: "trackTagsChanged", trackId: msg.trackId, tagIds: [1, 3], newTag: null }],
      },
    });
    const client = await openClient();
    const result = await client.addTag(7, "house");
    client.close();
    expect(result.tagIds).toEqual([1, 3]);
    expect(result.newTag).toBeNull();
  });

  test("removeTag resolves with the track's remaining tagIds", async () => {
    server = await startMockServer({
      onConnect: [],
      replies: {
        trackRemoveTag: (msg) => [{ action: "trackTagsChanged", trackId: msg.trackId, tagIds: [3] }],
      },
    });
    const client = await openClient();
    const result = await client.removeTag(7, 1);
    client.close();
    expect(result.tagIds).toEqual([3]);
  });
});

describe("describeUnavailable", () => {
  test("an unknown-variant error means the running FlowTag build is too old", () => {
    const err = new Error("unknown variant `trackByPath`, expected one of `init`, `exit`");
    expect(describeUnavailable(err)).toMatch(/older build|too old|update FlowTag/i);
  });

  test("a connection error means FlowTag is not running", () => {
    const err = new Error("FlowTag is not reachable on port 36913: connect ECONNREFUSED");
    expect(describeUnavailable(err)).toMatch(/isn't running/i);
  });

  test("any other error keeps its own message", () => {
    expect(describeUnavailable(new Error("Invalid tag name"))).toContain("Invalid tag name");
  });
});

