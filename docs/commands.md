---
title: Commands
description: "Look up flags, examples, output, and exit codes for edit, peek, and apply."
order: 7
group: Reference
---

Run `bloom`, `bloom -h`, or `bloom --help` for the command menu. Add `--help` after a command for its options. Help and version output leave your config untouched.

In an interactive terminal at least 60 columns wide, the menu includes an ASCII banner. In narrower terminals and pipes, Bloom omits the banner and still prints the help text.

## bloom edit

**Usage** `bloom edit [-e <editor>]`

Opens `~/.config/bloom/config.json` in an editor and waits for it to exit. If the config file is missing, Bloom creates it from the starter config before launching the editor. `bloom edit` does not load external palette or petal files or resolve mappings, so a broken external file cannot block editing the main config.

| Option | What it does |
| --- | --- |
| `-e`, `--editor <editor>` | Use this editor instead of `VISUAL` or `EDITOR`. |

Editor selection order:

1. `-e` / `--editor`
2. `$VISUAL`
3. `$EDITOR`

If none is set, Bloom exits with an error explaining how to configure one. The value may include arguments, for example `VISUAL="code --wait"`; if the whole value is not a single executable found on `PATH`, Bloom splits it on whitespace and passes the remaining pieces as arguments. Bloom reports the editor’s exit code if it fails.

```sh
bloom edit
bloom edit -e nano
VISUAL="code --wait" bloom edit
```

## bloom peek

**Usage** `bloom peek [paths...] [--flower] [--petal <name>] [--seeds] [--omit <field>] [--themes]`

Run `bloom peek` to print the parsed main config. Bloom creates the starter config if the file is missing. Bare `peek` skips external files, seed validation and computed values, so you can still inspect the main config when an external definition is broken.

Supply paths or flags to inspect the combined view. Bloom loads inline and external definitions and computes `theme.active` for the current selection. You can check a mapping’s source without opening the destination or applying edits. The destination editor checks the value when you run `apply`.

| Argument | What it does |
| --- | --- |
| `[paths...]` | Read config paths or seeds. Supports dot paths, indexes and `${...}` placeholders. |
| `-f`, `--flower` | Print the complete `petals` array, with inline entries first and external files in filename order. |
| `-p <name>`, `--petal <name>` | Print a single petal definition, including its local seeds and mappings. With queries or `--seeds`, use that petal’s scope. Supply one unambiguous name. |
| `-s`, `--seeds` | List user templates under `global` and `petals`. Excludes bundled definitions and petals without local seeds. |
| `-o <field>`, `--omit <field>` | Hide a literal top-level field in `--flower` or single-petal output. Repeat to hide several fields. Missing keys are ignored. |
| `-t`, `--themes` | Print the combined `palettes` object. |
| `-q <path>`, `--query <path>` | Deprecated. Accepts a path and may be repeated. Prefer positional paths. |

### Inspect petals and seeds

```sh
bloom peek font.face font.size
bloom peek --flower
bloom peek -f -o mappings -o seeds
bloom peek -p zed
bloom peek -p zed --omit mappings
bloom peek --seeds
bloom peek -p zed --seeds
```

