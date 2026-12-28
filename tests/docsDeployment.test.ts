import { expect, test } from "bun:test";

const workflow = Bun.YAML.parse(await Bun.file(".github/workflows/deploy-docs.yml").text()) as {
    on: unknown;
    jobs: { rebuild: { steps: { run: string }[] } };
};

test("only documentation changes pushed to main trigger the website", () => {
    expect(workflow.on).toEqual({ push: { branches: ["main"], paths: ["docs/**"] } });
});

const hook = "https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/test-only";
const build = { branch: "main", worker: "bloom-website", build_uuid: "test-build" };

function request(result: object, url = hook, success = true) {
    const mock = `
        curl() {
            echo called >&2
            [[ "$*" == *"--request POST $HOOK" ]] || return 1
            echo "$RESPONSE"
        }
    `;
    return Bun.spawnSync(["bash", "-c", mock + workflow.jobs.rebuild.steps[0]!.run], {
        env: { PATH: process.env.PATH, HOOK: url, RESPONSE: JSON.stringify({ success, result }) },
    });
}

test("request a website build without logging the secret", () => {
    const run = request(build);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain(build.build_uuid);
    expect(run.stdout.toString() + run.stderr.toString()).not.toContain(hook);
});

test("reject missing hooks before sending and fail on unexpected responses", () => {
    for (const url of ["", "https://example.com/"]) {
        const run = request(build, url);
        expect(run.exitCode).not.toBe(0);
        expect(run.stderr.toString()).not.toContain("called");
    }
    for (const result of [{}, { ...build, branch: "dev" }, { ...build, worker: "other" }]) {
        expect(request(result).exitCode).not.toBe(0);
    }
    expect(request(build, hook, false).exitCode).not.toBe(0);
});
