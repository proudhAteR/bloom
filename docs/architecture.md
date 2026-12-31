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
  default-seeds.json        Bundled computed paths and seed templates
models/
  BloomAnnotation.ts        Shared literal rendering and validation contract
  BloomConfig.ts            Config, petal, mapping, and format types
  Definition.ts             Named values and their declaration origins
  EffectiveConfig.ts        Read-only access to the effective configuration
  Palette.ts                Palette definitions and loaded palette file types
  Seed.ts                   Seed definitions and source types
  Selection.ts              Direct collection selections and their possible results
  Contents/
    FileContent.ts          Abstract base for editable documents
    JsonContent.ts          JSON/JSONC document model
    GhosttyContent.ts       Line-preserving Ghostty document model
    ShellContent.ts         Indexed annotations and editable shell lines
    TomlContent.ts          TOML document model
  SourceLines.ts            Exact text and line-ending splitting/joining
  Shell/
    ShellAnnotation.ts      Inline shell markers and literal validation
services/
  ConfigPathResolver.ts     ${...} interpolation for config paths
  EffectiveConfigResolver.ts  Builds one isolated view for queries or mappings
  Definitions/
    DefinitionRegistry.ts   Records names and origins and reports duplicate declarations
    SelectionResolver.ts    Resolves a literal key or reports an absent or unavailable selection
  Editors/
    FileEditor.ts           Abstract base that parses and clones files
    JsonEditor.ts           Bun.JSONC parser -> JsonContent
    GhosttyEditor.ts        Line parser -> GhosttyContent
    ShellEditor.ts          UTF-8 shell source -> ShellContent
    TomlEditor.ts           TOML parser -> TomlContent
  Palettes/
    PaletteLoader.ts        Loads external palette files
    PaletteResolver.ts      Combines palettes and resolves the selected name
  Petals/
    PetalBatch.ts           Stages, commits and cleans up a multi-petal apply
    PetalLoader.ts          Loads external petal files
    PetalResolver.ts        Combines inline and external petals and checks for duplicates
  Seeds/
    SeedSourceResolver.ts   Collects global and local declarations with their origins
    SeedResolver.ts         Registers scoped aliases and materializes computed paths
utils/
  cli.ts                    ASCII banner/menu, color, error reporting
  file.ts                   ~ expansion, paths, config/palette/petal paths, seeding, editor spawn
  ghostty.ts                Ghostty line parser
  validation.ts             Config and petal validation
