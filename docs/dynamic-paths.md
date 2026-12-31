---
title: Dynamic paths
description: "Use seeds, placeholders and computed paths to select settings for each app."
order: 4
group: Guides
---

Starship and Ghostty can share a palette even though the same theme goes by `catppuccin_mocha` in one app and `Catppuccin Mocha` in the other. Bloom can look up the right value for each application using a single selection.

## Computed paths and seeds

Run `bloom peek --defaults` to inspect the templates Bloom embeds in the executable from `config/default-seeds.json`. The placeholders stay visible even when a palette is selected.

```json
{
  "computed": {
    "theme.active": "palettes.${theme.palette}"
  },
  "seeds": {
    "active_palette": "theme.active.${petal.name}"
  }
}
```

| | Computed path | Seed |
| --- | --- | --- |
| Example | `theme.active` | `active_palette` |
| When Bloom resolves it | Once when it builds the effective config | When a source path starts with the seed name |
| Visible in a parent read | Yes. Try `bloom peek theme` with a selected palette. | No. A seed adds no data to its parent. |
| Can a placeholder read it? | Yes, like any other config value | Placeholders only look up data and never expand seeds |
| Can I define one? | Only Bloom defines computed paths | Yes, globally or inside a petal |

To see what the templates select, run `bloom peek theme.active` for the whole palette or `bloom peek -p zed active_palette` for Zed’s entry. Use `bloom peek --seeds` to inspect [your own aliases](./configuration.md#seeds). Bloom keeps computed values in memory and never saves resolved values or bundled definitions to its config.

## Seed fallbacks

The [shared font example](./configuration.md#share-a-font-across-applications) uses one seed to select each app’s features. For `bloom peek -p zed font_features` with Fira Code selected, Bloom follows these steps.

1. Expand `path` to `font.zed.features.Fira Code`. A missing or invalid selector such as an empty `font.face` stops the query here.
2. Read the expanded path. Any existing JSON value wins, including `false`, `0`, `""` and `null`.
3. If the target is absent, expand and read `fallback` in the same petal context. Here `font.zed.features.default` supplies `{ "calt": true }`. If both targets are absent, the error names [both attempted paths](./troubleshooting.md#both-seed-targets-are-missing).
4. Read any suffix from the chosen value. For example, `bloom peek -p zed font_features.cv01` prints `undefined` for Fira Code because the default contains only `calt`.

Bloom chooses one complete value. If you add `"Fira Code": { "liga": true }`, then `font_features.calt` is missing for that family even though the default defines it. A missing static child prints `undefined` in a query and fails a required mapping.

Bloom validates both templates up front and reads fallback selectors only when needed. If either template uses `${petal.name}`, the seed needs a petal context. A malformed template or a named but unavailable palette still produces an error when checked.

## Follow a lookup

For the Zed petal below, `bloom peek -p zed 'active_palette.${theme.variant}'` follows these steps.

1. Bloom reads `theme.palette` and copies the selected palette into `theme.active` on the effective config.
2. The leading `active_palette` seed uses `zed` as the literal value of `${petal.name}`. Its target is the object at `theme.active.zed`.
3. Bloom reads `theme.variant` from the config root. With `regular` selected, it reads the `regular` child of that object and returns `"Catppuccin Mocha"`.

This order matters. If the object exists but a static child such as `active_palette.absent` is missing, a query prints `undefined`. If an interpolated suffix selects a missing child, the query fails with the expanded path. A mapping needs a value in either case.

## Share one theme across apps

Adjust the paths to match your existing files. Define the named [Starship palettes](https://starship.rs/config/) in `starship.toml` and check the names of your installed Ghostty themes and Zed themes. This example keeps both palettes inline and selects a variant:

```json
{
    "theme": {
        "palette": "catppuccin",
        "variant": "regular"
    },
    "palettes": {
        "catppuccin": {
            "starship": "catppuccin_mocha",
            "ghostty": "Catppuccin Mocha",
            "zed": {
                "regular": "Catppuccin Mocha",
                "italic": "Catppuccin Mocha Italic"
            }
        },
        "kanagawa": {
            "starship": "kanagawa_dragon",
            "ghostty": "Kanagawa Dragon",
            "zed": {
                "regular": "Kanagawa Dragon",
                "italic": "Kanagawa Dragon Italic"
            }
        }
    },
    "petals": [
        {
            "name": "starship",
            "path": "~/.config/starship.toml",
            "mappings": [
                { "from": "active_palette", "to": "palette" }
            ]
        },
        {
            "name": "ghostty",
            "path": "~/.config/ghostty/config.ghostty",
            "format": "ghostty",
            "mappings": [
                { "from": "active_palette", "to": "theme" }
            ]
        },
        {
            "name": "zed",
            "path": "~/.config/zed/settings.json",
            "mappings": [
                { "from": "active_palette.${theme.variant}", "to": "theme" }
            ]
        }
    ]
}
```

You can also move a palette to its own file without changing any mapping. For example, save the `kanagawa` object as `~/.config/bloom/palettes/kanagawa.json`:

```json
{
    "starship": "kanagawa_dragon",
    "ghostty": "Kanagawa Dragon",
    "zed": {
        "regular": "Kanagawa Dragon",
        "italic": "Kanagawa Dragon Italic"
    }
}
```

Then remove `kanagawa` from the inline `palettes` object. Repeat this for each palette you want to externalize: `catppuccin.json` and `kanagawa.json` can both live under `~/.config/bloom/palettes/`, and selecting either one is just a `theme.palette` change. The filename stem supplies the key, and mixed inline and external definitions are combined when Bloom reads the config. External files use the same JSON-with-comments and trailing-comma syntax as `config.json`, and Bloom never modifies them. See [Palettes](./configuration.md#palettes) for the full file rules, multiple-file examples, and duplicate handling.

## Preview with peek

With the example saved, run these queries. Single quotes keep the shell from interpreting the placeholder.

```sh
bloom peek 'theme.active.starship'
bloom peek -p zed 'active_palette.${theme.variant}'
bloom peek -t
```

The first query prints `"catppuccin_mocha"`. With `theme.variant` set to `regular`, the second prints `"Catppuccin Mocha"`. If you change `theme.variant` to `italic`, the same query prints `"Catppuccin Mocha Italic"`. `bloom peek -t` lists every palette from inline and external sources:

```json
{
    "catppuccin": {
        "starship": "catppuccin_mocha",
        "ghostty": "Catppuccin Mocha",
        "zed": {
            "regular": "Catppuccin Mocha",
            "italic": "Catppuccin Mocha Italic"
        }
    },
    "kanagawa": {
        "starship": "kanagawa_dragon",
        "ghostty": "Kanagawa Dragon",
        "zed": {
            "regular": "Kanagawa Dragon",
            "italic": "Kanagawa Dragon Italic"
        }
    }
}
```

To check the same Zed value without petal context, run `bloom peek 'theme.active.zed.${theme.variant}'`. In this example `bloom peek -p zed active_palette` returns both variants as an object. If your palette stores a single string for Zed, map `active_palette` directly.

To switch all three apps and pick a variant, run `bloom apply -t kanagawa -v italic`. Bloom resolves the mappings with `kanagawa` selected and `italic` as the variant, writes `kanagawa_dragon` to Starship, `Kanagawa Dragon` to Ghostty, and `Kanagawa Dragon Italic` to Zed, then saves `theme.palette` and `theme.variant` as the active selections. The mappings and palette definitions stay the same. Running `bloom peek -p zed 'active_palette.${theme.variant}'` afterwards prints `"Kanagawa Dragon Italic"`.

## How paths resolve

- **Static paths** use dot notation and array indexes, such as `font.face`, `themes.available[1]`, or `petals[0].name`. You can combine references and array indexes, as in `catalogs.${selection.group}[${selection.index}].${apps[0]}`.
- **Seeds match one complete leading name.** For a seed named `profile`, `profile`, `profile.size` and `profile[0]` expand it. The paths `profile_extra` and `other.profile` do not. The suffix can include escaped keys, indexes and placeholders.
- **Petal context applies inside seed templates.** Only the template treats `${petal.name}` as the name of the current petal. A placeholder in a mapping suffix or ordinary query reads the config root, even with `--petal`. A dotted petal name such as `night.v2` stays one literal key.
- **Placeholders** use `${config.path}` relative to the config root. The selector can include array indexes such as `${choices.names[0]}`. A selector must yield a nonblank string or a nonnegative safe integer. Dots and brackets inside a selected name stay part of that key.
- **Bloom expands each source once.** A seed cannot reference a second seed. Nested placeholders and recursive references are errors. Bloom never evaluates expressions or reads environment variables for placeholders. `${process.env.HOME}` looks inside your config.
- **The final value keeps its type.** A seed can return a string, number, boolean, null, array or object. A value containing `${...}` stays literal. Each editor checks whether the destination accepts the result. Mapping destinations (`to`) and application paths (`path`) never expand seeds or placeholders.

### Key names and escapes

A selected name such as `night.v2` is treated as one key. To address a literal `${name}` key in a path, escape the dollar sign — in JSON that means writing a double backslash:

```json
{ "from": "catalogs.\\${name}", "to": "value" }
```

Bloom reads the key `catalogs`, then the literal key `${name}` inside it. This is different from `catalogs.${name}`, which looks up a `name` key and uses its value.

## Errors

Interpolation and palette problems stop the run before any file is written. Messages include the petal name and destination, for example:

```text
Error: Petal 'ghostty', target 'theme': Missing reference 'theme.palette' in 'palettes.${theme.palette}.ghostty'.
```

Common causes are a malformed placeholder, a missing reference, a selector that resolves to an unsupported type, an expanded path that does not exist in the config, or an active palette lookup when no usable palette is selected:

- `Bloom config path 'theme.active.ghostty' does not exist.` — no palette is selected. Set `theme.palette` or define and select a palette. The same applies after a petal mapping expands `active_palette` to `theme.active.<petal.name>`. Direct `theme.palette` mappings do not need an active value and keep working when `theme.palette` is empty.
- `Active palette 'missing' is not defined in 'palettes'. Defined palettes: catppuccin, kanagawa.` — `theme.palette` names a palette that is not in the inline or external sources. Fix the selection, add the palette, or choose one of the listed names.
- `Duplicate palette name 'catppuccin' is defined in both ...` — the same name appears inline and in an external file. Rename or remove one definition.
- `Invalid palette file '<path>' ...` or `Cannot read palette file '<path>': ...` — fix the file syntax or permissions, or remove the broken file. A missing `~/.config/bloom/palettes` directory is fine.

Use `bloom peek '<path>'` to test a path or `bloom peek -t` to check the combined palettes before running `bloom apply`. See [Troubleshooting](./troubleshooting.md#palette-problems) for recovery details.

## Overrides run first

Command-line overrides such as `bloom apply -t kanagawa -v italic` are applied to the in-memory config before the effective view is built and placeholders are resolved. That means `theme.active`, the contextual `active_palette` seed, and `${theme.palette}` / `${theme.variant}` see the new selections for this run, even though the saved config is only updated after every petal succeeds. Computed `theme.active` data and external palette or petal entries are never written back to the config file.
