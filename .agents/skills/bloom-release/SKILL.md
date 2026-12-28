---
name: bloom-release
description: Recommend the next Bloom version, prepare a version bump or resume a dev-to-main release pull request for human review.
---

# Bloom release preparation

**Never approve or merge the release PR. Only a human repository owner or administrator may personally merge it.** This applies even with admin credentials, passing checks or prior approval. Never enable auto-merge, enqueue a merge, delegate merging, bypass protections, update main directly, push tags or publish a release. Stop at the human handoff.

1. Verify origin is proudhAteR/bloom. Fetch main, dev and tags. Inspect existing bump and release PRs to resume without duplicates. For advice or a preview, stay read-only.
2. Apply the version policy below and follow the version approval step before preparing or resuming a release.
3. For an authorized bump, work from origin/dev on chore/release-v<VERSION> in a clean worktree. Change only the version and matching references. Run bun run tsc --noEmit, bun test and bun build --compile index.ts with a temporary output path. Clean up temporary output. Stop on failure.
4. When authorized to publish the preparation, push only the topic branch and open a bump PR targeting dev. Return its link and wait for a human merge. On resume, verify the intended version landed on origin/dev and review any intervening changes. If the scope changes the rationale or proposed version, repeat the version approval step before proceeding.
5. When authorized, open or reuse the same-repository dev to main PR titled Release v<VERSION>. Include the reviewed dev SHA, changes, validation results and this notice in the body.

   **Human merge required. Only the repository owner or a repository administrator may manually merge this release. Agents must never merge it or enable automatic merging.**

6. Return the PR link, checks and outstanding issues. Stop. If protections are missing or checks fail, flag them for the owner.
7. When resuming after the human merge and publication, verify the release workflow opened a pull request from `main` into `dev`. Tell the user to merge it with a merge commit, not squash. Never merge that pull request or rewrite `dev` yourself. If the workflow failed, report the failure without discarding newer commits.

## Version approval

**Show the proposal in chat and stop for explicit approval.** Do this even when the initial request names a version or asks to prepare the release. Before approval, do not create a branch or worktree, edit files, commit, push or open a PR.

- Show the current published version → proposed version. Summarize the user-visible changes that drove the decision, citing the relevant PRs or commits. Explain the bump and why the release channel stays or changes. If the maintainer requested an override, show how it differs from the policy.
- For advice only or a recommendation of no release, end with the summary. Otherwise ask, “Should I proceed with `<version>`, or would you like a different version?” Wait for a reply.
- If the maintainer requests a change, validate the new target, present the revised summary and wait again. Only proceed after the maintainer explicitly accepts the latest proposal. Silence and elapsed time never count as approval.
- On resume, reuse approval only for the same version and rationale. If approval is missing or the release scope changes the decision, present a fresh proposal. Version approval never authorizes a release merge.

## Version policy

Read the version in `origin/main:package.json` and verify the corresponding published `v<VERSION>` tag is reachable from main. Include prereleases. If the tag or release is missing, or a newer release has already shipped, stop and reconcile the baseline. Compare the published tag to `origin/dev` for the full release scope, including unreleased changes already on main. Separately check `origin/main...origin/dev` for the PR diff. If dev already has a higher version, verify and resume that bump instead of incrementing twice.

Classify the net change by its effect on users. Check the diff and merged PRs, including reverts. Treat labels and commit prefixes as hints. Pick the highest applicable row **once per release**, regardless of commit count.

| Impact, highest first | During alpha, beta or rc | Stable version |
| --- | --- | --- |
| Breaking change, such as removing a CLI flag or invalidating supported configurations | Bump minor before 1.0, otherwise major. Reset the channel counter to 1. | Bump minor before 1.0, otherwise major |
| New capability, such as a command, format or config option | Bump minor and reset the channel counter to 1 | Bump minor |
| Compatible fix or improvement to existing behavior, including installation | Increment only the channel counter | Bump patch |
| Only docs, tests, CI, tooling or internal refactoring with no user impact | No release | No release |

Reset lower numeric components to zero on a minor or major bump. Keep the current channel unless the maintainer explicitly requests a change. For an explicit promotion, keep the numeric core and start the requested channel at 1, or remove the suffix for stable. If a promotion also includes changes requiring a higher numeric core, ask for the exact target. Never infer readiness for 1.0.

Use a maintainer's explicit version as the proposed target, subject to the same approval step. Accept an optional leading `v` in the request and omit it from `package.json`. Before editing, require valid SemVer, strictly higher precedence than main and an unused tag. Build metadata alone cannot increase precedence. Stop on conflicting pending bumps, ambiguous impact or an unfamiliar channel rather than guessing.

### Examples

- From `0.1.0-alpha.1`, two fixes yield `0.1.0-alpha.2`. Adding a new format alongside them yields `0.2.0-alpha.1`.
- On explicit request, promote `0.1.0-alpha.3` to `0.1.0-beta.1`, `0.1.0-beta.4` to `0.1.0-rc.1`, or `0.1.0-rc.2` to `0.1.0`.
- A breaking change takes `0.4.2` to `0.5.0` and `1.4.2` to `2.0.0`.
