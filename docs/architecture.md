---
title: Architecture
description: "Follow a command from argument parsing through staged file edits, then learn how to add a format."
order: 11
group: Community
---

Bloom is a small Bun + TypeScript CLI. It has no build step during development, no database, and a deliberately linear flow: parse arguments, load one config, stage file edits, commit them.

## Repository layout

```text
index.ts                    Entry point: help when no args, otherwise run yargs
Bloom.ts                    Application service: create, peek, apply, open
cli/
  index.ts                  yargs setup, commands, version
  options.ts                Option definitions, peekPaths, apply overrides
config/
  base.json                 Starter config bundled into the binary
models/
  BloomConfig.ts            Config, petal, mapping, and format types
  EffectiveConfig.ts        Read-only effective config view, petal-scoped active_palette macro, and active-palette diagnostics
  Palette.ts                Palette definitions and loaded palette file types
  Contents/
    FileContent.ts          Abstract base for editable documents
    JsonContent.ts          JSON/JSONC document model
    GhosttyContent.ts       Line-preserving Ghostty document model
    TomlContent.ts          TOML document model
    BordersContent.ts       JankyBorders script document model
  SourceLines.ts            Exact text and line-ending splitting/joining
  ShellScript.ts            sh-syntax shell parsing, static words, calls, and arrays
services/
  PaletteLoader.ts          Optional external palette file loader
  PaletteResolver.ts        Builds combined palettes and computed theme.active
  PetalLoader.ts            Optional external petal file loader
  PetalResolver.ts          Combines inline and external petals with duplicate checks
  PetalBatch.ts             Stage, commit, and clean up a multi-petal apply
  Editors/
    FileEditor.ts           Abstract base that parses and clones files
    JsonEditor.ts           Bun.JSONC parser -> JsonContent
    GhosttyEditor.ts        Line parser -> GhosttyContent
    TomlEditor.ts           TOML parser -> TomlContent
    BordersEditor.ts        Shell script parser -> BordersContent
utils/
  cli.ts                    ASCII banner/menu, color, error reporting
  configPath.ts             ${...} interpolation for config paths
  file.ts                   ~ expansion, paths, config/palette/petal paths, seeding, editor spawn
  ghostty.ts                Ghostty line parser
  borders.ts                JankyBorders script parser and option updater
  validation.ts             Config and petal validation
tests/                      Bun tests for CLI, paths, palettes, Ghostty, JSON editor
```

## Command flow

### Startup and config loading

`index.ts` checks for an empty argument list and shows help; otherwise `cli/index.ts` hands parsing to yargs and wraps each command in `run()`, which converts thrown errors into `Error: ...` messages via `report()`.

Every real command creates a `Bloom` instance with `Bloom.create()`:

1. `fh.init()` creates the temp directory and seeds `~/.config/bloom/config.json` from `config/base.json` if missing.
2. `new JsonEditor().clone(fh.CONFIG_PATH)` reads the config, parses it as JSONC, captures a snapshot, and creates a temporary working copy.
3. `Bloom` holds the resulting persisted `JsonContent`. Commands that need lookups build one separate `EffectiveConfig` view by loading optional `~/.config/bloom/palettes/*.json` and `~/.config/bloom/petals/*.json` files through `PaletteLoader` and `PetalLoader`, combining petals with `PetalResolver`, then combining palettes and computing `theme.active` with `PaletteResolver`. The persisted clone is never mutated by resolution, so computed values and external palette or petal entries cannot be written back accidentally.

### `bloom edit`

`Bloom.open(editor)` resolves the editor and spawns it on the original config path, inheriting stdio, then waits for the exit code. No in-memory editing is involved. `edit` does not load external palette or petal files, so a broken external file cannot block access to the main config.

### `bloom peek`