The seed listing shows the original templates without evaluating their targets. With `-p zed`, it keeps all global definitions alongside Zed’s local ones. If both define `family`, `bloom peek -p zed family` uses the local definition. See the [font example](./configuration.md#share-a-font-across-applications).

`--omit` only filters displayed petal definitions. For example, `bloom peek -f -o mappings 'petals[0].mappings'` prints a summary of all petals and then the first petal’s full mappings. A seed listing or a path alone cannot be filtered with `--omit`.

### Inspect the active palette

Use `bloom peek theme.active` to see the entire selected palette. To preview one mapping, pass its `from` path with the petal name. Single quotes protect placeholders from the shell.

| Command | Result |
| --- | --- |
| `bloom peek -t` | Every available palette |
| `bloom peek theme.active` | Every entry in the selected palette |
| `bloom peek -p zed active_palette` | Zed’s entry, including any variants |
| `bloom peek -p zed 'active_palette.${theme.variant}'` | Zed’s selected variant |
| `bloom peek 'theme.active.zed.${theme.variant}'` | The same variant through the computed path |

See [Built-in paths and seeds](./configuration.md#built-in-paths-and-seeds) for the bundled definitions, example output and more queries.

### Migrating existing commands

| Previous syntax | Current syntax | Compatibility |
| --- | --- | --- |
| `bloom peek --petals` | `bloom peek --flower` | The plural flag was removed. |
| `bloom peek -p` | `bloom peek -f` | `-p` now requires one petal name. |
| `bloom peek -q font.face` | `bloom peek font.face` | `-q` and `--query` still work. |

The short flags depend on the command. In `peek`, `-f` lists petals and `-s` lists seeds. In `apply`, they set the font family and size.

### Output rules

- Bloom resolves every requested value before printing any results. A failed query leaves standard output empty.
- Each result prints separately. The order is seed listing, petals, palettes, legacy queries, then positional paths. Repeated paths keep their order within each group.
- A missing static path prints `undefined`. A JSON null prints `null`. Missing selectors or failed interpolated lookups are errors. See [Seed problems](./troubleshooting.md#seed-problems).
- JSON uses two-space indentation. Color depends on terminal support and is disabled by a nonempty `NO_COLOR` or `TERM=dumb`.

## bloom apply

**Usage** `bloom apply [-f <face>] [-s <size>] [-t <theme>] [-v <variant>]`

Applies your config to every configured petal. Blank starter petals are skipped. Every mapping is resolved and every edit is staged before any destination or backup is touched — see [How apply works](./how-apply-works.md) for the full pipeline.

Bloom updates files without reloading running apps. If an app still shows the old settings after `bloom apply`, [reload its configuration or restart it](./how-apply-works.md#reloading-apps).

| Option | Config path | Type | What it does |
| --- | --- | --- | --- |
| `-f`, `--font <face>` | `font.face` | string | Override the font face while applying. |
| `-s`, `--size <number>` | `font.size` | number | Override the font size while applying. |
| `-t`, `--theme <name>` | `theme.palette` | string | Select a palette name before resolving mappings. |
| `-v`, `--variant <name>` | `theme.variant` | string | Override the palette variant while applying. |

Pass each override once, with a value. Bloom rejects repeated overrides before writing any files. Mixing short and long forms, as in `-s 12 --size 14`, also counts as a repeat. Use a finite number for `--size`. The current CLI can save unexpected values if an argument is missing or invalid.

This example sets the font, applies all mappings, and saves the new font after the app files have been updated.

```sh
bloom apply -f "JetBrains Mono"
```

With the [dynamic paths example](./dynamic-paths.md), `bloom apply -t kanagawa -v italic` switches palettes and variant. The `-t` flag means **theme** for `apply` and **list palettes** for `peek`.

Overrides take effect in memory before the effective view is built and before `${...}` placeholders are resolved, so mappings see the new values during this run. Mappings can read global and local seeds, including the built-in `active_palette`. Only requested overrides are saved to `~/.config/bloom/config.json`, and only after every petal has updated successfully. Computed `theme.active` data and external palette or petal entries are never copied into the config file. If palette or petal resolution, any mapping, or any staging step fails, the config file and app files are not updated. If a write fails during the final commit, earlier petals may already be updated, but the config file is not updated.

## Global options

| Option | What it does |
| --- | --- |
| `--version` | Print the Bloom version from `package.json` and exit. |
| `-h`, `--help` | Print help and exit. Works on its own or after a command name. |

## Exit behavior

- Success exits with status `0`.
- Command failures print an error to stderr and exit with status `1`. Argument errors such as an unknown option can also print usage information.
- When palette resolution or staging fails, no app files, backups, or saved overrides change. If a failure happens during the final commit, earlier petals in config order may already be updated; see [How apply works](./how-apply-works.md#failure-behavior).
