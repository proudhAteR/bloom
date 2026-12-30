---
title: Supported formats
description: "Choose a file format and see how Bloom updates JSON, JSONC, Ghostty, TOML, and annotated shell files."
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
| `shell` | `.shell` | Existing literals marked with `# bloom:key` |

## How Bloom picks a format

- Leave `format` out (or set it to `""`) and Bloom uses the extension of the configured `path`. Extension matching ignores case, so `settings.TOML` counts as `toml`.
- `.jsonc` is treated as `json`.
- Extensionless paths default to JSON, so keep `"format": "ghostty"` for an older file named `~/.config/ghostty/config`. A file named `config.ghostty` works with or without that explicit format.
- A non-empty `format` always wins over the extension. For example, a `.json` path with `"format": "toml"` is parsed and edited as TOML.
- For other extensions, such as `.conf`, set `format` explicitly. Otherwise `bloom apply` fails with `Unknown extension '.conf' for petal '<name>'. Set its format explicitly.`
- Format names are case-sensitive and must be one of `json`, `ghostty`, `toml`, or `shell`.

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

## Shell

Use `"format": "shell"` to update individual values in an existing UTF-8 shell file. Add a trailing `# bloom:key` comment to each setting you want Bloom to manage. Bloom reads the file as text and never executes it. Only the `.shell` extension selects this editor automatically.

### Map a font setting

Suppose a Bash script reads its settings from `~/.config/example/theme.sh`. Mark the font family and size in that file. Leave other settings unmarked.

```sh
FONT_FAMILY="Mono"  # bloom:family
FONT_SIZE=12        # bloom:size
LINE_HEIGHT=1.2
```

Add this petal to the `petals` array in your Bloom config. Each `from` selects a value in Bloom. Each `to` matches the key after `# bloom:` in the destination.

```json
{
    "name": "example",
    "path": "~/.config/example/theme.sh",
    "format": "shell",
    "mappings": [
        { "from": "font.face", "to": "family" },
        { "from": "font.size", "to": "size" }
    ]
}
```

With `font.face` set to `"Example Mono"` and `font.size` set to `14`, running `bloom apply` gives you the following file.

```sh
FONT_FAMILY="Example Mono"  # bloom:family
FONT_SIZE=14        # bloom:size
LINE_HEIGHT=1.2
```

Bloom keeps the quotes, spacing, markers and line endings. The unmarked `LINE_HEIGHT` stays untouched. You can apply another font later using the same markers.

### Supported lines

Choose the assignment syntax your shell uses. Bloom matches the text of each marked line without detecting the shell. For example, `set SIZE 12` assigns a variable in Fish but changes positional parameters in Bash.

| Shell | Example | Rule |
| --- | --- | --- |
| Bash, Zsh, POSIX sh | `SIZE=12  # bloom:size` | Keep `=` next to the name and value. |
| Fish | `set -g SIZE 12  # bloom:size` | Use `set` with a single value and optional scope and export flags. |
| PowerShell | `$Size = 12  # bloom:size` | Use a dollar-prefixed name. Quote text and leave only decimal numbers unquoted. |

**Fish flags.** Bloom accepts at most one scope flag (`-l`, `-f`, `-g` or `-U`) and one export flag (`-x` or `-u`). You can group them (`-gx`) or separate them (`-g -x`). Bloom rejects repeated flags such as `-g -g` and `-xx` even when Fish accepts them. Leave queries (`-q`), erasures (`-e`), appends (`-a`) and prepends (`-p`) unmarked.

### Markers and values

- Put a space or tab before the marker and keep it at the end of the line. Keys are case-sensitive and may contain ASCII letters, digits, underscores, dots and hyphens. Dots are literal. A missing target or duplicate key stops the apply before Bloom writes any destination.
- Map a string, finite number or boolean. Unquoted values must be nonempty and use ASCII letters, digits or `_.,:/@+-`. Use matching single or double quotes for text containing spaces or `#`, or for an empty string.
- For an unquoted dollar-prefixed assignment, Bloom writes the number `1e-7` as `0.0000001`. If you map a string, supply the decimal digits directly, such as `"0.0000001"`.
- Start each annotated setting at the beginning of the file or after an LF or CRLF line ending. A lone carriage return can leave the setting inside a shell comment, so Bloom rejects annotations that follow one.
- Mark only standalone settings with a single literal value. Bloom checks one line at a time. It cannot detect surrounding multiline strings, continued commands or here-documents. Expansions, command substitutions and values requiring escaping are unsupported.

## Adding a format

New formats are welcome. To propose one, open an issue or a pull request. See [Contributing](./contributing.md) and [Architecture](./architecture.md#adding-a-format-or-editor).
