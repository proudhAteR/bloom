---
title: Configuration
description: "Set up your first app, map Bloom values to its settings, and organize palettes inline or in files."
order: 3
group: Getting started
---

Bloom reads `~/.config/bloom/config.json` as JSON with support for comments and trailing commas. Run `bloom edit` to open it — Bloom uses `-e`, then `$VISUAL`, then `$EDITOR`. If the file is missing, Bloom creates it from the bundled starter config.

## Starter config

```json
{
    "theme": {
        "palette": "",
        "variant": ""
    },
    "palettes": {},
    "font": {
        "face": "",
        "size": 13
    },
    "petals": [
        {
            "name": "",
            "path": "",
            "mappings": [],
            "format": ""
        }
    ]
}
```

## Top-level fields

The starter includes four sections. Bloom needs at least one petal either inline or in `~/.config/bloom/petals/` to update app files. You can add any other keys you need and use them as mapping sources.

| Field | Purpose |
| --- | --- |
| `petals` | Inline array of apps Bloom can edit. Optional when petals live in `~/.config/bloom/petals/*.json`. |
| `font.face` | Font family name. Targeted by `bloom apply -f`. |
| `font.size` | Font size. Targeted by `bloom apply -s`. |
| `theme.palette` | Active palette name. Targeted by `bloom apply -t`. May be empty when no mapping needs an active palette. |
| `theme.variant` | Palette variant name. Targeted by `bloom apply -v`. |
| `palettes` | Inline palette definitions keyed by name. Printed together with external palette files by `bloom peek -t`. |

Setting a value in `font` or `theme` has no effect on an app until a mapping uses that value. Bloom doesn’t install fonts or download themes.

`theme.active` is a computed alias for the selected entry in the combined top-level `palettes` object: `theme.active` means `palettes.${theme.palette}`. For example, when `theme.palette` is `"catppuccin"`, `theme.active.ghostty` reads the same value as `palettes.catppuccin.ghostty`. Bloom builds this alias in memory from `theme.palette` and the inline and external palette definitions. Never save `theme.active` in your config: Bloom rejects an explicitly saved `theme.active` instead of letting it shadow the computed value.

