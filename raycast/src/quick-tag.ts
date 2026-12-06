// Quick Tag: a no-view command that tags the current track straight from
// Raycast root search ("Quick Tag house deep") and confirms with a HUD.
import { LaunchProps, Toast, getPreferenceValues, showHUD, showToast } from "@raycast/api";
import { FlowTagClient, describeUnavailable } from "./protocol";
import { resolvePort } from "./config";
import { parseQuickTags } from "./search";

interface QuickTagArguments {
  tags: string;
}

async function fail(message: string): Promise<void> {
  await showToast({ style: Toast.Style.Failure, title: "Quick Tag failed", message });
}

export default async function QuickTag(props: LaunchProps<{ arguments: QuickTagArguments }>) {
  const names = parseQuickTags(props.arguments.tags);
  if (names.length === 0) {
    await fail("Type at least one tag, e.g. “house” or “house, late night”.");
    return;
  }

  const port = resolvePort(getPreferenceValues<{ port?: string }>());
  if (port === null) {
    await fail("Invalid port in the extension preferences.");
    return;
  }

  try {
    const client = await FlowTagClient.connect(port);
    try {
      const context = await client.loadContext();
      if (!context.nowPlaying) {
        await fail("Nothing is playing in FlowTag.");
        return;
      }
      if (!context.track) {
        await fail(`The playing file is not in the library: ${context.nowPlaying.path}`);
        return;
      }
      for (const name of names) {
        await client.addTag(context.track.id, name);
      }
      const artist = context.track.artist || context.nowPlaying.artist;
      const title = context.track.title || context.nowPlaying.title;
      await showHUD(`✓ ${names.join(", ")} — ${artist} · ${title}`);
    } finally {
      client.close();
    }
  } catch (error) {
    await fail(describeUnavailable(error));
  }
}
