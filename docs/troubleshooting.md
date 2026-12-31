---
title: Troubleshooting
description: "Find the cause of common errors and recover from a failed apply."
order: 6
group: Guides
---

If `bloom apply` failed, check which files changed before retrying. A new run can replace the [backups](./how-apply-works.md#backups) from the failed run.

## Installation and setup

### My shell can’t find Bloom

Run `command -v bloom`. If it prints nothing or points to an old copy, check the [installation directory and PATH](./installation.md#install).

### Apply succeeds but nothing changes

Run `bloom peek --flower` to find the petal’s destination path, then check the setting in that file.

- **The file has the new value.** [Reload the app’s configuration](./how-apply-works.md#reloading-apps) or restart the app. For shell startup settings, open a new session.
- **The file still has the old value.** Check that the petal points to the file the app uses and that its mappings read the settings you changed. Bloom skips the empty starter petal, so [link an existing file](./configuration.md#petals) if you haven’t already.

### I can’t open an invalid config

Bloom parses its config before launching the editor, so a syntax error can also stop `bloom edit`. Open `~/.config/bloom/config.json` directly in a text editor, fix the syntax, then try `bloom peek` again.

### A palette or petal file is broken, but I need to edit my config

`bloom edit` does not load external palette or petal files, so a broken file in `~/.config/bloom/palettes/` or `~/.config/bloom/petals/` does not block editing `~/.config/bloom/config.json`. Fix or remove the bad file before running filtered `bloom peek` or `bloom apply`. Bare `bloom peek` also shows the on-disk config without loading external files.

## Editor problems

### `Set VISUAL or EDITOR to an editor executable, such as nano.`

`bloom edit` found no editor to launch. Pass one with `-e`:

```sh
bloom edit -e nano
```

Or set `VISUAL` or `EDITOR` in your shell. `VISUAL` takes priority over `EDITOR`, and `-e` takes priority over both. Values may include arguments when the executable name itself is not found as a single command, for example `VISUAL="code --wait"`.

### `Editor <name> exited with code <n>.`

The editor command started but exited unsuccessfully. Check the editor name and arguments, or try a simpler editor with `bloom edit -e nano` to confirm the config itself opens.

## Config and petal problems

### `The Bloom config must define valid petals and mappings.`

Check that the inline `petals` array (when present) and each external petal file are valid. Every petal must either be completely blank (the starter template, inline only) or configured with:

- a non-blank `name`
- a non-blank `path`
- at least one mapping, each with non-blank `from` and `to` values
- `format` omitted, empty, or a non-blank string.

A starter petal with a nonempty `seeds` map counts as configured. Fill in its required fields or remove the declarations from that entry. For an external file in `~/.config/bloom/petals/<name>.json`, the filename supplies `name`, so the file must still have a nonblank `path` and at least one mapping. See [Configuration](./configuration.md#blank-petals-and-validation).

### `Duplicate petal name '<name>' is defined in both ...`

A petal with the same name exists in the inline `petals` array and in `~/.config/bloom/petals/<name>.json`. Rename or remove one definition. External petal filenames supply the name, so `zed.json` conflicts with an inline petal named `zed`.

### `Invalid petal file '<path>' ...` or `Cannot read petal file '<path>': ...` / `Cannot read petal directory '<path>': ...`

Fix the petal file’s syntax or required fields. The filename stem supplies the petal name; omit `name` or make it match the filename. Each file must contain one petal object with a nonblank `path`, optional `format`, and at least one mapping with nonblank `from` and `to`. A missing `~/.config/bloom/petals` directory is fine; an unreadable or non-directory path is reported instead.

### `Unknown format '<format>' for petal '<name>'.`

Check the spelling and capitalization of `format`. Valid names are `json`, `ghostty`, `toml` and `shell`. See [Supported formats](./supported-formats.md).

### `Unknown extension '.<ext>' for petal '<name>'. Set its format explicitly.`

Bloom could not infer an editor from the destination extension. Add a `format` to the petal:

```json
{
    "name": "my-app",
    "path": "~/.config/my-app/settings.conf",
    "format": "json",
    "mappings": [{ "from": "font.face", "to": "fontFamily" }]
}
```

Replace `"json"` with whichever format that file actually uses.

### A petal fails with a filesystem error such as `ENOENT`

The destination file in `path` does not exist or cannot be read. Bloom edits existing config files and never creates app configs. Check the path, remember that only a leading `~` is expanded, and make sure the file exists before running `bloom apply`.

### Where is my backup?

If you are looking for the pre-apply contents of a file, check `<system temp>/bloom-<uid>/<petal-name>/previous.<extension>`. The folder comes from the petal’s name. Use the configured file’s extension or, for extensionless files, its format. See [How apply works](./how-apply-works.md#backups) and [Files and environment](./files-and-environment.md).

## Seed problems

### A seed prints `undefined` or an unexpected value

Start with the name of the petal that owns the mapping. For the [shared font example](./configuration.md#share-a-font-across-applications), compare the template with the value Zed receives.

```sh
bloom peek -p zed
bloom peek -p zed --seeds
bloom peek -p zed font_features
bloom peek font.face font.zed.features
```

The first command shows the complete petal definition. The second lists global and local templates separately. If both scopes define the same name, the local declaration wins for that petal. Compare the third command’s result with the selected family and Zed’s feature table from the last command.

Without `--petal`, a local seed or a global seed using `${petal.name}` in either path is inactive. Bloom chooses a target before reading any child fields. A missing static child prints `undefined` during a query and fails during `apply`.

### Both seed targets are missing

If Ghostty has neither a Fira Code entry nor a default, an attempt to switch to Fira Code fails with a message ending in the following diagnostic.

```text
Neither 'font.ghostty.features.Fira Code' nor fallback 'font.ghostty.features.default' exists.
```

Run `bloom peek font.ghostty.features` and check the spelling of both keys. Restore `"default": "calt"` in that table to cover all unlisted families, or add a `"Fira Code"` entry for this family alone. A failed `apply` leaves the previous family selected, so `bloom peek font.face` may show a different family from the one in the error.

If the error says `Missing reference 'font.face'`, set `font.face` to a nonblank family name. Bloom needs that selector to construct the primary path before it can [choose a fallback](./dynamic-paths.md#seed-fallbacks).

### `Unknown petal 'zed'.` or `Petal 'zed' is ambiguous.`

Run `bloom peek --flower -o mappings` to see the combined list. Match the exact inline name or external filename stem, including dots and case. Multiple inline definitions can use the same name during `apply`, but `--petal` needs one match. Inspect an individual entry with `bloom peek 'petals[0]'` or give the entries distinct names.

### `Invalid seed` or `Expected 'seeds' ... to be an object.`

Check the file and inline index named in the error. Each `seeds` object maps [simple names](./configuration.md#scope-and-naming-rules) to nonblank path strings or objects with exactly two fields, `path` and `fallback`. Both fields must be nonblank paths. To use the literal value `"calt"`, store it in the config and point `fallback` to its location. Rename a seed that conflicts with a root field or bundled name.

Bloom checks names and path syntax before it can list definitions. If `--seeds` fails, inspect the parsed main config with bare `bloom peek` or open the external file named in the error.

### `Definition 'features' ... cannot reference seed 'font_features'.`

A source path can expand one leading seed. Use `font_features` directly in a mapping’s `from` field. Both `path` and `fallback` must point to config data. Wrapping a seed name in `${...}` would look for a config field with that name.

### `Use --omit when displaying a petal with --petal or --flower.`

Use `bloom peek -p zed -o mappings` for one petal or `bloom peek -f -o mappings` for every petal. A path or `--seeds` changes what `--petal` selects. Omission only applies to displayed petal definitions.

## Palette problems

### `Computed path 'theme.active' from 'config/default-seeds.json' is already defined.`

Remove the saved `theme.active` field from `config.json`, even if its value is `null`. Keep `theme.palette` as your selection. Bloom computes `theme.active` from the combined palettes each time it builds the effective view.

### `Duplicate palette name '<name>' is defined in both ...`

The same palette name exists in inline `palettes` and in an external palette file, or in two external sources. The error includes both locations, for example `config.json ('palettes.catppuccin')` and `~/.config/bloom/palettes/catppuccin.json`. Rename or remove one definition, then rerun. Nothing is written to app files, backups, or the saved selection while the duplicate exists.

### `Invalid palette file '<path>' ...` or `Cannot read palette file '<path>' ...` / `Cannot read palette directory '<path>' ...`

A `.json` file directly inside `~/.config/bloom/palettes/` is malformed, cannot be read, or is not a usable path. Palette files accept comments and trailing commas like `config.json`, but each must contain one JSON object (not an array, string, number, `null`, or empty file). Fix the syntax or permissions, rename/remove the file, or replace a non-directory path with a directory. A missing `~/.config/bloom/palettes` directory is valid and Bloom does not create it automatically; an unreadable or malformed existing directory is reported instead of being ignored. Fix the file, then rerun the command; palette preparation failures leave app files and backups unchanged.

### `The Bloom config 'palettes' section must be an object ...` / `Palette '<name>' in 'palettes' must be a JSON object.`

Inline `palettes` must be an object mapping nonblank palette names to JSON object definitions. Each palette can contain strings, numbers, booleans, arrays, or nested objects as needed by your mappings; it cannot be `null`, an array, or a scalar. Fix the shape in `config.json`.

### `Active palette '<name>' is not defined in 'palettes'. Defined palettes: ...`

`theme.palette` names a non-empty palette that is not defined in either inline `palettes` or `~/.config/bloom/palettes/*.json`. Fix the selected name, add the missing palette definition, or choose one of the listed palettes. Direct mappings such as `"from": "theme.palette"` do not require the palette to exist and keep working. An empty `theme.palette` is allowed for starter and font-only configs, but a mapping that needs `theme.active` (including the built-in `active_palette` seed) or a palette lookup will fail until you select a defined palette.

## Mapping and dynamic path problems

### `Bloom config path '<path>' does not exist.`

A mapping's `from` path did not resolve to a value. Test the path directly:

```sh
bloom peek font.face
```

For a mapping that uses a local or contextual seed, include its petal name in the query. For example, run `bloom peek -p ghostty active_palette`. If the result is `undefined`, check `bloom peek theme.palette` and `bloom peek -t` to confirm that the selected palette contains a `ghostty` entry. See [Palette problems](#palette-problems) and [Dynamic path errors](./dynamic-paths.md#errors).

### `Missing reference '<name>' in '<template>'.`

A `${...}` placeholder pointed at a key that is absent from the config.

### `Malformed placeholder in '<template>'.`

A placeholder is missing its key or braces, or contains a nested placeholder. Placeholders look like `${theme.palette}`; the referenced path is resolved once and may contain dots or array indexes such as `${choices.names[0]}`.

### `Reference '<name>' ... must be a nonblank string or a nonnegative integer.`

The placeholder selected a boolean, object, array, `null`, negative number, fraction, or blank string. Change the config value so it points at a string key or array index.

### `Recursive interpolation through '<name>' ... is not supported.`

The selected value itself contains `${...}`. Bloom expands placeholders only once. See [Dynamic paths](./dynamic-paths.md).

### `Cannot traverse non-container value at '<path>'.` or `'<segment>' is not a valid array index.`

A JSON petal's `to` path walks through a value that is not an object or array, or uses a non-integer/negative array index. Check the existing shape of the JSON file and adjust the mapping destination.

## Format-specific problems

### `TOML cannot represent null at '<path>'.`

The value selected by a mapping is `null` or contains `null` somewhere inside it. TOML has no null value. Remove the `null` from your config, or send that value to a JSON petal instead. See [Supported formats](./supported-formats.md#toml).

### `Cannot convert the value for Ghostty setting '<key>' to text.`

Ghostty values must be a string, number, or boolean. Objects, arrays, and `null` are rejected. Pick a scalar value in your config for that mapping.

### `Ghostty setting '<key>' requires a single-line string without surrounding whitespace.` / `Invalid Ghostty setting key '<key>'.`

Ghostty values are written as single-line text with no leading or trailing whitespace. Keys cannot be empty, contain `=`, line breaks, or surrounding whitespace, or start with `#`.

### `Shell configuration must contain valid UTF-8.`

Bloom could not decode the destination file as UTF-8. Check its encoding in your editor and save it as UTF-8 before running `bloom apply` again. Bloom preserves an existing UTF-8 byte order mark.

A decoding failure leaves destination files, backups and saved selections unchanged.

### Unknown or duplicate shell annotation

Match `to` to exactly one trailing marker in the destination. For example, `"to": "size"` matches `FONT_SIZE=12  # bloom:size`. Check the capitalization and spacing. Full-line comments are ignored. Every marker key must be unique in the file, even in separate conditional blocks.

### Unsupported shell annotation or value

Check the [supported lines for your shell](./supported-formats.md#supported-lines). Use a single literal, such as `COLOR=blue # bloom:color` in Bash or `set -g COLOR "blue" # bloom:color` in Fish. If a Fish assignment repeats a flag, remove the duplicate before applying again.

Check both the existing literal and the replacement. If a value contains spaces or a leading hash, quote the existing literal in the file. Bloom keeps those quotes. Expressions, substitutions, objects, arrays and `null` cannot be mapped.

### Invalid JSON, JSONC, or TOML syntax

Bloom stops while staging the petal and leaves the file untouched. Fix the syntax in the destination file (comments and trailing commas are valid in JSONC, but not every JSON-like file accepts them) and run `bloom apply` again. External palette and petal files use the same JSON-with-comments and trailing-comma policy as the Bloom config.

## Getting more detail

- Run `bloom peek` to print the parsed config.
- Use `NO_COLOR=1` or pipe output to a file for plain text without ANSI colors.
- Before sharing output in a bug report, remove private settings, paths, and tokens. See [Contributing](./contributing.md).
