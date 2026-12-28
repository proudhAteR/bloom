import { expect, test } from "bun:test";
import { releaseVersion } from "../.github/scripts/release-version";

test("prerelease numbers sort numerically and stable builds can follow them", () => {
    expect(releaseVersion("0.1.0-alpha.2", "0.1.0-alpha.10")).toEqual({
        tag: "v0.1.0-alpha.10", prerelease: true,
    });
    expect(releaseVersion("1.0.0-rc.1", "1.0.0+build-1")).toEqual({
        tag: "v1.0.0+build-1", prerelease: false,
    });
});

test("reject invalid versions, downgrades and metadata-only changes", () => {
    for (const version of [null, "1.0.0", "1.0.0+2", "0.9.9", "1.0.0-beta", "2.0", "v2.0.0",
        "2.0.00", "2.0.0-01", "2.0.0-rc..1", "2.0.0\ntag=oops"]) {
        expect(() => releaseVersion("1.0.0", version)).toThrow();
    }
});

// Run the actual workflow shell with a local stand-in for every GitHub call.
const workflow = Bun.YAML.parse(await Bun.file(".github/workflows/release.yml").text()) as {
    jobs: {
        release: { steps: { id?: string; run: string }[] };
        "sync-dev": { steps: { run: string }[] };
    };
};
const publish = workflow.jobs.release.steps.find(step => step.id === "publish")!.run;
const syncDev = workflow.jobs["sync-dev"].steps[0]!.run;

function simulateRelease(head: string, tagSha: string, state = "missing") {
    const mock = `
        set -e
        if ! command -v sha256sum >/dev/null; then sha256sum() { shasum -a 256 "$@"; }; fi
        work=$(mktemp -d)
        trap 'rm -rf "$work"' EXIT
        cd "$work"
        for file in bloom-{darwin,linux}-{arm64,x64}.tar.gz; do echo "$file" > "$file"; done
        sha256sum bloom-*.tar.gz > checksums.txt
        if [[ "$STATE" == corrupt ]]; then echo damaged > bloom-linux-arm64.tar.gz; fi
        gh() {
            case "$1 $2" in
                "api repos/test/bloom/git/ref/heads/main") echo "$HEAD_SHA" ;;
                "api repos/test/bloom/git/matching-refs/tags/v1.0.0")
                    if [[ -n "$TAG_SHA" ]]; then
                        printf '[{"ref":"refs/tags/v1.0.0","object":{"sha":"%s"}}]' "$TAG_SHA"
                    else
                        echo '[]'
                    fi ;;
                "api --method") echo "$*" ;;
                "release view")
                    [[ "$STATE" == published || "$STATE" == draft ]] || return 1
                    if [[ "$STATE" == draft ]]; then echo true; else echo false; fi ;;
                "release create") echo "$*" ;;
                *) exit 2 ;;
            esac
        }
    `;
    const result = Bun.spawnSync(["bash", "-c", mock + publish], {
        env: {
            PATH: process.env.PATH, GH_REPO: "test/bloom", GITHUB_SHA: "tested",
            TAG: "v1.0.0", PRERELEASE: "false", HEAD_SHA: head, TAG_SHA: tagSha,
            STATE: state,
        },
    });
    return { code: result.exitCode, output: result.stdout.toString() };
}

test("publish only the tested commit and resume after a partial release", () => {
    const first = simulateRelease("tested", "");
    expect(first.code).toBe(0);
    expect(first.output).toContain("ref=refs/tags/v1.0.0 -f sha=tested");
    expect(first.output).toContain("release create v1.0.0 --verify-tag --target tested");
    expect(first.output).toContain(
        "bloom-darwin-arm64.tar.gz bloom-darwin-x64.tar.gz bloom-linux-arm64.tar.gz bloom-linux-x64.tar.gz checksums.txt"
    );
    const retry = simulateRelease("tested", "tested");
    expect(retry.code).toBe(0);
    expect(retry.output).not.toContain("POST");
    expect(retry.output).toContain("release create");
    const done = simulateRelease("tested", "tested", "published");
    expect(done.code).toBe(0);
    expect(done.output).not.toMatch(/POST|release create/);
});

test("never publish a stale commit or replace a conflicting tag", () => {
    for (const result of [simulateRelease("newer", ""), simulateRelease("tested", "other")]) {
        expect(result.code).toBe(1);
        expect(result.output).not.toMatch(/POST|release create/);
    }
});

