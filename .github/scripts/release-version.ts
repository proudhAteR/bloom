import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// Bun compares precedence, but also accepts loose versions such as "1.2".
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;

function parseVersion(value: unknown) {
    const match = typeof value === "string" && value.match(semver);
    if (!match || match[4]?.split(".").some(part => /^0\d+$/.test(part))) {
        throw new Error("Expected a valid SemVer version in package.json");
    }
    return { version: match[0], prerelease: !!match[4] };
}

export function releaseVersion(previous: unknown, current: unknown) {
    const { version, prerelease } = parseVersion(current);
    // Build metadata has no precedence, including metadata containing hyphens.
    const precedence = (v: string) => v.replace(/\+.*/, "");
    if (Bun.semver.order(precedence(version), precedence(parseVersion(previous).version)) !== 1) {
        throw new Error("Bump package.json above the version on main before releasing");
    }
    return { tag: "v" + version, prerelease };
}

if (import.meta.main) {
    const { BASE_SHA, GITHUB_OUTPUT } = process.env;
    if (!BASE_SHA || !GITHUB_OUTPUT) throw new Error("Missing release validation context");
    const previous = JSON.parse(execFileSync("git", ["show", BASE_SHA + ":package.json"], { encoding: "utf8" }));
    const current = await Bun.file("package.json").json();
    const { tag, prerelease } = releaseVersion(previous.version, current.version);
    if (process.env.GITHUB_EVENT_NAME === "pull_request" && execFileSync("git", ["tag", "--list", tag]).length) {
        throw new Error(tag + " already exists. Choose a new version.");
    }
    appendFileSync(GITHUB_OUTPUT, `tag=${tag}\nprerelease=${prerelease}\n`);
}