- `cli/options.ts` defines each peek option with an optional `configPath`; `--themes`/`-t` now points at `palettes`.
- `peekPaths()` walks the options in declaration order (`petals`, `themes`, `query`), expanding boolean flags to their config paths and keeping repeated query values in order.
- With no selections, `Bloom.peek()` prints the parsed on-disk config without loading palette or petal files.
- With any selection, `Bloom.peek()` builds the effective view once, reads each path with `EffectiveConfig.readPath()`, serializes each result with `JSON.stringify(value, null, 2)`, and optionally colorizes it with `json-colorizer`. Missing active palettes get an explicit diagnostic from the effective view.
- All paths are resolved before anything is printed. `finally` cleans up the temporary config clone.

### `bloom apply`

`Bloom.apply(overrides)` is the core flow:

1. Each override is written into the original in-memory config clone (`font.face`, `font.size`, `theme.palette`, `theme.variant`).
2. `effectiveConfig()` loads the optional palette and petal directories, builds combined petals with `PetalResolver`, then builds the `EffectiveConfig` view once through `PaletteResolver.resolve()`. The resolvers reject duplicate names across inline/external sources, invalid palette or petal shapes, malformed or unreadable external files, and saved `theme.active`; they combine inline and external definitions and compute `theme.active` for `palettes.${theme.palette}`.
3. `effectivePetals()` reads the combined `petals` array from the effective view, validates it with `isPetalList()`, and filters out blank inline petals with `isBlankPetal()`.
4. `resolveMappings()` reads every mapping's `from` path against the effective view with `${...}` support and wraps failures with the petal name and destination. `EffectiveConfig.readPath()` receives the petal name and expands a leading `active_palette` to `theme.active.<petal name>`. Bloom copies each value with `structuredClone()` so one mapping cannot mutate shared config data.
5. `PetalBatch.stage()` picks an editor from the petal's `format` or its path extension, resolves `realpath`, clones the target through the editor, applies all mappings in memory, and writes a temporary working file. The `latestByPath` map links a real path to the newest staged working file so petals sharing a target chain their edits.
6. `PetalBatch.commit()` writes each petal's `previous.<extension>` backup from its captured snapshot and then copies the working file to the destination, in config order.
7. The batch cleans up its working files in a `finally` block. After a successful batch, Bloom saves only the requested overrides from the original config clone. A separate `finally` block cleans up the config clone.

Validation uses a small set of guards in `utils/validation.ts`: a petal is either completely blank or a configured petal with non-blank `name` and `path`, a valid optional `format`, and at least one mapping with non-blank `from` and `to`. Palette and petal loading, shape validation, duplicate checks, and active-palette lookup diagnostics live in `services/PaletteLoader.ts`, `services/PaletteResolver.ts`, `services/PetalLoader.ts`, `services/PetalResolver.ts`, and `models/EffectiveConfig.ts`.

## The content/editor model

Bloom separates **what a file contains** from **how it is read and cloned**:

- **`FileContent<TData, TPath, TValue>`** (`models/Contents/FileContent.ts`) owns the captured `snapshot` bytes, temporary file path, display name, `read()`, `set()`, `apply()`, `cleanup()`, and `backup()`. Subclasses implement format-specific parsing results, field updates, and serialization while preserving comments and formatting as far as the format allows.
- **`FileEditor<T>`** (`services/Editors/FileEditor.ts`) implements the shared `clone()` flow: ask the subclass to parse the source into content; only after parsing succeeds, write the exact snapshot bytes to the temporary working file. Concrete editors (`JsonEditor`, `GhosttyEditor`, `TomlEditor`) only implement `parse()`.
- **`ShellScript`** (`models/ShellScript.ts`) wraps parsed `sh-syntax` AST nodes with exact UTF-16 source offsets, static word decoding, quote-aware value rendering, command lookups, array assignments, and line metadata. Shell-based formats reuse these generic pieces instead of writing their own shell tokenizer; `utils/borders.ts` only adds Borders-specific option discovery and in-place editing.
- **`PetalBatch`** owns editor selection and the stage/commit lifecycle.
- **`PaletteLoader`**, **`PaletteResolver`**, **`PetalLoader`**, **`PetalResolver`**, and **`EffectiveConfig`** load optional palette and petal files, validate and combine them with the persisted config, and expose read-only path lookups with active-palette diagnostics.

