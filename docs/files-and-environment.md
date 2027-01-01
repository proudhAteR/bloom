---
title: Files and environment
description: "Find your config, executable, temporary files, and backups. Check which environment variables Bloom reads."
order: 9
group: Reference
---

## Config file

| What | Where |
| --- | --- |
| Bloom config | `~/.config/bloom/config.json` |
| External palette files (optional) | `~/.config/bloom/palettes/*.json` |
| External petal files (optional) | `~/.config/bloom/petals/*.json` |
| Starter template bundled into the binary | `config/base.json` in the repo |

- The config path is fixed relative to your home directory (`os.homedir()`). Bloom does not read a custom config path from an environment variable.
- The starter template is bundled when the standalone executable is compiled by `./install.sh`, so the binary works without the repo present.
- `bloom edit`, `bloom peek`, and `bloom apply` seed a missing config from the template using exclusive creation, so an existing config is never overwritten and concurrent first runs do not clobber each other.
- `bloom --help`, `bloom --version`, and bare `bloom` do not create the config.
- Overrides passed to `bloom apply` are written back to this file only after every petal succeeds. Those writes preserve unrelated formatting and persist only the requested fields — never the computed `theme.active` value or external palette and petal entries.

## Palette and petal files

Palette definitions can stay inline under `palettes` in `config.json`, live in `~/.config/bloom/palettes/`, or mix both sources. Petal definitions similarly stay inline in the `petals` array or live one per file in `~/.config/bloom/petals/`.

A config can use both folders at once, with as many files as you need:

```text
~/.config/bloom/
├── config.json
├── palettes/
│   ├── catppuccin.json
│   └── kanagawa.json
└── petals/
    ├── ghostty.json
    └── zed.json
```

Inline definitions and external files are combined; `bloom peek -t` prints all palettes and `bloom peek --flower` prints all petals. Inline petals come first, followed by external petal files in filename order.

- The palette directory is optional. A missing or empty directory is valid, and Bloom never creates it just to read palettes.
- Bloom reads only direct `.json` files, sorted by filename. Non-JSON files and subdirectories are ignored.
- The filename stem is the literal palette key: `catppuccin.json` supplies `catppuccin`, and `night.v2.json` supplies `night.v2`.
- Each file must contain one JSON object (the palette definition). Comments and trailing commas are accepted with the same policy as `config.json`.
- Palette files are read-only to Bloom. Bloom never rewrites them and never copies their entries into `config.json`.
- Duplicate names across inline and external sources are rejected with both locations. Malformed files, non-object values, and unreadable files or directories are reported by path.
- `bloom peek` with no options prints the on-disk config without loading palette or petal files. Filtered `peek`, `peek -t`, `peek --flower`, and `apply` load the optional directories and build the combined effective view in memory; `bloom edit` does not load them, so a broken palette or petal file cannot block editing the main config.

### Petal files

- The petal directory is optional. A missing or empty directory is valid, and Bloom never creates it just to read petals.
- Bloom reads only direct `.json` files, sorted by filename. Non-JSON files and subdirectories are ignored.
- The filename stem is the literal petal name, so `ghostty.json` supplies `ghostty` and the file can omit `name`. If a file includes `name`, it must match the filename stem.
- Each file must contain one valid petal object: a nonblank `path`, optional `format`, and at least one mapping with nonblank `from` and `to` fields. Comments and trailing commas are accepted.
- Petal files are read-only to Bloom. Bloom never rewrites them and never copies them into `config.json`.
- Duplicate petal names across inline and external sources are rejected with both locations. Malformed files, invalid petal shapes, and unreadable files or directories are reported by path.
- Combined petals keep inline config order followed by external files in filename order. Blank starter petals remain allowed inline and are skipped by `apply`.

## Temporary files and backups

Bloom uses the operating system's temp directory (`os.tmpdir()`), then a private `bloom-<uid>/` folder owned by your user account. Run `id -u` to find your numeric user ID. Bloom rejects symlinks and shared directories for its private working folders. Your app configs can still be symlinks.

| What | Path |
| --- | --- |
| Working directory | `<system temp>/bloom-<uid>/` |
| Temporary working copies | `<system temp>/bloom-<uid>/<petal-name>/<petal-name>.<uuid>.tmp` |
| Petal backup | `<system temp>/bloom-<uid>/<petal-name>/previous.<extension>` |

- On Linux, system temp is usually `/tmp`; on macOS it is a per-user folder under `/var/folders/...` reported by `TMPDIR`.
- `<petal-name>` is the petal's `name` trimmed and sanitized: characters other than letters, digits, `.`, `_`, and `-` become `-`; an empty name, `.` or `..` becomes `unknown`.
- Temporary `.tmp` working copies are removed after each run, including failed runs. A killed process may leave stale files behind; they are safe to delete.
- Backups preserve the original bytes and the configured file extension. Files without an extension use the editor format, such as `previous.ghostty`.
- If distinct inline or external petal names sanitize to the same backup file (including case-only differences), `apply` reports both names and stops before changing app files or backups. Rename a petal so its backup path is distinct.

See [How apply works](./how-apply-works.md) for when each file is written.

## Installed binary

The installer (`./install.sh`) compiles `dist/bloom` with Bun and copies it to `${BUN_INSTALL:-$HOME/.bun}/bin/bloom`.

## Environment variables

| Variable | Used by | Effect |
| --- | --- | --- |
| `VISUAL` | `bloom edit` | Editor to open when `-e` is not passed. Takes priority over `EDITOR`. Whitespace is trimmed. |
| `EDITOR` | `bloom edit` | Fallback editor when `-e` and `VISUAL` are unset. |
| `NO_COLOR` | Banner and `bloom peek` | A nonempty value disables highlighting. |
| `TERM` | Banner and `bloom peek` | A value of `dumb` disables colors. |
| `FORCE_COLOR` | Bun runtime | Can force ANSI color support when output is not a TTY (as used in tests). |
| `HOME` | Config, palette, and petal paths, `~` expansion | Determines the home directory used to locate `~/.config/bloom/config.json`, `~/.config/bloom/palettes/`, `~/.config/bloom/petals/`, and leading `~` in petal paths. |
| `TMPDIR` / platform temp | Temp files and backups | Determines where the system temp directory resolves on Unix-like systems. |
| `BUN_INSTALL` | `install.sh` | Changes where the compiled binary is installed. |

`bloom peek` uses color when Bun reports ANSI support, unless `NO_COLOR` is nonempty or `TERM` is `dumb`. The help banner also requires an interactive terminal.

## `~` expansion in petal paths

Only a leading standalone tilde is expanded:

| Path | Expanded? |
| --- | --- |
| `~` | Yes, to your home directory |
| `~/config.json` | Yes |
| `~\config.json` | Only the tilde expands. On macOS and Linux, use `~/config.json` instead. |
| `/tmp/config~old.json` | No — tilde is not at the start |
| `~other/config.json` | No — named-user tilde is left as-is |

Environment variables and other shell syntax inside petal paths are not expanded; Bloom treats them as literal path text.

## Exit status

Bloom exits `0` on success. Command errors go to stderr and set exit status `1`. Invalid arguments may also print usage information.
