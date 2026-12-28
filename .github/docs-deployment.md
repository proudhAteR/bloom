# Website documentation updates

Astro builds static pages from the Markdown in Bloom’s `main` branch. When a push to `main` changes `docs/**`, [the documentation workflow](workflows/deploy-docs.yml) asks Cloudflare to rebuild the website. Pull requests and pushes to `dev` never call the hook. Website builds run independently of CLI publication.

## One-time setup before enabling on main

1. In Cloudflare Workers & Pages, open `bloom-website` → Settings → Builds. Verify that Workers Builds is connected to `proudhAteR/Bloom-website` with `main` as the production branch. Connecting a repository can start a deployment.
2. Use the website’s locked dependencies and a compatible Node version from its `package.json`. Set the build command to `BLOOM_DOCS_DIR=github bun run check` and the deploy command to `bunx cf deploy --prebuilt`.
3. Under Builds → Deploy Hooks, [create a hook](https://developers.cloudflare.com/workers/ci-cd/builds/deploy-hooks/) for the website’s `main` branch. Store the complete URL as the Actions secret `BLOOM_DOCS_DEPLOY_HOOK` in the **Bloom CLI** repository. Anyone with the URL can request a build. Keep it out of commits and logs.

## Verification and recovery

The workflow checks that Cloudflare accepted a build for the expected Worker and branch. Check the returned build ID in Cloudflare’s build history for deployment status. If the request failed, correct the hook configuration and rerun the failed job. If the build failed, inspect the website build logs. For a manual redeploy, run `bun run deploy` in the website repository.
