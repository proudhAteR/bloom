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
const workflow = Bun.YAML.parse(await Bun.file(".github/workflows/ci.yml").text()) as {
    jobs: { release: { steps: { id?: string; run: string }[] } };
};
const publish = workflow.jobs.release.steps.find(step => step.id === "publish")!.run;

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
