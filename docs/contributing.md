---
title: Contributing
description: "Report bugs, suggest formats, run the tests, or contribute code and documentation."
order: 10
group: Community
---

## Good places to help

- **Report a bug.** [Open an issue](https://github.com/proudhAteR/bloom/issues) with your OS, `bloom --version`, steps to reproduce, and the expected and actual results. Remove personal data and secrets from any examples.
- **Suggest a format.** Tell us which app you use, what its config looks like, and which settings you want to change.
- **Improve a guide.** The website reads Markdown from [the CLI repo’s docs folder](https://github.com/proudhAteR/bloom/tree/main/docs). Edit the source there and use relative links between pages.
- **Contribute code.** See [Architecture](./architecture.md#adding-a-format-or-editor) for a walkthrough of a new editor.

## Development setup

Install Git and [Bun](https://bun.com), then clone the repository and install its dependencies.

```sh
git clone --branch dev https://github.com/proudhAteR/bloom.git
cd bloom
bun install
```

Run the test suite from the repository root.

```sh
bun test
```

Run the CLI from source without installing a binary. The `peek` command uses your normal Bloom config and creates it if missing.

```sh
bun run index.ts --help
bun run index.ts peek -q 'font.face'
```

The CLI requires no build step while developing — Bun runs the TypeScript directly. `./install.sh` is only needed when you want a standalone binary. Tests are split between the CLI, config path interpolation, palette and petal resolution and files, Ghostty parsing, and the JSON editor; see [Architecture](./architecture.md) for a tour of the codebase.

## What’s next

See the [project roadmap](https://github.com/proudhAteR/bloom#whats-next) for ideas such as config autocomplete and clearer command feedback. Check open issues before starting a larger change.

## Opening a pull request

1. Create a topic branch from the latest `dev`. If you use a fork, make sure it includes the upstream `dev` branch.
2. Keep the change focused — one feature or fix per pull request.
3. Run `bun test`, and add tests when you touch behavior.
4. Choose **`proudhAteR/bloom:dev`** as the base of your pull request. Describe what changed and why. If you selected `main` by mistake, edit the base branch to `dev` and recheck the diff.

For a new format or editor, the [Architecture guide](./architecture.md#adding-a-format-or-editor) lists the files to add and wire up.

Not sure where to start? Open an [issue](https://github.com/proudhAteR/bloom/issues) and say hi — I'd love to hear what you want Bloom to do next.

## Releasing to main

Only a release PR from this repository’s `dev` branch may target `main`. Include the version, changes, tested commit and validation results. Send fixes through `dev`, including urgent ones.

**Only the repository owner or a repository administrator may manually merge a release PR.** Agents may prepare the version bump and open the PR. They must stop there. Never use auto-merge or a merge queue for releases.

To prepare a release with Codex, ask `$bloom-release` to prepare a version bump. Review and merge the bump PR into `dev`, then ask the skill to resume and open the release PR. You can also follow these steps manually.

Before merging, verify the latest `dev` commit matches the reviewed release and all required checks passed. Use a merge commit to preserve the shared history of the two branches.

### Automatic release publication

Set `package.json` to a higher semantic version than the one on `main`. The release PR check rejects an existing tag or a version that only changes build metadata.

After the human merge, GitHub Actions validates the new `main` commit again. If validation passes, it creates a lightweight `v<version>` tag at that commit and publishes a GitHub Release with generated notes. Versions with a prerelease suffix such as `-alpha.2` are marked as prereleases. Label contributions with `enhancement`, `bug` or `documentation` to group the notes.

The release workflow then opens a pull request from `main` into `dev` so a maintainer can bring the release merge into `dev`. **Merge that pull request with a merge commit, not squash**, so `main` becomes part of `dev`’s history. The `dev` ruleset allows both squash and merge commits for this reason; regular contribution PRs should still be squash-merged.

### Release binaries

Ubuntu builds four archives for macOS and Linux on ARM64 and x64 using the Bun version pinned in `.github/workflows/ci.yml`. Each archive contains the executable `bloom` and `LICENSE`. The Linux builds require glibc. The macOS builds are ad-hoc signed with a checksum-pinned copy of rcodesign. They lack Apple Developer ID signing and notarization, so Gatekeeper may block downloaded binaries.

The `ci.yml` workflow runs checks and calls `build-binaries.yml` for release PRs, pushes to `main` and PRs changing workflow or release script files. The required `Validate (ubuntu-latest)` check waits for tests and any requested artifact. Only pushes to `main` can call `.github/workflows/release.yml` to publish. The separate `.github/release.yml` configures release note categories.

PRs never publish. The Ubuntu runner checks the Linux x64 executable’s version. After the merge, a separate job verifies all four archives against `checksums.txt` before tagging and attaching them to the release. Only that job can write to the repository.

### Recovering a failed release

Check the failed step in [Actions](https://github.com/proudhAteR/bloom/actions/workflows/ci.yml). If the commit is still the tip of `main`, rerun the failed job after resolving any temporary error. It can reuse a tag pointing directly to that commit and leaves a published release unchanged. If the build artifact has expired after seven days, rerun all jobs to rebuild it. If an upload left a draft, inspect its assets and notes before retrying. Resolve the draft manually or discard only the incomplete draft while keeping the tag. If the tag points elsewhere or `main` has advanced, stop and inspect the history. Prepare a new version through `dev` when needed. Never move an existing release tag.

## License

Bloom is open source under the [MIT License](../LICENSE).