test("stop before tagging damaged assets and leave partial drafts for review", () => {
    for (const result of [simulateRelease("tested", "", "corrupt"), simulateRelease("tested", "tested", "draft")]) {
        expect(result.code).not.toBe(0);
        expect(result.output).not.toMatch(/POST|release create/);
    }
});

function simulateSync(status: string, main = "tested", existing = "") {
    const mock = `
        gh() {
            case "$1 $2" in
                "api repos/test/bloom/git/ref/heads/main") echo "$MAIN_SHA" ;;
                "api repos/test/bloom/git/ref/heads/dev") echo "dev-sha" ;;
                "api repos/test/bloom/compare/dev-sha...$MAIN_SHA") echo "$STATUS" ;;
                "pr list") echo "$EXISTING" ;;
                "pr create") echo "$*" ;;
                *) exit 2 ;;
            esac
        }
    `;
    const result = Bun.spawnSync(["bash", "-c", mock + syncDev], {
        env: {
            PATH: process.env.PATH, GH_REPO: "test/bloom", GITHUB_SHA: "tested",
            MAIN_SHA: main, STATUS: status, EXISTING: existing,
        },
    });
    return { code: result.exitCode, output: result.stdout.toString() };
}

test("open a merge-commit sync PR from main into dev without duplicating it", () => {
    for (const status of ["identical", "behind"]) {
        const result = simulateSync(status);
        expect(result.code).toBe(0);
        expect(result.output).not.toContain("pr create");
    }
    for (const status of ["ahead", "diverged"]) {
        const result = simulateSync(status);
        expect(result.code).toBe(0);
        expect(result.output).toContain("pr create --repo test/bloom --base dev --head main");
        expect(result.output).toContain("--title Sync dev with main after release");
        expect(result.output).toContain("Merge with a merge commit, not squash.");
    }
    const existing = simulateSync("ahead", "tested", "12");
    expect(existing.code).toBe(0);
    expect(existing.output).toContain("Pull request #12 already syncs dev with main.");
    expect(existing.output).not.toContain("pr create");
    for (const result of [simulateSync("ahead", "newer"), simulateSync("unknown")]) {
        expect(result.code).toBe(1);
        expect(result.output).not.toContain("pr create");
    }
});

const ci = Bun.YAML.parse(await Bun.file(".github/workflows/ci.yml").text()) as {
    jobs: {
        checks: { steps: { id?: string; run: string }[] };
        validate: { steps: { run: string }[] };
    };
};

test("build archives for main and packaging changes, skip routine development", () => {
    const plan = ci.jobs.checks.steps.find(step => step.id === "plan")!.run;
    for (const [ref, base, changed, expected] of [
        ["refs/heads/dev", "", "0", "false"],
        ["refs/pull/1/merge", "dev", "0", "false"],
        ["refs/pull/1/merge", "dev", "1", "true"],
        ["refs/pull/1/merge", "main", "0", "true"],
        ["refs/heads/main", "", "0", "true"],
    ] as const) {
        const result = Bun.spawnSync(["bash", "-ec", `
            git() { return "$CHANGED"; }
            GITHUB_OUTPUT=$(mktemp)
            trap 'rm -f "$GITHUB_OUTPUT"' EXIT
            ${plan}
            cat "$GITHUB_OUTPUT"
        `], {
            env: {
                PATH: process.env.PATH, GITHUB_REF: ref, GITHUB_BASE_REF: base,
                CHANGED: changed,
            },
        });
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString()).toContain("package=" + expected);
    }
});

test("the required check fails closed when tests or requested binaries are missing", () => {
    const gate = ci.jobs.validate.steps[0]!.run;
    for (const [CHECKS, PACKAGE, BUILD, ASSETS, passes] of [
        ["success", "false", "skipped", "", true],
        ["success", "true", "success", "123", true],
        ["failure", "false", "skipped", "", false],
        ["success", "true", "failure", "", false],
        ["success", "true", "skipped", "", false],
        ["success", "true", "success", "", false],
        ["success", "", "skipped", "", false],
    ] as const) {
        const result = Bun.spawnSync(["bash", "-ec", gate], {
            env: { PATH: process.env.PATH, CHECKS, PACKAGE, BUILD, ASSETS },
        });
        expect(result.exitCode === 0).toBe(passes);
    }
});