Current format-specific behavior:

| Content class | Reads/updates | Write strategy |
| --- | --- | --- |
| `JsonContent` | `dot-prop` paths over parsed JSON; remembers mutations | `jsonc-parser` edits the snapshot using the detected indentation and line endings |
| `GhosttyContent` | Parsed line objects; looks up/updates the last active assignment | Rebuilds text from original line strings plus replacements/appends; preserves comments and endings |
| `TomlContent` | `dot-prop` paths over parsed tables; rejects `null` recursively | `@decimalturn/toml-patch` patch of the original text, preserving comments |
| `BordersContent` | Borders option names in the active `borders` command or referenced array; looks up/updates the last active occurrence | Replaces only the matching `key=value` token in the captured source lines; preserves comments, spacing, quoting style, and endings |

## Adding a format or editor

To teach Bloom a new config format:

1. **Add the format name.** Add the string literal to `PetalFormat` in `models/BloomConfig.ts`. (The union currently also lists `"css"` as an unregistered placeholder; it produces `Unknown format` until an editor is wired up.)
2. **Create the content model.** Add `models/Contents/<Name>Content.ts` extending `FileContent`, implementing `read`, `set`, and `apply`, plus any parser helper under `utils/`. Decide how it handles comments, value types, and formatting.
3. **Create the editor.** Add `services/Editors/<Name>Editor.ts` extending `FileEditor` and implement `parse(source, app)` to capture the snapshot, parse it, and return your content class.
4. **Register the editor and extension.** Import it into the `editors` map in `services/PetalBatch.ts`, and update `PetalBatch.ext()` if the format should be inferred from a new extension. If multiple extensions map to it, handle that there (`.jsonc` currently maps to `json`).
5. **Add tests.** Follow the existing tests: unit tests for the content/editor in `tests/`, and a CLI-level case in `tests/cli.test.ts` that runs `apply` in an isolated `HOME`/`TMPDIR`.
6. **Update docs.** Add a section to [Supported formats](./supported-formats.md).

## Testing

Bloom uses Bun's built-in test runner:

```sh
bun test
```

- `tests/cli.test.ts` spawns `bun index.ts ...` as a subprocess with a temporary `HOME` and `TMPDIR`, so tests never touch your real config or app files. It covers config seeding, editor selection, peek output and ordering, apply staging/commit, placeholders, symlinks, shared destinations, backup paths, format inference, palette and petal sources, variants, failure/recovery behavior, and help output.
- `tests/configPath.test.ts` exercises `${...}` interpolation: static paths, combined selectors, literal keys, escaping, malformed and recursive placeholders, and invalid selector types.
- `tests/palettes.test.ts` covers inline palette resolution, empty/absent sections, invalid shapes, selection changes, variants, dotted names, the petal-scoped `active_palette` macro, and source immutability.
- `tests/paletteFiles.test.ts` covers optional external palette directories: missing/empty directories, deterministic loading, comment/trailing-comma policy, ignored entries, mixed/duplicate sources, malformed files, and filesystem errors.
- `tests/petalFiles.test.ts` covers optional external petal directories: filename-derived names, missing/empty directories, deterministic loading, mixed/duplicate sources, validation, and filesystem errors.
- `tests/ghostty.test.ts` covers the Ghostty line parser and content updates (comments, repeated keys, empty values, line endings).
- `tests/shellScript.test.ts` covers the reusable shell layer: command and array lookups, static word decoding, quoting, dynamic-expression rejection, byte-to-UTF-16 offsets, and line metadata.
- `tests/borders.test.ts` covers the JankyBorders script parser, full-config reads, in-place updates, appends, quoting, repeated options, and rejected layouts.
- `tests/services/Editors/JsonEditor.test.ts` covers file utilities and `JsonContent`/`JsonEditor` behavior: JSONC comments, nested and array paths, invalid indexes, non-container traversal, snapshot isolation, backups, and cleanup.

There is no lint or format script configured. Match the existing four-space indentation, double quotes, and JSDoc style in the surrounding files.
