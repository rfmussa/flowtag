import {
  Action,
  ActionPanel,
  Color,
  Icon,
  Image,
  List,
  Toast,
  closeMainWindow,
  getPreferenceValues,
  openExtensionPreferences,
  showToast,
} from "@raycast/api";
import { useCachedState } from "@raycast/utils";
import { useCallback, useEffect, useState } from "react";
import { FlowTagClient, Tag, Track, describeUnavailable } from "./protocol";
import { formatDuration, ratingStars } from "./format";
import { resolvePort } from "./config";
import { createCandidate, filterPool, parseRating, splitCandidates } from "./search";

type Unavailable =
  | { kind: "invalid-port" }
  | { kind: "nothing-playing" }
  | { kind: "not-in-library"; path: string }
  | { kind: "error"; message: string };

type State =
  | { status: "loading" }
  | { status: "unavailable"; why: Unavailable }
  | { status: "ready"; track: Track; title: string; artist: string };

function statsLine(track: Track): string {
  return [
    ratingStars(track.rating),
    track.bpm ? `${track.bpm} BPM` : null,
    track.key || null,
    formatDuration(track.durationMs),
    track.year ? String(track.year) : null,
  ]
    .filter((part) => part !== null)
    .join("  ·  ");
}

function tagDot(tag: Tag) {
  return { source: Icon.CircleFilled, tintColor: tag.color || Color.SecondaryText };
}

function UnavailableView({ why, onRetry }: { why: Unavailable; onRetry: () => void }) {
  const retry = <Action title="Try Again" icon={Icon.ArrowClockwise} onAction={onRetry} />;
  switch (why.kind) {
    case "invalid-port":
      return (
        <List.EmptyView
          icon={Icon.Warning}
          title="Invalid port"
          description="Fix the FlowTag server port in the extension preferences."
          actions={
            <ActionPanel>
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            </ActionPanel>
          }
        />
      );
    case "nothing-playing":
      return (
        <List.EmptyView
          icon={Icon.Pause}
          title="Nothing playing"
          description="Start a track in FlowTag, then try again."
          actions={<ActionPanel>{retry}</ActionPanel>}
        />
      );
    case "not-in-library":
      return (
        <List.EmptyView
          icon={Icon.QuestionMark}
          title="Not in the library"
          description={`The playing file is not in a FlowTag folder:\n${why.path}`}
          actions={<ActionPanel>{retry}</ActionPanel>}
        />
      );
    case "error":
      return (
        <List.EmptyView
          icon={Icon.Plug}
          title="Can't reach FlowTag"
          description={why.message}
          actions={
            <ActionPanel>
              {retry}
              <Action.Open title="Open FlowTag" icon={Icon.AppWindow} target="/Applications/FlowTag.app" />
            </ActionPanel>
          }
        />
      );
  }
}

