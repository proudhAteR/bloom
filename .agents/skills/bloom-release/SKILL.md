---
name: bloom-release
description: Prepare a Bloom version bump and a dev-to-main release pull request for human review. Use for release preparation or resuming a pending bump.
---

# Bloom release preparation

**Never approve or merge the release PR. Only a human repository owner or administrator may personally merge it.** This applies even with admin credentials, passing checks or prior approval. Never enable auto-merge, enqueue a merge, delegate merging, bypass protections, update main directly, push tags or publish a release. Stop at the human handoff.

1. Verify origin is proudhAteR/bloom. Fetch main, dev and tags. Inspect existing bump and release PRs to resume without duplicates. For advice or a preview, stay read-only.
2. Review changes since the last release on main and compare origin/main...origin/dev. Use the requested version or recommend a SemVer increment that preserves the current prerelease channel. Check package.json, CLI version references and existing tags. Stop on a version conflict.
3. For an authorized bump, work from origin/dev on chore/release-v<VERSION> in a clean worktree. Change only the version and matching references. Run bun run tsc --noEmit, bun test and bun build --compile index.ts with a temporary output path. Clean up temporary output. Stop on failure.
4. When authorized to publish the preparation, push only the topic branch and open a bump PR targeting dev. Return its link and wait for a human merge. On resume, verify the intended version landed on origin/dev and review any intervening changes.
5. When authorized, open or reuse the same-repository dev to main PR titled Release v<VERSION>. Include the reviewed dev SHA, changes, validation results and this notice in the body.

   **Human merge required. Only the repository owner or a repository administrator may manually merge this release. Agents must never merge it or enable automatic merging.**

6. Return the PR link, checks and outstanding issues. Stop. If protections are missing or checks fail, flag them for the owner.
