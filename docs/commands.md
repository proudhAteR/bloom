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

**Usage** `bloom peek [paths...] [-f] [-p <name>] [-s] [-o <field>] [-t] [-q <path>]...`

Prints the entire config or selected values. If the config is missing, Bloom creates it from the starter template. It leaves existing config and app files alone. A successful query checks the source value only. It doesn’t validate the destination or preview changes to a file.

With no arguments, `bloom peek` prints the parsed on-disk config without loading external palette or petal files or adding the computed `theme.active` value. Any selected option builds one effective view for the command: inline `palettes` are combined with `~/.config/bloom/palettes/*.json`, inline `petals` are combined with `~/.config/bloom/petals/*.json` (filename stems supply petal names), and `theme.active` is computed in memory for the selected entry `palettes.${theme.palette}`. Use `bloom peek -p zed active_palette` to preview a contextual seed for a specific petal.

| Option | What it prints |
| --- | --- |
| *(none)* | The entire on-disk config as JSON. |
| `-f`, `--flower` | The combined `petals` array from `config.json` and `~/.config/bloom/petals/*.json`, including mappings. |
| `-p <name>`, `--petal <name>` | A single petal definition. With paths or `--seeds`, selects the petal scope. |
| `-o <field>`, `--omit <field>` | Hides a top-level field in `--flower` or single-petal output. Repeat for more fields. |
| `-s`, `--seeds` | User-defined templates grouped by global and petal scope. |
| `-t`, `--themes` | The combined `palettes` object from inline definitions and external files. |
| `-q <path>`, `--query <path>` | The value at a config path in the effective view. May be repeated. Supports dot paths, array indexes like `petals[0].name`, `${...}` placeholders, and `theme.active`/`palettes`. |

Examples:

```sh
bloom peek
bloom peek --flower
bloom peek -f -o mappings
bloom peek -p zed
bloom peek -t
bloom peek -q 'font.face'
bloom peek -q 'font.face' -q 'font.size'
bloom peek -q 'theme.active.zed.${theme.variant}'
```

For palette queries, variants, and moving palettes to files, see [Dynamic paths](./dynamic-paths.md#preview-with-peek).

### Output rules

- Each selected value is serialized separately with `JSON.stringify(value, null, 2)`. Passing several flags or repeated `-q` options prints several JSON documents one after another.
- Bloom prints the seed listing first, followed by `--flower`, `--themes`, legacy queries and positional paths. Repeated queries keep their order. For example, `bloom peek font --flower` prints all petals first, then the font value.
- With a static `--query`, a missing path prints `undefined` rather than failing. With placeholders, a missing reference or invalid path is an error. Palette or petal resolution errors such as a missing active palette, duplicate name, or malformed external file fail the command and print no partial results.
- All queries are resolved before the first result is printed. If one query fails, nothing is printed.
- When stdout supports color, JSON output is highlighted with ANSI colors. Color is disabled when `NO_COLOR` is set to a non-empty value or `TERM=dumb`, and is not emitted to redirected output unless color is forced.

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

Overrides take effect in memory before the effective view is built and before `${...}` placeholders are resolved, so mappings see the new values during this run. Mapping `from` paths may also use the petal-scoped `active_palette` macro. Only requested overrides are saved to `~/.config/bloom/config.json`, and only after every petal has updated successfully. Computed `theme.active` data and external palette or petal entries are never copied into the config file. If palette or petal resolution, any mapping, or any staging step fails, the config file and app files are not updated. If a write fails during the final commit, earlier petals may already be updated, but the config file is not updated.

## Global options

| Option | What it does |
| --- | --- |
| `--version` | Print the Bloom version from `package.json` and exit. |
| `-h`, `--help` | Print help and exit. Works on its own or after a command name. |

## Exit behavior

- Success exits with status `0`.
- Command failures print an error to stderr and exit with status `1`. Argument errors such as an unknown option can also print usage information.
- When palette resolution or staging fails, no app files, backups, or saved overrides change. If a failure happens during the final commit, earlier petals in config order may already be updated; see [How apply works](./how-apply-works.md#failure-behavior).
