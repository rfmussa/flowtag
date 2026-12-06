// FlowTag websocket protocol client. No Raycast imports: this module is unit-
// and contract-tested outside the Raycast runtime.
import WebSocket from "ws";

export interface NowPlaying {
  playing: boolean;
  title: string;
  artist: string;
  positionMs: number;
  durationMs: number;
  path: string;
}

export interface Track {
  id: number;
  path: string;
  title: string;
  artist: string;
  tagIds: number[];
  durationMs?: number | null;
  bpm?: number | null;
  key?: string | null;
  year?: number | null;
  /** Star rating 1–5, null/absent = unrated. */
  rating?: number | null;
  /** Staged for commit in FlowTag. */
  staged?: boolean;
  /** Marked skip in FlowTag's stage. */
  skip?: boolean;
  /** Unix seconds when committed as done, null/absent = not done. */
  doneAt?: number | null;
}

export interface Tag {
  id: number;
  name: string;
  color: string;
  count: number;
}

export interface SessionContext {
  /** null means nothing is playing (no snapshot, or an empty path). */
  nowPlaying: NowPlaying | null;
  /** null means nothing playing, or the playing file is not in the library. */
  track: Track | null;
  /** All known tags, most used first. Empty when nothing is playing. */
  pool: Tag[];
}

export interface TagChanges {
  add: string[];
  removeTagIds: number[];
}

/** Result of a single add/remove: the track's new tag ids, and the tag the
 * server created when the name was new. */
export interface TagMutation {
  tagIds: number[];
  newTag: Tag | null;
}

type Message = Record<string, unknown>;
type Waiter = {
  match: (msg: Message) => boolean;
  resolve: (msg: Message) => void;
  reject: (err: Error) => void;
};

const DEFAULT_TIMEOUT_MS = 5000;

/** Human message for a failed connect/load, keyed on what actually failed. */
export function describeUnavailable(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("unknown variant `trackByPath`")) {
    return "FlowTag is running an older build without trackByPath. Update FlowTag and try again.";
  }
  if (message.includes("not reachable")) {
    return "FlowTag isn't running. Open FlowTag and try again.";
  }
  return message;
}

