---
title: Configuration
description: "Set up your first app, map Bloom values to its settings, and organize palettes inline or in files."
order: 3
group: Getting started
---

Bloom reads `~/.config/bloom/config.json` as JSON with support for comments and trailing commas. Run `bloom edit` to open it — Bloom uses `-e`, then `$VISUAL`, then `$EDITOR`. If the file is missing, Bloom creates it from the bundled starter config.

For a working example with before-and-after files, [try font syncing in a temporary home](./font-sync.md).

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
| `seeds` | Optional [global seed definitions](#seeds). Each name maps to a path or a pair of primary and fallback paths. |
| `petals` | Inline array of apps Bloom can edit. Optional when petals live in `~/.config/bloom/petals/*.json`. |
| `font.face` | Font family name. Targeted by `bloom apply -f`. |
| `font.size` | Font size. Targeted by `bloom apply -s`. |
| `theme.palette` | Active palette name. Targeted by `bloom apply -t`. May be empty when no mapping needs an active palette. |
| `theme.variant` | Palette variant name. Targeted by `bloom apply -v`. |
| `palettes` | Inline palette definitions keyed by name. Printed together with external palette files by `bloom peek -t`. |

Setting a value in `font` or `theme` has no effect on an app until a mapping uses that value. Bloom doesn’t install fonts or download themes.

Bloom computes `theme.active` in memory from the selected palette. If you select `catppuccin`, `theme.active.ghostty` reads the value at `palettes.catppuccin.ghostty`. Leave `theme.active` out of the saved config. Even an explicit `null` conflicts with the computed path.

Run `bloom peek theme.active` to see the entire selected palette. The [built-in paths and seeds](#built-in-paths-and-seeds) reference shows how to narrow the result to one petal or variant.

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

Bloom copies the complete selected palette into `theme.active` in memory. With `theme.palette` set to `"catppuccin"`, this is the `palettes.catppuccin` object.

- `theme.active.ghostty` reads `palettes.catppuccin.ghostty`, which is `"Catppuccin Mocha"`.
- `theme.active.zed.${theme.variant}` first substitutes `theme.variant`, then reads the nested key. For `theme.variant` set to `"regular"`, it reads `palettes.catppuccin.zed.regular`.
- `palettes.${theme.palette}.ghostty` reads the same value as `theme.active.ghostty` directly from the palette collection.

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

Run `bloom peek -t` to print the combined palette map from both sources. `bloom peek 'theme.active.ghostty'` prints `"Kanagawa Dragon"` for this selection. When you set `theme.variant` to `italic`, `bloom peek 'theme.active.zed.${theme.variant}'` prints `"Kanagawa Dragon Italic"`.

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

Bloom reads every direct `.json` file in `~/.config/bloom/palettes/` in filename order, combines them with any inline `palettes`, and uses the object whose filename matches `theme.palette`. Changing `theme.palette` to `"catppuccin"` switches to `palettes/catppuccin.json` without moving any data back into `config.json`. Add, edit, or remove each palette file independently. Run `bloom peek -t` to inspect all combined palette names, or `bloom peek 'theme.active.ghostty'` to check the selected value.

Two files cannot define the same palette name, and an external file also cannot duplicate an inline palette with the same name. Bloom reports both locations and stops until you rename or remove one definition.

## Seeds

A **seed** gives a source path a reusable name. Add a `seeds` object to `config.json` for shared definitions or to a petal for local ones. Edit these maps directly. Bloom reads them the next time you run a query or apply your settings.

For a single path, use a string such as `"family": "font.face"`. To supply an alternative when the selected value is missing, give the seed two paths named `path` and `fallback`. You can use both forms in the same map.

### Share a font across applications

Zed takes an object of font features. Ghostty takes a string. Give each app a default and add entries only for families that need different features. Here Lilex enables four features and every other family gets `calt`.

In `~/.config/bloom/config.json`, define a shared font and an inline Zed petal.

```json
{
    "font": {
        "face": "Lilex",
        "size": 13,
        "zed": {
            "features": {
                "default": { "calt": true },
                "Lilex": { "liga": true, "calt": true, "cv01": true, "cv02": true }
            }
        },
        "ghostty": {
            "features": {
                "default": "calt",
                "Lilex": "liga,calt,cv01,cv02"
            }
        }
    },
    "seeds": {
        "font_features": {
            "path": "font.${petal.name}.features.${font.face}",
            "fallback": "font.${petal.name}.features.default"
        }
    },
    "petals": [
        {
            "name": "zed",
            "path": "~/.config/zed/settings.json",
            "mappings": [
                { "from": "font.face", "to": "buffer_font_family" },
                { "from": "font.size", "to": "buffer_font_size" },
                { "from": "font_features", "to": "buffer_font_features" }
            ]
        }
    ]
}
```

In `~/.config/bloom/petals/ghostty.json`, use the same `font_features` seed. The filename supplies `ghostty` for `${petal.name}` in both paths.

```json
{
    "path": "~/.config/ghostty/config",
    "format": "ghostty",
    "mappings": [
        { "from": "font.face", "to": "font-family" },
        { "from": "font.size", "to": "font-size" },
        { "from": "font_features", "to": "font-feature" }
    ]
}
```

Preview the values before editing either application file.

| Command | Result |
| --- | --- |
| `bloom peek font.face` | `"Lilex"` |
| `bloom peek -p zed font_features` | `{ "liga": true, "calt": true, "cv01": true, "cv02": true }` |
| `bloom peek -p ghostty font_features` | `"liga,calt,cv01,cv02"` |
| `bloom peek font_features` | `undefined` because the seed needs a petal |

If Fira Code is installed, `bloom apply -f "Fira Code"` switches both apps and uses their defaults. Bloom saves the new family in `font.face`. The feature tables stay unchanged. To customize Fira Code for Zed alone, add a `"Fira Code"` entry under `font.zed.features`. Ghostty continues using its default.

The key `default` works because the fallback path names it explicitly. You can point `fallback` at any valid source path. See [how Bloom chooses a fallback](./dynamic-paths.md#seed-fallbacks) and [example command output](./commands.md#inspect-font-fallbacks).

### Scope and naming rules

- A global seed works in every petal. If either path uses `${petal.name}`, pass `--petal` when querying it.
- A local seed belongs to one petal and replaces the entire global user declaration of the same name in that scope. For example, add `"seeds": { "font_features": "font.zed.features.default" }` to the Zed petal to always use Zed’s default. Ghostty keeps using the global pair.
- Names start with an ASCII letter or underscore and continue with letters, digits or underscores. Bloom reserves `active_palette`, `petals`, effective root keys such as `font` and `palettes`, and the unsafe names `__proto__`, `prototype` and `constructor`.
- Use a nonblank path string or an object containing exactly `path` and `fallback`, both nonblank strings. Each path can start from ordinary config data or a computed path such as `theme.active`. Neither path can start with a seed name.
- Bloom checks declarations when building the effective view. It reads the target only when you use the seed, so an unused template can refer to a selection you have yet to make.

## Built-in paths and seeds

Run `bloom peek --defaults` to list the computed paths and predefined seeds that ship with Bloom. You can use either kind in `peek` or a mapping’s `from` field without adding a definition to your config.

| Name | Kind | Source template | Needs a petal name |
| --- | --- | --- | --- |
| `theme.active` | Computed path | `palettes.${theme.palette}` | No |
| `active_palette` | Predefined seed | `theme.active.${petal.name}` | Yes |

### Computed paths

Run this command to see every entry in the selected palette, including all variants each app defines.

```sh
bloom peek theme.active
```

With `catppuccin` selected in the [shared palette example](./dynamic-paths.md#share-one-theme-across-apps), Bloom prints the following object.

```json
{
  "starship": "catppuccin_mocha",
  "ghostty": "Catppuccin Mocha",
  "zed": {
    "regular": "Catppuccin Mocha",
    "italic": "Catppuccin Mocha Italic"
  }
}
```

The keys under `theme.active` come from your palette. You can query any of them directly, even if you haven’t configured the corresponding petal.

| Command | Result for this palette |
| --- | --- |
| `bloom peek theme.active.ghostty` | `"Catppuccin Mocha"` |
| `bloom peek theme.active.zed` | The object containing both Zed variants |
| `bloom peek 'theme.active.zed.${theme.variant}'` | `"Catppuccin Mocha Italic"` when `theme.variant` is `italic` |

Bloom computes `theme.active` in memory. If no palette is selected, `bloom peek theme.active` prints `undefined`. If a named palette is missing, check its spelling with `bloom peek theme.palette` and list the available palettes with `bloom peek -t`.

### Predefined seeds

The `active_palette` seed selects a single petal’s entry. A mapping supplies the name automatically. In a query, use `--petal` or `-p` with the exact inline name or external filename stem. Bloom treats a name containing dots as one key.

| Command | Result for this palette |
| --- | --- |
| `bloom peek -p ghostty active_palette` | `"Catppuccin Mocha"` |
| `bloom peek -p zed active_palette` | The same object as `bloom peek theme.active.zed` |
| `bloom peek -p zed 'active_palette.${theme.variant}'` | The selected Zed variant |

To preview what Zed will receive, copy the mapping’s `from` path into your query. Single quotes keep the shell from expanding the placeholder.

```json
{
    "name": "zed",
    "path": "~/.config/zed/settings.json",
    "mappings": [
        { "from": "active_palette.${theme.variant}", "to": "theme" }
    ]
}
```

```sh
bloom peek -p zed 'active_palette.${theme.variant}'
```

With `theme.variant` set to `italic`, this prints `"Catppuccin Mocha Italic"`. Without a petal context, `active_palette` is inactive. You can still use the full path `theme.active.zed.${theme.variant}`.

Bloom reserves predefined seed names in both global and petal scopes. Use `bloom peek --seeds` to see only your templates, or `bloom peek --defaults --seeds` to print the bundled definitions first and your own templates second. See [how computed paths and seeds resolve](./dynamic-paths.md#computed-paths-and-seeds) for details.

### Useful queries

| Command | What you can inspect |
| --- | --- |
| `bloom peek` | Saved configuration without computed values or external definitions |
| `bloom peek theme` | Theme settings and the computed palette, when selected |
| `bloom peek theme.palette theme.variant` | Selected palette name and variant, in order |
| `bloom peek theme.active` | All entries in the selected palette |
| `bloom peek -t` | All available palettes |
| `bloom peek font` | Font settings |
| `bloom peek -f` | All configured petals |
| `bloom peek -f -o mappings` | Petal definitions with mappings hidden |
| `bloom peek -p zed` | Zed’s complete petal definition |
| `bloom peek -p zed active_palette` | Zed’s entry in the selected palette |
| `bloom peek -s` | All user-defined seed templates |
| `bloom peek -p zed -s` | Global templates and Zed’s local templates |

## Petals

Each entry in `petals` links one app config file. Petals can stay inline in `config.json`, live in `~/.config/bloom/petals/<name>.json`, or mix both sources.

| Field | What it means |
| --- | --- |
| `name` | A label for the app, like `ghostty` or `starship`. Also names the backup folder, so keep names unique. Required inline; external petal files get it from the filename (if included, it must match). |
| `path` | The config file Bloom should edit. Use `~/` to start in your home directory. |
| `format` | Optional. One of `json`, `ghostty`, `toml`, or `shell`. When omitted or empty, Bloom guesses from the extension of `path`. |
| `seeds` | Optional [local seed definitions](#scope-and-naming-rules) for this petal. |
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

Each mapping’s `active_palette` uses that petal’s `name`: `ghostty` reads `theme.active.ghostty`, `starship` reads `theme.active.starship`, and `zed` reads `theme.active.zed.${theme.variant}`. Use distinct names for separate backup folders and unambiguous `--petal` queries. You can move any of these petals or palettes into their own files later without changing its mappings.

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

A matching `config.json` keeps shared values and can leave `petals` empty. Each petal can use the `active_palette` seed to read its own entry from the selected palette:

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

Bloom skips a starter petal when `name` and `path` are empty strings, `format` is absent or empty, `mappings` is an empty array and `seeds` is absent or an empty object.

Adding even one local seed means you must finish configuring that petal. Provide a nonblank name and path, at least one mapping with nonblank `from` and `to` strings, and a valid `seeds` map if present. You may omit `format` or leave it empty to infer the editor. Bloom checks these requirements before staging any app files.

## Preview, then apply

Check the font and the list of files Bloom will update. With the example above, the first command prints `"JetBrains Mono"`.

```sh
bloom peek 'font.face'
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
