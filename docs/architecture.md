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
  SourceLines.ts            Exact text and line-ending splitting/joining
  Shell/
    ShellScript.ts          Declaration lookups and source-preserving rendering
    ShellTarget.ts          Pending whole-word or named option edit
    ShellVariable.ts        Editable right-hand side of a standalone assignment
    ShellCommand.ts         Command identification and arguments
    ShellArray.ts           Indexed array declarations and elements
    ShellWord.ts            Source spans, decoded values and quoting
services/
  PaletteLoader.ts          Optional external palette file loader
  PaletteResolver.ts        Builds combined palettes and computed theme.active
  PetalLoader.ts            Optional external petal file loader
  PetalResolver.ts          Combines inline and external petals with duplicate checks
  PetalBatch.ts             Stage, commit, and clean up a multi-petal apply
  Parsers/
    ShellParser.ts          Bash syntax validation and conversion into Shell models
  Editors/
    FileEditor.ts           Abstract base that parses and clones files
    JsonEditor.ts           Bun.JSONC parser -> JsonContent
    GhosttyEditor.ts        Line parser -> GhosttyContent
    TomlEditor.ts           TOML parser -> TomlContent
utils/
  cli.ts                    ASCII banner/menu, color, error reporting
  configPath.ts             ${...} interpolation for config paths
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
- **`SourceLines`** (`models/SourceLines.ts`) splits and rejoins source text while preserving original line endings.
- **`PetalBatch`** owns editor selection and the stage/commit lifecycle.
- **`PaletteLoader`**, **`PaletteResolver`**, **`PetalLoader`**, **`PetalResolver`**, and **`EffectiveConfig`** load optional palette and petal files, validate and combine them with the persisted config, and expose read-only path lookups with active-palette diagnostics.

Current format-specific behavior:

| Content class | Reads/updates | Write strategy |
| --- | --- | --- |
| `JsonContent` | `dot-prop` paths over parsed JSON; remembers mutations | `jsonc-parser` edits the snapshot using the detected indentation and line endings |
| `GhosttyContent` | Parsed line objects; looks up/updates the last active assignment | Rebuilds text from original line strings plus replacements/appends; preserves comments and endings |
| `TomlContent` | `dot-prop` paths over parsed tables; rejects `null` recursively | `@decimalturn/toml-patch` patch of the original text, preserving comments |

## Shell inspection

Shell inspection and editing are internal. Bloom does not yet register a `shell` petal format.

`ShellParser` is the only service that imports `unbash`. It reads Bash source without running it. The parser checks the whole syntax tree for reported errors, including nested scripts and incomplete here-documents. It then collects top-level commands, standalone variable assignments and ordinary array declarations. Commands inside functions, conditionals, pipelines, subshells and command substitutions stay out of the results.

```ts
const script = new ShellParser().parse('options=(width=6)\n~/.bun/bin/app "${options[@]}"');
const option = script.arrays("options")[0]?.at(0)?.assignment();
const command = script.commands("app")[0];

option?.value;       // "6"
command?.executable; // "~/.bun/bin/app"
command?.args[0]?.isStatic; // false, the array reference requires expansion
```

- **`ShellScript`** retains the original source. Its `commands()` and `arrays()` methods return all supported matches in source order, including duplicates.
- **`ShellCommand`** keeps the executable word, decoded path, basename, arguments and background flag. A basename matches across directories. An explicit path must match exactly. No lookup uses `PATH` or requires an installed app. The parser skips dynamic executables such as `$HOME/bin/app`.
- **`ShellArray`** exposes elements in source order. Explicit indices, appends, background assignments and declaration builtins can conflict with an ordinary declaration. Check `script.hasUnsupportedAssignment(name)` before treating a single match as unambiguous.
- **`ShellWord`** keeps the original spelling, quote style and decoded value for supported single-line literals. The `wholeQuoted` flag distinguishes `"width=6"` from `width="6"`. Dynamic and multiline words retain their source span but have no static value. Calling `assignment()` on one throws a `TypeError`.

The parser normalizes CRLF in a temporary string because `unbash` treats carriage returns as word content. It maps offsets back to the original UTF-16 positions so `script.source.slice(word.start, word.end)` always yields `word.raw`, even with mixed line endings and emoji. LF-only scripts use the parser's offsets directly.

### Editing Shell values in memory

Use the singular lookups `variable()`, `array()` and `command()` to select an existing target. A missing name returns `undefined`. An ambiguous match throws a `TypeError`. Variables and arrays share a namespace, so a name assigned both ways is ambiguous.

```ts
const script = new ShellParser().parse([
    'FONT="Mono" # default',
    "colors=(red blue)",
    "options=(width=6)",
    "app height=40 &",
].join("\n"));

script.variable("FONT")?.set("Geist Mono");
script.array("colors")?.element(0)?.set("green");
script.array("options")?.assignment("width")?.set("8");
script.command("app")?.assignment("height")?.set("45");

script.variable("FONT")?.read(); // "Geist Mono"
const updated = script.render();
```

The first line of `updated` is `FONT="Geist Mono" # default`. The original text remains available through `script.source`. Neither parsing nor rendering writes to disk or runs the script.

- **Variables.** `ShellVariable` extends `ShellTarget` and covers only the value after the equals sign. Empty assignments such as `FONT=` are editable. Command-local assignments such as `FONT=Mono app` are skipped. Declaration builtins such as `export FONT=Mono`, dynamic values and unquoted home-directory expansions are unsupported.
- **Options and elements.** `assignment(key)` requires a unique key and static words throughout the argument or element list. An expansion could introduce a duplicate key at runtime. `element(index)` selects one word by its original zero-based source position. A named option and its array index may be read together, but conflicting writes to the same word throw before replacing the pending edit.
- **Pending values.** Read a target with `read()` to see its latest value. Parsed words retain their original text. `set()` accepts single-line strings without NUL characters. Setting the original value cancels the edit and restores the exact spelling, including escapes.
- **Rendering.** `ShellScript.render()` checks for overlapping ranges and replaces words from right to left, so a longer replacement cannot shift a remaining edit. The encoder preserves whole-word and value-only quotes and quotes unsafe unquoted replacements.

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
- `tests/shellParser.test.ts` covers syntax errors, top-level discovery, dynamic expressions, Unicode, mixed line endings and source spans.
- `tests/shellScript.test.ts` covers declaration lookups, ambiguity, overlapping ranges and rendering several edits in one document.
- `tests/shellTarget.test.ts` covers named options, indexed elements, pending values, conflicting edits and literal quoting.
- `tests/shellVariable.test.ts` covers standalone assignments, empty values, unsupported declarations and reversions.
- `tests/shellCommand.test.ts` covers command names, executable paths, background invocations and dynamic executable words.
- `tests/shellWord.test.ts` covers decoding, assignment keys, quote placement, escaping and offsets after multibyte text.
- `tests/services/Editors/JsonEditor.test.ts` covers file utilities and `JsonContent`/`JsonEditor` behavior: JSONC comments, nested and array paths, invalid indexes, non-container traversal, snapshot isolation, backups, and cleanup.

There is no lint or format script configured. Match the existing four-space indentation, double quotes, and JSDoc style in the surrounding files.