export class FlowTagClient {
  private readonly socket: WebSocket;
  private readonly queue: Message[] = [];
  private readonly waiters: Waiter[] = [];
  private closedError: Error | null = null;
  /** The server pushes nowPlayingChanged once per connection (plus on player
   * changes); remember the latest so loadContext works more than once. */
  private lastSnapshot: Message | null = null;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data) => this.dispatch(JSON.parse(data.toString()) as Message));
    socket.on("close", () => this.failWaiters(new Error("FlowTag closed the connection")));
    socket.on("error", (err) => this.failWaiters(new Error(`FlowTag connection error: ${err.message}`)));
  }

  /** Connect to the FlowTag server on localhost. Rejects when it is not running. */
  static connect(port: number, options?: { timeoutMs?: number }): Promise<FlowTagClient> {
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { handshakeTimeout: timeoutMs });
      // The client must exist before "open": the snapshot push can arrive
      // in the same tick and would otherwise be lost.
      const client = new FlowTagClient(socket);
      socket.once("open", () => resolve(client));
      socket.once("error", (err) => reject(new Error(`FlowTag is not reachable on port ${port}: ${err.message}`)));
    });
  }

  /** The on-open sequence: snapshot -> resolve track -> load the tag pool. */
  async loadContext(options?: { nowPlayingTimeoutMs?: number }): Promise<SessionContext> {
    const snapshot =
      this.lastSnapshot ??
      (await this.waitFor((msg) => msg.action === "nowPlayingChanged", options?.nowPlayingTimeoutMs ?? 1500).catch(
        () => null,
      ));
    const nowPlaying = snapshot && String(snapshot.path ?? "") !== "" ? toNowPlaying(snapshot) : null;
    if (!nowPlaying) {
      return { nowPlaying: null, track: null, pool: [] };
    }

    this.send({ action: "trackByPath", path: nowPlaying.path });
    const trackReply = await this.waitFor((msg) => msg.action === "trackByPath", DEFAULT_TIMEOUT_MS);
    const track = trackReply.track ? (trackReply.track as Track) : null;

    this.send({ action: "tagPoolLoad" });
    const poolReply = await this.waitFor((msg) => msg.action === "tagPool", DEFAULT_TIMEOUT_MS);
    const pool = [...((poolReply.tags as Tag[]) ?? [])].sort((a, b) => b.count - a.count);

    return { nowPlaying, track, pool };
  }

  /** Add one tag by name (created if new). Resolves with the track's new state. */
  async addTag(trackId: number, name: string, options?: { timeoutMs?: number }): Promise<TagMutation> {
    this.send({ action: "trackAddTag", trackId, name });
    const echo = await this.awaitTagsChanged(trackId, options);
    return { tagIds: (echo.tagIds as number[]) ?? [], newTag: (echo.newTag as Tag | null) ?? null };
  }

  /** Remove one tag by id. Resolves with the track's remaining tag ids. */
  async removeTag(trackId: number, tagId: number, options?: { timeoutMs?: number }): Promise<TagMutation> {
    this.send({ action: "trackRemoveTag", trackId, tagId });
    const echo = await this.awaitTagsChanged(trackId, options);
    return { tagIds: (echo.tagIds as number[]) ?? [], newTag: null };
  }

  /** Toggle FlowTag's stage-skip on a track (the server auto-stages it).
   * stageSkip answers with a stageState broadcast that carries no per-track
   * flag, so re-read the track and return its fresh skip state. */
  async toggleSkip(trackId: number, path: string): Promise<boolean> {
    this.send({ action: "stageSkip", trackId });
    await this.waitFor((msg) => msg.action === "stageState", DEFAULT_TIMEOUT_MS);
    this.send({ action: "trackByPath", path });
    const reply = await this.waitFor((msg) => msg.action === "trackByPath", DEFAULT_TIMEOUT_MS);
    const track = reply.track as Track | null;
    return Boolean(track?.skip);
  }

  /** Set the star rating (1–5) or clear it (null); echoes the new value. */
  async setRating(trackId: number, rating: number | null): Promise<number | null> {
    this.send({ action: "tracksSetRating", trackIds: [trackId], rating });
    const echo = await this.waitFor(
      (msg) =>
        msg.action === "tracksRatingChanged" &&
        Array.isArray(msg.trackIds) &&
        (msg.trackIds as number[]).includes(trackId),
      DEFAULT_TIMEOUT_MS,
    );
    return (echo.rating as number | null) ?? null;
  }

  /** Apply a diff to one track, one operation at a time, awaiting each echo. */
  async applyChanges(trackId: number, changes: TagChanges, options?: { timeoutMs?: number }): Promise<void> {
    for (const name of changes.add) {
      await this.addTag(trackId, name, options);
    }
    for (const tagId of changes.removeTagIds) {
      await this.removeTag(trackId, tagId, options);
    }
  }

  private awaitTagsChanged(trackId: number, options?: { timeoutMs?: number }): Promise<Message> {
    return this.waitFor(
      (msg) => msg.action === "trackTagsChanged" && msg.trackId === trackId,
      options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
  }

  close(): void {
    this.socket.close();
  }

  private send(message: Message): void {
    this.socket.send(JSON.stringify(message));
  }

  private dispatch(message: Message): void {
    if (message.action === "nowPlayingChanged") {
      this.lastSnapshot = message;
    }
    const index = this.waiters.findIndex((w) => w.match(message) || message.action === "error");
    if (index === -1) {
      this.queue.push(message);
      return;
    }
    const [waiter] = this.waiters.splice(index, 1);
    if (message.action === "error") {
      waiter.reject(new Error(String(message.message ?? "FlowTag reported an error")));
    } else {
      waiter.resolve(message);
    }
  }

  private failWaiters(error: Error): void {
    this.closedError = this.closedError ?? error;
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(error);
    }
  }

  private waitFor(match: (msg: Message) => boolean, timeoutMs: number): Promise<Message> {
    const queued = this.queue.findIndex((msg) => match(msg));
    if (queued !== -1) {
      const [message] = this.queue.splice(queued, 1);
      return Promise.resolve(message);
    }
    if (this.closedError) {
      return Promise.reject(this.closedError);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((w) => w.resolve === settle);
        if (index !== -1) this.waiters.splice(index, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for FlowTag`));
      }, timeoutMs);
      const settle = (msg: Message) => {
        clearTimeout(timer);
        resolve(msg);
      };
      this.waiters.push({
        match,
        resolve: settle,
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }
}

function toNowPlaying(msg: Message): NowPlaying {
  return {
    playing: Boolean(msg.playing),
    title: String(msg.title ?? ""),
    artist: String(msg.artist ?? ""),
    positionMs: Number(msg.positionMs ?? 0),
    durationMs: Number(msg.durationMs ?? 0),
    path: String(msg.path ?? ""),
  };
}
