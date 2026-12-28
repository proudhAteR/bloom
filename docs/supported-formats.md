---
title: Supported formats
description: "Choose a file format and see how Bloom updates JSON, JSONC, Ghostty, TOML, and JankyBorders settings."
order: 8
group: Reference
---

Each example below is one petal entry. It can live in your [`petals` array](./configuration.md#petals) or in `~/.config/bloom/petals/<name>.json` without the `name` field. Use paths that point to existing files and set the corresponding source values in Bloom.

## Format names and extensions

| `format` | Recognized extensions | Supports |
| --- | --- | --- |
| `json` | `.json`, `.jsonc` | JSON and JSON with comments |
| `ghostty` | `.ghostty` | Ghostty's `key = value` config |
| `toml` | `.toml` | TOML files with comments |
| `borders` | none | JankyBorders `bordersrc` scripts |

## How Bloom picks a format

- Leave `format` out (or set it to `""`) and Bloom uses the extension of the configured `path`. Extension matching ignores case, so `settings.TOML` counts as `toml`.
- `.jsonc` is treated as `json`.
- Extensionless paths default to JSON, so keep `"format": "ghostty"` for an older file named `~/.config/ghostty/config`. A file named `config.ghostty` works with or without that explicit format.
- A non-empty `format` always wins over the extension. For example, a `.json` path with `"format": "toml"` is parsed and edited as TOML.
- For other extensions, such as `.conf`, set `format` explicitly. Otherwise `bloom apply` fails with `Unknown extension '.conf' for petal '<name>'. Set its format explicitly.`
- Format names are case-sensitive and must be one of `json`, `ghostty`, `toml`, or `borders`.

The destination file must already exist. Bloom reads it, parses it, and edits it in place; it does not generate app config files.

## JSON and JSONC

`json` petals handle standard JSON and JSONC (comments and trailing commas are accepted).

```json
{
    "name": "zed",
    "path": "~/.config/zed/settings.json",
    "mappings": [
        { "from": "font.face", "to": "buffer_font_family" },
        { "from": "font.size", "to": "buffer_font_size" }
    ]
}
```

These [Zed settings](https://zed.dev/docs/reference/all-settings) control the editor font. Use the actual key names from your app’s config.

- **`to` paths** use dot notation. For example, `editor.fontFamily` writes a nested key. For a literal key containing a dot, escape it as `"editor\\.fontFamily"` in JSON. Array indexes work too, as in `items[0].name`.
- **Targeted edits.** Bloom applies changes to the original text rather than re-serializing the whole document, so comments, unrelated keys, and existing formatting stay intact.
- **Formatting detection.** Indentation (spaces or tabs), indent width, and line endings (`\n` or `\r\n`) are detected from the source file when inserting new values.
- **Root must be an object.** A JSON file whose root is an array can be parsed, but field mappings cannot be applied to it.
- **Values.** Any JSON value is allowed, including `null`, arrays, and objects.
- **Missing intermediate fields.** Setting `logging.level` creates the missing `logging` object. Traversal never replaces an existing primitive value; that fails with `Cannot traverse non-container value at '...'.`

## Ghostty

`ghostty` petals edit Ghostty's `key = value` config format line by line.

```json
{
    "name": "ghostty",
    "path": "~/.config/ghostty/config.ghostty",
    "format": "ghostty",
    "mappings": [
        { "from": "font.face", "to": "font-family" },
        { "from": "font.size", "to": "font-size" }
    ]
}
```

With the [example config](./configuration.md#petals), those mappings write `font-family = JetBrains Mono` and `font-size = 13`.

- **Minimal changes.** Comments, blank lines, repeated keys, line endings, and spacing around the existing value are preserved. Bloom never reformats the whole file.
- **Updates the last active assignment.** If `font-family` appears twice, the last uncommented assignment is updated. Lines starting with `#` are comments and are ignored, so a commented-out `# font-family = ...` is not updated.
- **Appends when missing.** If a key is not present, Bloom adds `key = value` at the end of the file, matching the file's existing line endings. If the file has no trailing newline, one is added before the new line.
- **Scalar values only.** Values must be a string, number, or boolean. Objects, arrays, and `null` fail with `Cannot convert the value for Ghostty setting '<key>' to text.` The value is written as single-line text and cannot have leading/trailing whitespace or line breaks.
- **Key rules.** Keys cannot be empty, start with `#`, contain `=` or line breaks, or have surrounding whitespace.
- **No include resolution.** Bloom only edits the file named by `path`. Ghostty `config-file` includes are not followed or expanded.

## TOML

`toml` petals edit TOML files. The format is inferred automatically from `.toml`.

```json
{
    "name": "starship",
    "path": "~/.config/starship.toml",
    "mappings": [
        { "from": "theme.palette", "to": "palette" }
    ]
}
```

With `theme.palette` set to `catppuccin_mocha`, this mapping selects the corresponding palette. Define it in [Starship](https://starship.rs/config/) first. If different apps use different palette names, see [Dynamic paths](./dynamic-paths.md).

- **`to` paths** use dot notation relative to the document root, for example `font.normal.family` or `statusline`.
- **Comments are preserved.** Bloom patches the original TOML text using `@decimalturn/toml-patch`, so comments and multiline strings survive repeated edits. Whitespace may be adjusted by the patcher, especially around newly inserted values.
- **No `null`.** TOML cannot represent JSON `null`. A value that is `null` or contains `null` anywhere inside it fails with `TOML cannot represent null at '<path>'.`
- **Value types.** Strings, numbers, booleans, arrays, and nested tables map cleanly to TOML. Dates already present in the TOML file are preserved.
- **Repeated applies are stable.** Because the patch is generated from the captured source snapshot, applying the same value again does not keep changing the file.

## JankyBorders

`borders` petals edit [JankyBorders](https://github.com/FelixKratz/JankyBorders) configuration scripts such as `~/.config/borders/bordersrc`. Set `format` explicitly because `bordersrc` has no extension.

```json
{
    "name": "borders",
    "path": "~/.config/borders/bordersrc",
    "format": "borders",
    "mappings": [
        { "from": "borders.width", "to": "width" },
        { "from": "borders.active_color", "to": "active_color" },
        { "from": "borders.inactive_color", "to": "inactive_color" }
    ]
}
```

The script can configure Borders with an options array and a call, or with a direct call:

```bash
#!/bin/bash

options=(
    style=round
    width=6.0
    hidpi=off
    active_color=0xffe2e2e3
    inactive_color=0xff414550
    background_color=0x00000000
    ax_focus=off
    blacklist="Safari,kitty"
    whitelist="Finder,Terminal"
)

borders "${options[@]}"
```

```bash
borders style=round width=5.0 active_color=0xffe2e2e3 &
```

- **`to` paths** are Borders option names such as `style`, `active_color`, `inactive_color`, `background_color`, `width`, `hidpi`, `ax_focus`, `blacklist`, and `whitelist`.
- **Minimal changes.** Comments, shebangs, unrelated script lines, indentation, spacing, and line endings are preserved. Only the matching `key=value` token is replaced.
- **Updates the last active occurrence.** Options in the active `borders` call or its referenced array are edited in place. Commented options are ignored, and the last active occurrence wins when a key is repeated.
- **Appends when missing.** A missing option is inserted into the referenced `options` array before its closing `)`, matching the indentation of the existing options, or at the end of a direct `borders` command before any trailing `&`.
- **Quoting.** Existing single or double quotes are preserved and escaped when updated. New values are written unquoted when shell-safe and single-quoted otherwise, so values such as `gradient(...)` or comma lists with spaces remain valid shell arguments. Reads return the decoded value without surrounding quotes.
- **Scalar values only.** Values must be a string, number, or boolean without line breaks or NUL characters. Option names must be shell identifiers.
- **Supported scripts only.** Simple array and direct-call configurations are supported. Shell expansions, line continuations, nested commands inside the active options array, and scripts without an active `borders` command or with an unknown array are rejected rather than guessed at. Bloom reads and writes the script text without executing it.

## Adding a format

Bloom knows four formats today, and new ones are welcome. If the app you love is not supported yet, open an issue or a pull request — see [Contributing](./contributing.md) and [Architecture](./architecture.md#adding-a-format-or-editor).
