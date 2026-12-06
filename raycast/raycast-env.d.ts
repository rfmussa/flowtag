/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** FlowTag server port - Port of FlowTag's local websocket server. */
  "port": string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `tag-current-track` command */
  export type TagCurrentTrack = ExtensionPreferences & {}
  /** Preferences accessible in the `quick-tag` command */
  export type QuickTag = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `tag-current-track` command */
  export type TagCurrentTrack = {}
  /** Arguments passed to the `quick-tag` command */
  export type QuickTag = {
  /** house, deep */
  "tags": string
}
}

