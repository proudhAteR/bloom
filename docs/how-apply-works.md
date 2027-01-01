---
title: How apply works
description: "Learn when Bloom changes files, where to find backups, and what to check if a write fails."
order: 5
group: Guides
---

Bloom prepares every edit on a temporary copy. Once preparation succeeds, it writes files one at a time. If a write fails, Bloom stops and leaves any earlier changes in place.

## Step by step

1. **Load the config.** Bloom creates `~/.config/bloom/config.json` if it’s missing, then parses the file and makes a temporary copy.
2. **Apply overrides, build the effective view, and check petals.** Bloom sets values from `-f`, `-s`, `-t`, and `-v` in memory, loads optional `~/.config/bloom/palettes/*.json` and `~/.config/bloom/petals/*.json` files, and builds one effective view combining inline and external palettes and petals with the computed `theme.active` value for `palettes.${theme.palette}`. External petal filenames supply petal names. A saved `theme.active`, duplicate palette or petal names, invalid palette/petal shapes, and malformed/unreadable external files stop the run before any app file, backup, or saved selection changes. Bloom validates the combined petal list, skips blank inline petals, and stops if a petal is only partially filled.
3. **Resolve every mapping.** For each configured petal in config order, Bloom expands a leading `active_palette` in `from` to `theme.active.<petal.name>`, reads each `from` path against the effective view (expanding `${...}` placeholders as described in [Dynamic paths](./dynamic-paths.md)), and clones the value. A missing source, invalid placeholder, or missing active palette stops the run before any app file or backup changes.
4. **Stage every petal.** For each petal, Bloom:
   - chooses an editor from `format`, or infers it from the extension of `path`;
   - resolves `~` and follows symlinks on the destination path to find the real file;
   - reads the file once into memory as a snapshot, parses it, applies all mappings in memory, and writes the result to a temporary working file in the system temp directory.
5. **Commit in config order.** For each staged petal, Bloom writes a backup of the bytes that petal started from, then writes the updated working file to the petal's destination path.
6. **Save overrides.** Only after every petal has committed does Bloom write the overridden config values back to `~/.config/bloom/config.json`. Only the original clone is persisted; computed `theme.active` values and external palette or petal entries are never written into the config.
7. **Clean up.** Temporary working copies are deleted, whether the run succeeded or failed. Backups stay behind.

## Reloading apps

`bloom apply` updates config files on disk. Each app decides when to read those changes. Apps that watch their config files may update immediately. If an app still shows the old settings, use its reload command or restart it. For settings loaded when a shell starts, open a new shell session.

If the file already contains the expected value, you don’t need to run `bloom apply` again. Another run can replace the [backup](#backups) from your last edit.

## Backups

Before a petal's destination is overwritten, its previous bytes are saved to a backup under the system temp directory:

```text
<system temp>/bloom-<uid>/<petal-name>/previous.<extension>
```

On Linux that is usually `/tmp/bloom-<uid>/<petal-name>/previous.<extension>`. On macOS it is under `$TMPDIR/bloom-<uid>/...`. Bloom keeps the extension from the configured path. For example, `theme.sh` becomes `previous.sh` and `settings.jsonc` becomes `previous.jsonc`. An extensionless file uses the editor format. A file named `theme` with `"format": "shell"` gets the backup name `previous.shell`.

- The backup folder is derived from the petal's `name`. Bloom trims the name and replaces characters outside `A–Z`, `a–z`, `0–9`, `.`, `_`, and `-` with `-`.
- Each time Bloom commits a petal, it replaces that petal’s backup with the snapshot it used for that edit.
- Use names that stay unique after cleanup. For example, `my app` and `my-app` share a folder. If their backup extensions also match, the second backup replaces the first.
- Backups live in the temp directory and may be cleared by your OS. Copy anything you want to keep somewhere else.

To restore a file, **check the backup before running apply again**. Compare it with the destination and copy it back manually if it’s the version you want. See [Files and environment](./files-and-environment.md#temporary-files-and-backups) to locate it.

## Symlinks and shared destination files

Bloom resolves each petal's destination with `realpath` before staging, so a symlinked config (for example, one managed by a dotfiles repo) is followed to its target. When Bloom commits, it writes through the configured path, leaving the symlink itself intact.

Petals that share a destination must use the same format. For example, if a symlink ends in `.ghostty` but points to a TOML file, set `"format": "toml"` on that petal. If the formats differ, Bloom names both petals and stops before writing any destinations, backups or saved overrides.

If two petals point at the same real file — including two different symlinks to it — the second petal starts from the first petal's staged result instead of the original file. That means:

- edits chain in config order, so both petals' mappings land in the file;
- the second petal's backup captures the file after the first petal's edits;
- the first petal’s backup still holds the original file if the backup paths are distinct.

## Failure behavior

| When it fails | What happens |
| --- | --- |
| Config is invalid or a petal is partially filled | Nothing is written to app files or backups. |
| Palette or petal configuration or an external file is invalid or duplicated | Nothing is written to app files, backups, or saved overrides. |
| A mapping source path is missing or a placeholder is invalid | Nothing is written to app files or backups. |
| A petal's destination file is missing, unreadable, or fails to parse | Nothing is written to app files or backups; earlier staged temp files are cleaned up. |
| A value is incompatible with a petal's format (for example, `null` for TOML) | Nothing is written to app files or backups. |
| An I/O error happens during the final commit (for example, a permission error on a later petal) | Earlier petals may already be updated. Check the failing file and its backup before retrying. Later petals are skipped. |
| Saving overrides fails after the app files have been written | Check the Bloom config and app files separately. Bloom does not undo completed writes. |

In other words, preparation is all-or-nothing, but the final commit is not transactional across files. If a commit fails partway through and some petals were already updated, the backups from that run hold the pre-apply contents for the petals that were committed.

## What Bloom does not do

- It does not create app config files that do not exist.
- It does not run annotated shell files or check for installed commands.
- It does not expand Ghostty's `config-file` includes or edit the files they point to; only the configured petal path is edited.
- It does not merge external edits made to an app config while `bloom apply` is running; it writes from the snapshot read during staging.
- It does not automatically restore backups. They are there for you to inspect or copy back by hand.

## See also

- [Commands](./commands.md) — flags and usage.
- [Supported formats](./supported-formats.md) — format-specific write behavior.
- [Files and environment](./files-and-environment.md) — where configs, backups, and temp files live.
- [Troubleshooting](./troubleshooting.md) — common error messages.