tests/                      Bun tests for CLI, paths, palettes, Ghostty, JSON editor
```

## Command flow

### Startup and config loading

`index.ts` checks for an empty argument list and shows help; otherwise `cli/index.ts` hands parsing to yargs and wraps each command in `run()`, which converts thrown errors into `Error: ...` messages via `report()`.

Every real command creates a `Bloom` instance with `Bloom.create()`:

1. `fh.init()` creates the temp directory and seeds `~/.config/bloom/config.json` from `config/base.json` if missing.
2. `new JsonEditor().clone(fh.CONFIG_PATH)` reads the config, parses it as JSONC, captures a snapshot, and creates a temporary working copy.
3. `Bloom` keeps the persisted `JsonContent` clone and gives `EffectiveConfigResolver` a reference to it. Commands that need lookups call `load()` after setting any overrides. It loads `~/.config/bloom/palettes/*.json` and `~/.config/bloom/petals/*.json` concurrently, then calls `resolve()` with both sets of definitions. Call `resolve()` directly to supply in-memory definitions without reading files.

### `bloom edit`

`Bloom.open(editor)` resolves the editor and spawns it on the original config path, inheriting stdio, then waits for the exit code. No in-memory editing is involved. `edit` does not load external palette or petal files, so a broken external file cannot block access to the main config.

### `bloom peek`

- `cli/options.ts` defines each peek option with an optional `configPath`; `--themes`/`-t` now points at `palettes`.
- `peekPaths()` maps `--flower` (`-f`) to `petals` and `--themes` (`-t`) to `palettes`, then appends legacy queries and positional paths. `--petal` (`-p`) selects one named petal.
- With no selections, `Bloom.peek()` prints the parsed on-disk config without loading palette or petal files.
- With any selection, `Bloom.peek()` builds the effective view once, reads each path with `EffectiveConfig.read()`, serializes each result with `JSON.stringify(value, null, 2)`, and optionally colorizes it with `json-colorizer`. Missing active palettes get an explicit diagnostic from the effective view.
- A query such as `bloom peek -q 'selected_font.zed.features'` can use a global seed. Local seeds and definitions that need `${petal.name}` are inactive without a petal.
- All paths are resolved before anything is printed. `finally` cleans up the temporary config clone.

### `bloom apply`

`Bloom.apply(overrides)` is the core flow:

1. Each override is written into the original in-memory config clone (`font.face`, `font.size`, `theme.palette`, `theme.variant`).
2. `EffectiveConfigResolver.load()` builds one view for the entire batch. `PetalResolver` creates the isolated working document with combined petals. `PaletteResolver` returns the combined palettes and the selection result. `SeedSourceResolver` collects user declarations and their origins. `SeedResolver` registers them alongside the bundled seeds and uses the selection result to populate `theme.active` on the working document. A saved computed destination is rejected. A missing named palette only fails reads that depend on it.
3. `effectivePetals()` reads the combined `petals` array from the effective view, validates it with `isPetalList()`, and records each index before filtering out blank inline petals with `isBlankPetal()`.
4. `resolveMappings()` reads every mapping's `from` path against the effective view with `${...}` support and wraps failures with the petal name and destination. `EffectiveConfig.readMapping()` passes a `PetalContext` to `SeedResolver`. The index selects the local registry, and the literal name binds `${petal.name}` inside the definition. Bloom copies each value with `structuredClone()` so one mapping cannot mutate shared config data.
5. `PetalBatch.stage()` picks an editor from the petal's `format` or its path extension, resolves `realpath`, clones the target through the editor, applies all mappings in memory, and writes a temporary working file. The `latestByPath` map links a real path to the newest staged working file so petals sharing a target chain their edits.
6. `PetalBatch.commit()` writes each petal's `previous.<extension>` backup from its captured snapshot and then copies the working file to the destination, in config order.
7. The batch cleans up its working files in a `finally` block. After a successful batch, Bloom saves only the requested overrides from the original config clone. A separate `finally` block cleans up the config clone.

Validation uses a small set of guards in `utils/validation.ts`: a petal is either completely blank or a configured petal with non-blank `name` and `path`, a valid optional `format`, and at least one mapping with non-blank `from` and `to`. The palette and petal services validate external files and check for duplicate names. `SeedResolver` reports deferred selection errors when a query or a mapping needs an unavailable value.

### Seed resolution

`PetalResolver.resolveWithOrigins()` keeps the source file or inline index of each petal alongside the combined list. Two inline entries named `zed` can define different local seeds. Each entry looks up its own declarations first, then falls back to the global registry. The origin metadata stays outside the JSON document.

`SeedSourceResolver` protects bundled aliases and effective root keys. Bloom reserves `petals` even when the main config omits it so an alias cannot supply the list of destinations for `apply`. `SeedResolver` checks identifiers, source paths and direct references to other seeds at registration. It reads selector values only when a lookup uses the seed.

A computed path such as `theme.active` becomes part of the effective document. A seed such as `active_palette` expands only at the start of a source path. The resolver reads the target before traversing the suffix. Placeholders in that suffix read from the config root. A missing static child returns `undefined` for a query and raises a mapping error with the seed, template and declaration site during `apply`.

## The content/editor model

Bloom separates **what a file contains** from **how it is read and cloned**:

- **`FileContent<TData, TPath, TValue>`** (`models/Contents/FileContent.ts`) owns the captured `snapshot` bytes, temporary file path, display name, `cleanup()` and `backup()`. Subclasses provide `data`, `read()`, `set()` and `apply()`. JSON, TOML and Ghostty expose a writable `data` field. Shell keeps its lines and annotation index in private fields and returns a copy through `data`. Use `set()` to record edits for serialization.
- **`FileEditor<T>`** (`services/Editors/FileEditor.ts`) implements `clone()`. Each editor implements `parse()` to validate the file and return its content. Once parsing succeeds, `clone()` writes the exact snapshot bytes to the temporary working file.
- **`SourceLines`** (`models/SourceLines.ts`) splits and rejoins source text while preserving original line endings.
- **`PetalBatch`** owns editor selection and the stage/commit lifecycle.
- **`EffectiveConfigResolver`** coordinates the loaders and resolvers. It combines user seeds with the bundled definitions from `config/default-seeds.json` and returns an **`EffectiveConfig`** for read-only lookups. External definitions and computed values stay separate from the config clone that `Bloom.apply()` saves.

Current format-specific behavior:

| Content class | Reads/updates | Write strategy |
| --- | --- | --- |
| `JsonContent` | `dot-prop` paths over parsed JSON; remembers mutations | `jsonc-parser` edits the snapshot using the detected indentation and line endings |
| `GhosttyContent` | Parsed line objects; looks up/updates the last active assignment | Rebuilds text from original line strings plus replacements/appends; preserves comments and endings |
| `ShellContent` | Looks up existing literals by unique annotation key | Joins the edited lines with their original endings and optional UTF-8 byte order mark |
| `TomlContent` | `dot-prop` paths over parsed tables; rejects `null` recursively | `@decimalturn/toml-patch` patch of the original text, preserving comments |

## Inline annotations

`BloomAnnotation` recognizes the shared `bloom:key` convention. A subclass calls `findMarker(line, comment)` with its line comment delimiter. The helper returns the key, the source before the marker and the exact marker text including whitespace. It ignores full-line comments.

The subclass splits the source into a literal and its surrounding text. It passes these to the base constructor as an `AnnotationParts` object with named fields for `key`, `value`, `prefix` and `suffix`. Calling `render(value)` runs the subclass's `validate()` method and returns a new line. The original annotation stays unchanged.

`ShellAnnotation` calls `findMarker(line, "#")` and keeps its assignment and literal patterns in the shell model. Its `ShellAnnotationParts` extends `AnnotationParts` with the literal kind. This determines how `formatValue()` converts a mapped scalar to text and how `render()` validates it. Other formats can implement validation without regular expressions.

```ts
const line = 'FONT_FAMILY="Mono"  # bloom:family';
const font = ShellAnnotation.parse(line);

font?.key;                    // "family"
font?.value;                  // "Mono"
font?.render("Example Mono"); // 'FONT_FAMILY="Example Mono"  # bloom:family'
```

Pass one line without its ending to `parse()`. When working with a file, use `SourceLines.split()` and pass each line's `text`. Keep its `ending` for `SourceLines.join()`. Quotes, indentation, spacing and the marker stay in place across repeated edits.

### Shell marker and literal rules

A marker starts with a space or tab followed by `# bloom:key` at the end of the line. Keys accept ASCII letters, digits, underscores, dots and hyphens. A dot is part of the key. Trailing spaces and tabs are preserved. Blank lines, full-line comments and lines without a valid trailing marker return `undefined`.

| Example | Supported form |
| --- | --- |
| `FONT_SIZE=12  # bloom:size` | Bash, Zsh and POSIX sh use a single assignment with no spaces around `=`. A space after `=` can put the next word in command position. |
| `set -g FONT_SIZE 12  # bloom:size` | Fish uses `set` with optional [scope and export flags](./supported-formats.md#supported-lines), a variable name and one literal. |
| `$FontSize = 12  # bloom:size` | PowerShell uses a dollar-prefixed variable with optional spacing around `=`. Bloom accepts only decimal numbers unquoted because bare words can invoke commands. |

The same check applies to the original literal and each replacement. Bare values must be nonempty and use ASCII letters, digits or `_.,:/@+-`. Matching single or double quotes also allow spaces, `#` and the empty string. For example, use `COLOR="#123456" # bloom:accent` for a hex color with a leading hash.

A valid marker on an unsupported expression throws a `TypeError`. Examples include variable expansions, command substitutions, escaped quotes, multiple values and a second marker. Bloom never executes the script or checks for installed programs.

The model examines one line at a time. It cannot detect a surrounding here-document, multiline string or continued command. Place markers only on standalone settings whose values are data. The model does not validate the whole script or determine how a program will interpret a value later.

### Editing an annotated shell file

`PetalBatch` selects `ShellEditor` for [shell petals](./supported-formats.md#shell). Shell files use the same staging, backup and cleanup flow as other formats. If `theme.sh` contains the `# bloom:family` line above, you can preview an edit in a temporary working copy.

```ts
const content = await new ShellEditor().clone("theme.sh");
try {
    content.set("family", "Example Mono");
    await content.apply(content.tmp);
    console.log(await Bun.file(content.tmp).text());
} finally {
    await content.cleanup();
}
```

`ShellEditor` captures the original bytes once. It rejects invalid UTF-8 and keeps any byte order mark separate so the first line can carry a marker. `ShellContent` indexes each annotation by its exact, case-sensitive key. Duplicate keys and unsupported annotated expressions fail before `clone()` creates the temporary file.

- `read()` and `data` each return a copy of the current shell lines. Editing that copy leaves the document unchanged. Use `set()` for edits and read again to see the result.
- `read(key)` returns the current unquoted text or `undefined` for a missing key.
- `set(key, value)` accepts strings, booleans and finite numbers. It converts the value to text and validates it against the original literal's quoting rules before changing the line. A missing key or invalid value throws and leaves previous edits intact.
- `apply(file)` writes to the supplied destination. Passing `content.tmp` keeps the source file untouched. The snapshot always holds the original bytes.

## Adding a format or editor

To teach Bloom a new config format:

1. **Add the format name.** Add the string literal to `PetalFormat` in `models/BloomConfig.ts`. The CLI requires a separate editor registration in step 4.
2. **Create the content model.** Add `models/Contents/<Name>Content.ts` extending `FileContent`, implementing `read`, `set`, and `apply`, plus any parser helper under `utils/`. Decide how it handles comments, value types, and formatting.
3. **Create the editor.** Add `services/Editors/<Name>Editor.ts` extending `FileEditor` and implement `parse(source, app)` to capture the snapshot, parse it, and return your content class.
4. **Register the editor and extension.** Import it into the `editors` map in `services/Petals/PetalBatch.ts`, and update `PetalBatch.ext()` if the format should be inferred from a new extension. If multiple extensions map to it, handle that there (`.jsonc` currently maps to `json`).
5. **Add tests.** Follow the existing tests: unit tests for the content/editor in `tests/`, and a CLI-level case in `tests/cli.test.ts` that runs `apply` in an isolated `HOME`/`TMPDIR`.
6. **Update docs.** Add a section to [Supported formats](./supported-formats.md).

## Testing

Bloom uses Bun's built-in test runner:

```sh
bun test
```

- `tests/cli.test.ts` spawns `bun index.ts ...` as a subprocess with a temporary `HOME` and `TMPDIR`, so tests never touch your real config or app files. It covers config seeding, editor selection, peek output and ordering, apply staging/commit, placeholders, symlinks, shared destinations, backup paths, format inference, palette and petal sources, variants, failure/recovery behavior, and help output.
- `tests/services/Definitions/` covers registration order, duplicate diagnostics, literal keys and selection results.
- `tests/services/Seeds/` covers user declaration shapes, reserved names and scope origins.
- `tests/seeds.test.ts` covers scoped seeds, computed values, deferred errors and isolation of selected objects.
- `tests/configPath.test.ts` exercises `${...}` interpolation: static paths, combined selectors, literal keys, escaping, malformed and recursive placeholders, and invalid selector types.
- `tests/services/EffectiveConfigResolver.test.ts` checks source isolation, pending overrides, external file reloads and computed destination conflicts.
- `tests/palettes.test.ts` covers inline palette resolution, empty/absent sections, invalid shapes, selection changes, variants, dotted names, the contextual `active_palette` seed, and source immutability.
- `tests/paletteFiles.test.ts` covers optional external palette directories: missing/empty directories, deterministic loading, comment/trailing-comma policy, ignored entries, mixed/duplicate sources, malformed files, and filesystem errors.
- `tests/petalFiles.test.ts` covers optional external petal directories: filename-derived names, missing/empty directories, deterministic loading, mixed/duplicate sources, validation, and filesystem errors.
- `tests/ghostty.test.ts` covers the Ghostty line parser and content updates (comments, repeated keys, empty values, line endings).
- `tests/bloomAnnotation.test.ts` covers shared marker recognition with several comment delimiters, format-specific validation and immutable rendering.
- `tests/shellAnnotation.test.ts` covers marker recognition, literal validation, repeated edits, quoting and line endings.
- `tests/shellContent.test.ts` covers literal keys, duplicate and missing annotations, value conversion and failed edits.
- `tests/services/Editors/ShellEditor.test.ts` covers exact snapshots, UTF-8 validation, byte order marks, preview files and cleanup.
- `tests/services/Editors/JsonEditor.test.ts` covers file utilities and `JsonContent`/`JsonEditor` behavior: JSONC comments, nested and array paths, invalid indexes, non-container traversal, snapshot isolation, backups, and cleanup.

There is no lint or format script configured. Match the existing four-space indentation, double quotes, and JSDoc style in the surrounding files.
