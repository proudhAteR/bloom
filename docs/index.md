---
title: Introduction
description: "Use Bloom to update settings across apps from one shared config."
order: 1
group: Getting started
---

> [!WARNING]
> Bloom is still being built and under active development. Expect breaking changes to its config format and behavior between updates; there is no automatic migration yet.

Bloom is a command-line tool for sharing settings across apps. For example, your editor and terminal might use different keys for the same font. Store the font name once in Bloom and tell it where each app expects that value.

If you want to try this without touching your real settings, [sync a font in disposable Zed and Ghostty configs](./font-sync.md).

## How it works

1. [Install Bloom](./installation.md) on macOS or Linux with Git and Bun.
2. Run `bloom edit` to open [your config](./configuration.md). A **petal** links one existing app file to Bloom. Petals can live in the `petals` array in `config.json` or in `~/.config/bloom/petals/<name>.json`.
3. Run `bloom peek font.face` to check the saved font name. This only shows the source value. It doesn’t check the app file or show a diff.
4. Run `bloom apply` to update the linked config files.
5. Some apps pick up changes automatically. For others, [reload the configuration or restart the app](./how-apply-works.md#reloading-apps).

Here’s one entry for the `petals` array. Use the path to your own Ghostty file.

```json
{
    "name": "ghostty",
    "path": "~/.config/ghostty/config.ghostty",
    "format": "ghostty",
    "mappings": [{ "from": "font.face", "to": "font-family" }]
}
```

That mapping reads `font.face` from Bloom's config and writes it to `font-family` in `~/.config/ghostty/config.ghostty`.

## Ways to organize your config

- **Single file:** keep `palettes` and all petals in the `petals` array inside `config.json`. The array can contain as many petal objects as apps you want to update.
- **One file per petal or palette:** save each petal as `~/.config/bloom/petals/<name>.json` and each palette as `~/.config/bloom/palettes/<name>.json`. The filenames supply their names, so petal files can omit `name`.
- **Mixed:** combine inline entries with files in either folder. Bloom merges them in memory.

## Reuse paths with seeds

A [seed](./configuration.md#seeds) gives a path a name. For example, add `"seeds": { "family": "font.face" }` to your main config to use `family` in mappings and run `bloom peek family` to check its value. You can also keep a seed local to one petal.

Bloom provides `active_palette` for the selected palette’s entry for each app. In a Zed mapping, `active_palette.${theme.variant}` picks the current Zed variant.

```json
{
    "name": "zed",
    "path": "~/.config/zed/settings.json",
    "mappings": [
        { "from": "active_palette.${theme.variant}", "to": "theme" }
    ]
}
```

With this petal and a [palette configured](./dynamic-paths.md#share-one-theme-across-apps), preview the setting with `bloom peek -p zed 'active_palette.${theme.variant}'`. Run `bloom peek --seeds` to list your own definitions.

## Before you apply

Bloom supports [JSON, JSONC, Ghostty, TOML, and annotated shell files](./supported-formats.md). It prepares all edits before changing any app files, then backs up and writes each file in order. A write failure can leave some files updated. [Backups](./how-apply-works.md#backups) live in temporary storage and the next run can replace them.

## Where to next

- [Installation](./installation.md) — build Bloom and put it on your `PATH`.
- [Configuration](./configuration.md) — the config file, petals, and mappings.
- [Dynamic paths](./dynamic-paths.md) — reuse one value across petals.
- [How apply works](./how-apply-works.md) — staging, backups, symlinks, and failure behavior.
- [Commands](./commands.md) — every command, flag, and output rule.
- [Supported formats](./supported-formats.md) — how Bloom selects an editor and updates each file, including annotated shell files.
- [Files and environment](./files-and-environment.md) — config locations and environment variables.
- [Troubleshooting](./troubleshooting.md) — diagnose common errors.
- [Architecture](./architecture.md) — how the CLI and editors fit together.
- [Contributing](./contributing.md) — help Bloom learn new apps and formats.
