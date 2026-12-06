// Contract test against the real FlowTag server (target/debug/onetagger --server)
// on an isolated $HOME with a fresh DB. Catches Rust <-> TS protocol drift that
// the mocked unit tests cannot. Opt in with FLOWTAG_CONTRACT=1: it needs the
// debug binary built and port 36913 free (quit the FlowTag app first).
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { FlowTagClient } from "../src/protocol";

const PORT = 36913;
const BINARY = join(__dirname, "..", "..", "target", "debug", "onetagger");
const DEMO_DIR = join(homedir(), "Music", "PioneerDJ", "Demo Tracks");
const DEMO_FILE = join(DEMO_DIR, "Demo Track 1.mp3");
const enabled = process.env.FLOWTAG_CONTRACT === "1";

describe.skipIf(!enabled)("contract: extension client against the real server", () => {
  let server: ChildProcess;
  let fakeHome: string;
  let ui: WebSocket;

  /** Send one action on the simulated-UI connection and await a reply action. */
  function uiRequest(message: object, replyAction: string): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${replyAction} reply in 15s`)), 15000);
      const onMessage = (data: WebSocket.RawData) => {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.action === replyAction) {
          clearTimeout(timer);
          ui.off("message", onMessage);
          resolve(msg);
        }
      };
      ui.on("message", onMessage);
      ui.send(JSON.stringify(message));
    });
  }

  beforeAll(async () => {
    if (!existsSync(BINARY)) throw new Error(`build the server first: cargo build -p onetagger (missing ${BINARY})`);
    if (!existsSync(DEMO_FILE)) throw new Error(`fixture missing: ${DEMO_FILE}`);

    fakeHome = mkdtempSync(join(tmpdir(), "flowtag-contract-"));
    server = spawn(BINARY, ["--server"], { env: { ...process.env, HOME: fakeHome }, stdio: "ignore" });

    // Wait until the websocket accepts connections
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const attempt = () => {
        const probe = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
        probe.once("open", () => {
          probe.close();
          resolve();
        });
        probe.once("error", () => {
          if (Date.now() > deadline) reject(new Error("server did not come up in 15s"));
          else setTimeout(attempt, 300);
        });
      };
      attempt();
    });

    // Simulated FlowTag UI: seed the library and publish player state
    ui = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    await new Promise<void>((resolve) => ui.once("open", () => resolve()));
    await uiRequest({ action: "tagFolderAdd", path: DEMO_DIR }, "tagFolders");
    await uiRequest({ action: "tagLibraryScan", full: true }, "tagTracks");
    ui.send(
      JSON.stringify({
        action: "nowPlaying",
        playing: true,
        title: "Demo Track 1",
        artist: "Loopmasters",
        positionMs: 1000,
        durationMs: 120000,
        path: DEMO_FILE,
      }),
    );
  }, 60000);

  afterAll(() => {
    ui?.close();
    server?.kill();
    if (fakeHome) rmSync(fakeHome, { recursive: true, force: true });
  });

  test("loadContext sees the published track with pool and tags", async () => {
    const client = await FlowTagClient.connect(PORT);
    const context = await client.loadContext();
    client.close();

    expect(context.nowPlaying?.path).toBe(DEMO_FILE);
    expect(context.track?.path).toBe(DEMO_FILE);
    expect(context.track?.title).toBe("Demo Track 1");
    // The demo files ship with TAGS already in them; the scan imports those
    expect(context.pool.length).toBeGreaterThan(0);
  }, 20000);

  test("applyChanges adds then removes a tag, visible via trackByPath", async () => {
    const client = await FlowTagClient.connect(PORT);
    const before = await client.loadContext();
    if (!before.track) throw new Error("expected a resolved track");

    await client.applyChanges(before.track.id, { add: ["contract-test"], removeTagIds: [] });
    client.close();

    const check = await FlowTagClient.connect(PORT);
    const after = await check.loadContext();
    if (!after.track) throw new Error("expected a resolved track");
    expect(after.track.tagIds.length).toBe(before.track.tagIds.length + 1);

    const addedId = after.track.tagIds.find((id) => !before.track!.tagIds.includes(id));
    await check.applyChanges(after.track.id, { add: [], removeTagIds: [addedId as number] });
    const restored = await check.loadContext();
    check.close();
    expect(restored.track?.tagIds).toEqual(before.track.tagIds);
  }, 20000);

  test("idempotent add: tagging the same name twice changes nothing the second time", async () => {
    const client = await FlowTagClient.connect(PORT);
    const before = await client.loadContext();
    if (!before.track) throw new Error("expected a resolved track");
    const existingName = before.pool.find((tag) => before.track!.tagIds.includes(tag.id))?.name;
    if (!existingName) throw new Error("expected the track to carry at least one tag");

    await client.applyChanges(before.track.id, { add: [existingName], removeTagIds: [] });
    const after = await client.loadContext();
    client.close();
    expect(after.track?.tagIds).toEqual(before.track.tagIds);
  }, 20000);
});