export default function TagCurrentTrack() {
  const [state, setState] = useState<State>({ status: "loading" });
  // Cached between runs: suggestions render instantly from the last pool
  // while the fresh context loads. Mutations are guarded until ready.
  const [pool, setPool] = useCachedState<Tag[]>("tag-pool", []);
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [searchText, setSearchText] = useState("");
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const port = resolvePort(getPreferenceValues<{ port?: string }>());

  const load = useCallback(async () => {
    if (port === null) {
      setState({ status: "unavailable", why: { kind: "invalid-port" } });
      return;
    }
    setState({ status: "loading" });
    try {
      const client = await FlowTagClient.connect(port);
      try {
        const context = await client.loadContext();
        setPool(context.pool);
        if (!context.nowPlaying) {
          setState({ status: "unavailable", why: { kind: "nothing-playing" } });
          return;
        }
        if (!context.track) {
          setState({ status: "unavailable", why: { kind: "not-in-library", path: context.nowPlaying.path } });
          return;
        }
        setTagIds(context.track.tagIds);
        setState({
          status: "ready",
          track: context.track,
          title: context.track.title || context.nowPlaying.title,
          artist: context.track.artist || context.nowPlaying.artist,
        });
      } finally {
        client.close();
      }
    } catch (error) {
      setState({ status: "unavailable", why: { kind: "error", message: describeUnavailable(error) } });
    }
  }, [port, setPool]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.status === "unavailable") {
    return (
      <List navigationTitle="Tag Current Track">
        <UnavailableView why={state.why} onRetry={load} />
      </List>
    );
  }

  const applied = new Set(tagIds);
  const shown = filterPool(pool, searchText);
  // In the track's own tag order, not pool order.
  const currentTags = tagIds
    .map((id) => pool.find((tag) => tag.id === id))
    .filter((tag): tag is Tag => tag !== undefined);
  const ratingCmd = state.status === "ready" ? parseRating(searchText) : null;
  const candidate = state.status === "ready" && ratingCmd === null ? createCandidate(searchText, pool) : null;
  const multi = state.status === "ready" && ratingCmd === null ? splitCandidates(searchText) : null;
  const typing = searchText.trim() !== "";

  /** Keep Enter aimed at what's being typed: selection moves to the best
   * suggestion as the text changes (a #n rating command wins outright). */
  function handleSearchChange(text: string) {
    setSearchText(text);
    if (text.trim() === "") {
      setSelectedId("tags");
      return;
    }
    if (parseRating(text) !== null) {
      setSelectedId("rate");
      return;
    }
    const top = filterPool(pool, text)[0];
    setSelectedId(
      top ? `tag-${top.id}` : splitCandidates(text) ? "multi-add" : createCandidate(text, pool) ? "create" : undefined,
    );
  }

  async function applyRating(value: number) {
    if (state.status !== "ready" || port === null) return;
    const rating = value === 0 ? null : value;
    try {
      const client = await FlowTagClient.connect(port);
      let echoed: number | null;
      try {
        echoed = await client.setRating(state.track.id, rating);
      } finally {
        client.close();
      }
      setState({ ...state, track: { ...state.track, rating: echoed } });
      setSearchText("");
      setSelectedId("tags");
      await showToast({
        style: Toast.Style.Success,
        title: echoed ? `Rated ${ratingStars(echoed)}` : "Rating cleared",
      });
    } catch (error) {
      await showToast({ style: Toast.Style.Failure, title: "Rating failed", message: describeUnavailable(error) });
    }
  }

  async function mutate(run: (client: FlowTagClient) => Promise<void>) {
    if (state.status !== "ready" || port === null) return;
    try {
      const client = await FlowTagClient.connect(port);
      try {
        await run(client);
      } finally {
        client.close();
      }
      setSearchText("");
      setSelectedId("tags");
    } catch (error) {
      await showToast({ style: Toast.Style.Failure, title: "Tagging failed", message: describeUnavailable(error) });
    }
  }

  function addTags(names: string[]) {
    return mutate(async (client) => {
      if (state.status !== "ready") return;
      for (const name of names) {
        const result = await client.addTag(state.track.id, name);
        setTagIds(result.tagIds);
        if (result.newTag) {
          const created = result.newTag;
          setPool((previous) => (previous.some((tag) => tag.id === created.id) ? previous : [...previous, created]));
        }
      }
    });
  }

  function addTag(name: string) {
    return addTags([name]);
  }

  function removeTag(tagId: number) {
    return mutate(async (client) => {
      if (state.status !== "ready") return;
      const result = await client.removeTag(state.track.id, tagId);
      setTagIds(result.tagIds);
    });
  }

  async function toggleSkip() {
    if (state.status !== "ready" || port === null) return;
    try {
      const client = await FlowTagClient.connect(port);
      let skipped: boolean;
      try {
        skipped = await client.toggleSkip(state.track.id, state.track.path);
      } finally {
        client.close();
      }
      setState({ ...state, track: { ...state.track, skip: skipped } });
      await showToast({
        style: Toast.Style.Success,
        title: skipped ? "Skipped" : "Unskipped",
        message: skipped ? "Commit happens in FlowTag" : undefined,
      });
    } catch (error) {
      await showToast({ style: Toast.Style.Failure, title: "Skip failed", message: describeUnavailable(error) });
    }
  }

  const skipAction =
    state.status === "ready" ? (
      <Action
        title={state.track.skip ? "Unskip Track" : "Skip Track"}
        icon={Icon.Forward}
        shortcut={{ modifiers: ["cmd"], key: "s" }}
        onAction={toggleSkip}
      />
    ) : null;

  function rowFor(tag: Tag) {
    const isApplied = applied.has(tag.id);
    return (
      <List.Item
        key={tag.id}
        id={`tag-${tag.id}`}
        icon={isApplied ? { source: Icon.CheckCircle, tintColor: tag.color || Color.Green } : tagDot(tag)}
        title={tag.name}
        accessories={isApplied ? [{ text: "on this track — ⌘⌫ removes" }] : []}
        actions={
          <ActionPanel>
            {isApplied ? (
              <Action
                title="Already on This Track"
                icon={Icon.Checkmark}
                onAction={() => {
                  setSearchText("");
                  setSelectedId("tags");
                }}
              />
            ) : (
              <Action title="Add Tag" icon={Icon.Plus} onAction={() => addTag(tag.name)} />
            )}
            {isApplied && (
              <Action
                title="Remove Tag"
                icon={Icon.Minus}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["cmd"], key: "delete" }}
                onAction={() => removeTag(tag.id)}
              />
            )}
            {skipAction}
          </ActionPanel>
        }
      />
    );
  }

  const trackActions = (
    <ActionPanel>
      <Action title="Done" icon={Icon.CheckCircle} onAction={() => closeMainWindow()} />
      {currentTags.length > 0 && (
        <ActionPanel.Submenu title="Remove Tag" icon={Icon.Minus} shortcut={{ modifiers: ["cmd"], key: "delete" }}>
          {currentTags.map((tag) => (
            <Action
              key={tag.id}
              title={tag.name}
              icon={tagDot(tag)}
              style={Action.Style.Destructive}
              onAction={() => removeTag(tag.id)}
            />
          ))}
        </ActionPanel.Submenu>
      )}
      {skipAction}
      <Action.Open
        title="Open FlowTag"
        icon={Icon.AppWindow}
        target="/Applications/FlowTag.app"
        shortcut={{ modifiers: ["cmd"], key: "o" }}
      />
      <Action
        title="Reload Track"
        icon={Icon.ArrowClockwise}
        shortcut={{ modifiers: ["cmd"], key: "r" }}
        onAction={load}
      />
    </ActionPanel>
  );

  const thumbUrl =
    state.status === "ready" ? `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(state.track.path)}` : "";

  const badges =
    state.status === "ready"
      ? [
          ...(state.track.skip ? [{ tag: { value: "skip", color: Color.Orange } }] : []),
          ...(state.track.doneAt ? [{ tag: { value: "done", color: Color.Green } }] : []),
        ]
      : [];
  const chips =
    currentTags.length > 0
      ? currentTags.map((tag) => ({ tag: { value: tag.name, color: tag.color || Color.SecondaryText } }))
      : [{ text: "no tags yet — type to add" }];

  return (
    <List
      isLoading={state.status === "loading"}
      navigationTitle={state.status === "ready" ? `${state.artist} — ${state.title}` : "Tag Current Track"}
      searchBarPlaceholder="Type a tag, Enter adds — commas add several, #1–#5 rates"
      filtering={false}
      searchText={searchText}
      onSearchTextChange={handleSearchChange}
      selectedItemId={selectedId}
      onSelectionChange={(id) => setSelectedId(id ?? undefined)}
    >
      <List.EmptyView icon={Icon.Tag} title="Nothing matches" description="Keep typing, or add a comma to split." />
      {/* The track lives in the section header: static text, never selectable.
          At rest the one row under it carries the art and the tag chips;
          typing swaps it for ranked suggestions (exact match first, selection
          follows the typed text so Enter always adds), then multi-add and
          create. */}
      <List.Section
        title={state.status === "ready" ? `${state.title} — ${state.artist}` : undefined}
        subtitle={state.status === "ready" ? statsLine(state.track) : undefined}
      >
        {!typing && state.status === "ready" && (
          <List.Item
            key="tags"
            id="tags"
            icon={{ source: thumbUrl, fallback: Icon.Music, mask: Image.Mask.RoundedRectangle }}
            title=""
            accessories={[...badges, ...chips]}
            actions={trackActions}
          />
        )}
        {typing && ratingCmd !== null && (
          <List.Item
            key="rate"
            id="rate"
            icon={{ source: Icon.Star, tintColor: Color.Yellow }}
            title={ratingCmd === 0 ? "Clear Rating" : `Rate ${ratingStars(ratingCmd)}`}
            actions={
              <ActionPanel>
                <Action
                  title={ratingCmd === 0 ? "Clear Rating" : "Set Rating"}
                  icon={Icon.Star}
                  onAction={() => applyRating(ratingCmd)}
                />
              </ActionPanel>
            }
          />
        )}
        {typing && ratingCmd === null && shown.map(rowFor)}
      </List.Section>
      {multi !== null && (
        <List.Item
          key="multi-add"
          id="multi-add"
          icon={Icon.Tag}
          title={`Add ${multi.length} tags: ${multi.join(", ")}`}
          actions={
            <ActionPanel>
              <Action title="Add All" icon={Icon.Plus} onAction={() => addTags(multi)} />
              {skipAction}
            </ActionPanel>
          }
        />
      )}
      {candidate !== null && (
        <List.Item
          key="create"
          id="create"
          icon={Icon.PlusCircle}
          title={`Create tag “${candidate}”`}
          actions={
            <ActionPanel>
              <Action title="Create and Add" icon={Icon.Plus} onAction={() => addTag(candidate)} />
              {skipAction}
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}
