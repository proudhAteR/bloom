# Bloom

## Branch workflow

- Start each change on a topic branch from the latest `origin/dev`. For contributions, target `dev` explicitly when opening a pull request (`gh pr create --base dev`).
- Only release PRs from this repository’s `dev` may target `main`. Agents may prepare them but must never approve, merge, enqueue, enable auto-merge, or push to `main`. Only a human owner or repository administrator may manually merge a release PR. Follow the [maintainer release process](docs/contributing.md#releasing-to-main).
- After a release, the workflow opens a PR from `main` into `dev`. A human must merge it with a merge commit, not squash; agents must never merge it or rewrite `dev`.

## Code Review Rules

- Preserve the existing object-oriented architecture.
- Respect the FileEditor and FileContent abstractions.
- Avoid unnecessary dependencies and special cases.
- Flag writes that could truncate a configuration file or overwrite unrelated values. Preserve comments and formatting where supported.
- Verify that validation or staging failures leave destinations, backups, and saved selections unchanged.
- Check that each petal backs up the exact pre-edit bytes before writing its destination. Flag changes that make recovery harder after a partial apply.
- Clean up temporary working copies on success and failure, keeping backups available for recovery.
- Flag behavioral changes without adequate tests.
- Prioritize actual bugs and regressions over stylistic preferences.