Inside a petal’s mappings, `active_palette` is a petal-scoped shorthand that resolves to the selected palette’s entry for that petal. See [The `active_palette` macro](#the-active_palette-macro) for expansion rules and examples.

## Configuration styles

Bloom supports single-file and multi-file setups. The mapping syntax is the same in every style:

- **Single file:** keep `palettes` and all petals in the `petals` array inside `config.json`. See [Multiple petals in one config file](#multiple-petals-in-one-config-file) and [Inline palettes](#inline-palettes).
- **Multiple files:** put each palette in `~/.config/bloom/palettes/<name>.json` and each petal in `~/.config/bloom/petals/<name>.json`. Filenames supply the palette and petal names. See [Multiple palette files](#multiple-palette-files) and [Multiple petal files](#multiple-petal-files).
- **Mixed:** keep some definitions inline and others in either folder. Bloom combines them whenever it builds the effective config.

## Palettes

Keep palette definitions inline, in one file per palette, or mix both. The mapping syntax stays the same for every storage choice.

### Inline palettes

```json
{
    "theme": { "palette": "catppuccin", "variant": "regular" },
    "palettes": {
        "catppuccin": {
            "ghostty": "Catppuccin Mocha",
            "zed": { "regular": "Example Regular", "italic": "Example Italic" }
        }
    },
    "petals": [{
        "name": "ghostty",
        "path": "~/.config/ghostty/config.ghostty",
        "format": "ghostty",
        "mappings": [{ "from": "active_palette", "to": "theme" }]
    }]
}
```

`theme.active` is a shortcut for the palette named by `theme.palette`, not an app-specific value. It is computed as `palettes.${theme.palette}`; with `theme.palette` set to `"catppuccin"` in the example, `theme.active` is the `palettes.catppuccin` object.

- `theme.active.ghostty` reads `palettes.catppuccin.ghostty`, which is `"Catppuccin Mocha"`.
- `theme.active.zed.${theme.variant}` first substitutes `theme.variant`, then reads the nested key. For `theme.variant` set to `"regular"`, it reads `palettes.catppuccin.zed.regular`.
- `palettes.${theme.palette}.ghostty` is the long form without the `theme.active` alias and reads the same value.

If a palette stores a direct app value such as `"zed": "Catppuccin Mocha"`, use `theme.active.zed` without a placeholder. The `${theme.variant}` step is only needed in the example because `zed` is a nested object keyed by variant.

Palette names are literal keys, even when they contain dots. Bloom never saves the computed `theme.active` object or copies external entries into the main config. Direct mappings such as `"from": "theme.palette"` keep working without any palette definitions or lookup.

### External palette files

To externalize a palette, move only the object inside its name to `~/.config/bloom/palettes/<name>.json`. For example, save the `catppuccin` object above as `~/.config/bloom/palettes/catppuccin.json`:

```json
{
    "ghostty": "Catppuccin Mocha",
    "zed": { "regular": "Example Regular", "italic": "Example Italic" }
}
```

Then remove the inline `catppuccin` entry from `palettes` (or remove `palettes` entirely if no inline palettes remain). The filename stem supplies the palette key, so `catppuccin.json` defines `catppuccin`. No `palettes` directory is required for inline-only use.

You can mix inline and external definitions. This config keeps `kanagawa` inline while `catppuccin.json` supplies the other palette:

```json
{
    "theme": { "palette": "kanagawa", "variant": "italic" },
    "palettes": {
        "kanagawa": {
            "ghostty": "Kanagawa Dragon",
            "zed": { "regular": "Kanagawa Dragon", "italic": "Kanagawa Dragon Italic" }
        }
    },
    "petals": [{
        "name": "ghostty",
        "path": "~/.config/ghostty/config.ghostty",
        "format": "ghostty",
        "mappings": [{ "from": "active_palette", "to": "theme" }]
    }]
}
```

Run `bloom peek -t` to print the combined palette map from both sources. `bloom peek -q 'theme.active.ghostty'` prints `"Kanagawa Dragon"` for this selection. When you set `theme.variant` to `italic`, `bloom peek -q 'theme.active.zed.${theme.variant}'` prints `"Kanagawa Dragon Italic"`.

External palette loading follows these rules:

- `~/.config/bloom/palettes` is optional. A missing or empty directory is valid, and Bloom never creates an empty directory just to read palettes.
- Bloom reads only direct `.json` files in filename order. Non-JSON files and subdirectories are ignored.
- The filename stem is the literal palette name, so `night.v2.json` defines `night.v2`.
- Each file contains one JSON object: the palette definition itself. Comments and trailing commas are allowed, just as in `config.json`.
- Palette files are read-only to Bloom. Bloom never rewrites or copies them into `config.json`.
- A duplicate palette name across inline and external sources is rejected with both locations. Rename or remove one definition.
- A malformed palette file, a non-object value, or an unreadable file or directory is reported by path. A missing optional directory is not an error.

### Multiple palette files

Create one file per palette in `~/.config/bloom/palettes/`. Each filename supplies the palette name, and each file contains only that palette’s definition.

```text
~/.config/bloom/
├── config.json
└── palettes/
    ├── catppuccin.json
    ├── kanagawa.json
    └── tokyo-night.json
```

To select `kanagawa`, point `theme.palette` at the filename stem and keep the palette values out of `config.json`:

```json
{
    "theme": { "palette": "kanagawa", "variant": "italic" },
    "petals": [{
        "name": "ghostty",
        "path": "~/.config/ghostty/config.ghostty",
        "format": "ghostty",
        "mappings": [{ "from": "active_palette", "to": "theme" }]
    }]
}
```

In this example, `palettes/kanagawa.json` might contain:

```json
{
    "ghostty": "Kanagawa Dragon",
    "zed": { "regular": "Kanagawa Dragon", "italic": "Kanagawa Dragon Italic" }
}
```

Bloom reads every direct `.json` file in `~/.config/bloom/palettes/` in filename order, combines them with any inline `palettes`, and uses the object whose filename matches `theme.palette`. Changing `theme.palette` to `"catppuccin"` switches to `palettes/catppuccin.json` without moving any data back into `config.json`. Add, edit, or remove each palette file independently. Run `bloom peek -t` to inspect all combined palette names, or `bloom peek -q 'theme.active.ghostty'` to check the selected value.

Two files cannot define the same palette name, and an external file also cannot duplicate an inline palette with the same name. Bloom reports both locations and stops until you rename or remove one definition.

## The `active_palette` macro

`active_palette` is a petal-scoped macro for reading the selected palette in a mapping’s `from` path. Bloom replaces the leading `active_palette` with `theme.active.<petal.name>` before it reads the value.

- In a petal named `ghostty`, `"from": "active_palette"` reads `theme.active.ghostty`.
- In a petal named `zed`, `"from": "active_palette.${theme.variant}"` reads `theme.active.zed.${theme.variant}` after `${theme.variant}` is substituted.
- In a petal named `fastfetch`, `"from": "active_palette.source"` reads `theme.active.fastfetch.source`.
- Because `theme.active` means `palettes.${theme.palette}`, these paths ultimately resolve against the selected palette, such as `palettes.catppuccin.zed.<variant>`.

```json
{
    "name": "zed",
    "path": "~/.config/zed/settings.json",
    "mappings": [
        { "from": "active_palette.${theme.variant}", "to": "theme" }
    ]
}
```

How the macro behaves:

- It expands only in a mapping’s `from` path while resolving that petal. `to`, petal `path`, and `${...}` placeholders do not use it.
- The petal name comes from inline `name` or the external filename stem (`zed.json` defines `zed`). A petal name containing dots is treated as one literal key.
- It works in inline petals, external petal files, and configurations with multiple petals. Each petal expands with its own name.
- `bloom peek -q` has no petal context, so query `theme.active.<app>` directly, such as `bloom peek -q 'theme.active.zed.${theme.variant}'`.
- If no palette is selected or the selected palette has no value for the petal name, `apply` fails before changing app files. Use `bloom peek -t` to check palettes and `bloom peek -q 'theme.active.<app>'` to check a value.

## Petals

Each entry in `petals` links one app config file. Petals can stay inline in `config.json`, live in `~/.config/bloom/petals/<name>.json`, or mix both sources.

| Field | What it means |
| --- | --- |
| `name` | A label for the app, like `ghostty` or `starship`. Also names the backup folder, so keep names unique. Required inline; external petal files get it from the filename (if included, it must match). |
| `path` | The config file Bloom should edit. Use `~/` to start in your home directory. |
| `format` | Optional. One of `json`, `ghostty`, `toml`, or `shell`. When omitted or empty, Bloom guesses from the extension of `path`. |
| `mappings` | A non-empty list of `{ "from", "to" }` pairs: the value to read from Bloom's config and the field or key to write in the app's file. |

The destination file must already exist. Use an absolute path or a path starting with `~/` so the result doesn’t depend on which directory you run Bloom from.

For [annotated shell files](./supported-formats.md#shell), set `"format": "shell"` and use the marker key as `to`. For example, `"to": "size"` updates the value in `FONT_SIZE=12  # bloom:size`.

### Multiple petals in one config file

The `petals` array can hold as many configured petals as you need. Each entry has its own `name`, `path`, optional `format`, and `mappings`, and Bloom applies them in array order. This single-file example updates three apps and uses `active_palette` in each petal:

```json
{
    "theme": { "palette": "catppuccin", "variant": "italic" },
    "palettes": {
        "catppuccin": {
            "ghostty": "Catppuccin Mocha",
            "starship": "catppuccin_mocha",
            "zed": { "regular": "Catppuccin Mocha", "italic": "Catppuccin Mocha Italic" }
        }
    },
    "font": { "face": "JetBrains Mono", "size": 13, "thick": true },
    "petals": [
        {
            "name": "ghostty",
            "path": "~/.config/ghostty/config",
            "format": "ghostty",
            "mappings": [
                { "from": "active_palette", "to": "theme" },
                { "from": "font.face", "to": "font-family" },
                { "from": "font.size", "to": "font-size" }
            ]
        },
        {
            "name": "starship",
            "path": "~/.config/starship.toml",
            "mappings": [
                { "from": "active_palette", "to": "palette" }
            ]
        },
        {
            "name": "zed",
            "path": "~/.config/zed/settings.json",
            "mappings": [
                { "from": "active_palette.${theme.variant}", "to": "theme" },
                { "from": "font.face", "to": "buffer_font_family" }
            ]
        }
    ]
}
```

Each mapping’s `active_palette` uses that petal’s `name`: `ghostty` reads `theme.active.ghostty`, `starship` reads `theme.active.starship`, and `zed` reads `theme.active.zed.${theme.variant}`. Keep petal names unique because they name backup folders and are used by the macro. You can move any of these petals or palettes into their own files later without changing its mappings.

### External petal files

To move a petal out of `config.json`, save its object as `~/.config/bloom/petals/<name>.json` and omit `name`:

```json
{
    "path": "~/.config/ghostty/config.ghostty",
    "format": "ghostty",
    "mappings": [
        { "from": "font.face", "to": "font-family" },
        { "from": "active_palette", "to": "theme" }
    ]
}
```

Saved as `ghostty.json`, this defines the petal named `ghostty`. Remove that petal from the inline `petals` array (or remove `petals` entirely if no inline petals remain). Bloom combines inline `petals` with files from `~/.config/bloom/petals/` in filename order whenever it builds an effective view for `peek` selections or `apply`.

External petal loading follows these rules:

- `~/.config/bloom/petals` is optional. A missing or empty directory is valid, and Bloom never creates an empty directory just to read petals.
- Bloom reads only direct `.json` files in filename order. Non-JSON files and subdirectories are ignored.
- The filename stem is the literal petal name, so `night.v2.json` defines a petal named `night.v2`. A `name` field inside the file is optional; if present it must match the filename stem.
- Each file contains one petal object with a nonblank `path`, optional `format`, and at least one mapping. Comments and trailing commas are allowed with the same policy as `config.json`.
- Petal files are read-only to Bloom. Bloom never rewrites them or copies their contents into `config.json`.
- A duplicate petal name across inline and external sources is rejected with both locations. Rename or remove one definition.
- A malformed petal file, invalid petal shape, or unreadable file or directory is reported by path. A missing optional directory is not an error.
- The starter inline blank petal is still allowed and skipped by `apply`. External petal files cannot be blank.

### Multiple petal files

Create as many petal files as apps you want to update. Each file holds one app definition, so you can add, remove, or share a petal without editing `config.json`.

```text
~/.config/bloom/
├── config.json
└── petals/
    ├── fastfetch.json
    ├── ghostty.json
    ├── starship.json
    └── zed.json
```

A matching `config.json` keeps shared values and can leave `petals` empty. Each petal can use the `active_palette` macro to read its own entry from the selected palette:

```json
{
    "theme": { "palette": "catppuccin", "variant": "italic" },
    "font": { "face": "JetBrains Mono", "size": 13, "thick": true },
    "petals": []
}
```

For example, `petals/ghostty.json` and `petals/zed.json` might be:

```json
{
    "path": "~/.config/ghostty/config",
    "format": "ghostty",
    "mappings": [
        { "from": "active_palette", "to": "theme" },
        { "from": "font.face", "to": "font-family" },
        { "from": "font.size", "to": "font-size" }
    ]
}
```

```json
{
    "path": "~/.config/zed/settings.json",
    "mappings": [
        { "from": "active_palette.${theme.variant}", "to": "theme" },
        { "from": "font.face", "to": "buffer_font_family" }
    ]
}
```

Each filename supplies the petal name: `ghostty.json` defines the petal `ghostty`, and its `active_palette` reads `theme.active.ghostty`. Bloom combines inline `petals` first, followed by files in `~/.config/bloom/petals/` sorted by filename, and applies them in that order. If two petals target the same app file, later petals start from the earlier petal’s staged edits. Run `bloom peek --flower` to inspect the combined list. Inline and external petals can be mixed, but their names must remain unique across both sources.

Here’s a complete config for Ghostty. Change the path to match [your Ghostty config](https://ghostty.org/docs/config) and choose a font you have installed. If you already use Bloom, add just the petal to your existing `petals` array and set `font.face`.

```json
{
    "font": { "face": "JetBrains Mono", "size": 13 },
    "petals": [
        {
            "name": "ghostty",
            "path": "~/.config/ghostty/config.ghostty",
            "format": "ghostty",
            "mappings": [{ "from": "font.face", "to": "font-family" }]
        }
    ]
}
```

Here, `from` reads `font.face` from Bloom and `to` writes it to Ghostty’s `font-family`. The example leaves Ghostty’s font size alone. To sync the size too, add `{ "from": "font.size", "to": "font-size" }` to `mappings`. See [How apply works](./how-apply-works.md) for petals that share a file.

## Blank petals and validation

`bloom apply` skips a petal only when it is completely blank: `name` is `""`, `path` is `""`, `format` is missing or `""`, and `mappings` is empty. The starter petal matches this, so you can leave it in place while you add others.

Once you fill in any field, the entry becomes a configured petal and must have:

- a non-blank `name` and `path`
- `format` either omitted, `""`, or a non-blank string
- at least one mapping, each with non-blank `from` and `to` strings.

If a partially filled petal fails these rules, `bloom apply` stops with `The Bloom config must define valid petals and mappings.` and leaves every app file alone.

## Preview, then apply

Check the font and the list of files Bloom will update. With the example above, the first command prints `"JetBrains Mono"`.

```sh
bloom peek -q 'font.face'
bloom peek --flower
```

For palette examples, `bloom peek -t` prints every combined palette definition. Check the values and paths look right, then update all linked apps. [Review the backup and failure behavior](./how-apply-works.md#failure-behavior) before you run this command.

```sh
bloom apply
```

You can override values on the fly too — for example, `bloom apply -f "JetBrains Mono"` resolves mappings with the new font, updates every petal, and saves the new font to Bloom's config only after every petal succeeds. Likewise, `bloom apply -t kanagawa -v italic` selects another palette and variant before resolving mappings.

## What's next

- [Dynamic paths](./dynamic-paths.md) — reuse one value across petals and select palette variants.
- [How apply works](./how-apply-works.md) — what happens during an apply and where backups live.
- [Supported formats](./supported-formats.md) — choose the right format for an app file.
- [Commands](./commands.md) — full CLI reference.
