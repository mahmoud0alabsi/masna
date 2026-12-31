# Releasing Masna (maintainers)

[Back to the README](../README.md)

One tag releases everything: the Docker image, the desktop app, the GitHub Release and the npm package,
which waits for your approval before it goes live.

Write what is new in `releases/next.md` first, in plain words: a title, then `## New`, `## Improved`
and `## Fixed` lists (the other files in [releases/](../releases) show the shape). You can ask a coding
agent to draft it from the commits. With no `next.md`, `npm run release` writes a draft from the commit
messages and stops, so you can edit it. The release renames it to `releases/X.Y.Z.md`, and the same
words appear in the dashboard's "What's new", on the website's
[changelog](https://mahmoud0alabsi.github.io/masna/changelog) and on the GitHub Release.

```bash
npm run release            # 0.1.0 -> 0.1.1; or: npm run release minor | major
git push --follow-tags
# when the workflow is done, approve the npm version: see "Approve the npm version"
```

`npm run release` checks you are on a clean main, runs the typecheck and tests, bumps
`package.json`, and makes the commit and the `vX.Y.Z` tag. The push starts
[.github/workflows/release.yml](../.github/workflows/release.yml), which:

1. runs the typecheck and tests, and checks the tag matches `package.json`;
2. scans the repo with Trivy (npm lockfiles and the Dockerfile);
3. builds the amd64 image, checks that nothing of Masna's runs as root, and scans it with Trivy;
   then builds the image for amd64 and arm64 and publishes `:X.Y.Z`, `:X.Y` and `:latest` to GitHub's
   registry with the repo's own token;
4. packs the npm package, checks what it holds, installs it in a throwaway folder and runs
   `masna --version` and `masna doctor --json` (`npm run pack:check` does the same on your machine),
   then stages that exact tarball on npm as `@masna-dev/cli@X.Y.Z`;
5. builds the [Mac app](desktop.md) on a Mac, puts it in `Masna-mac-arm64.dmg`, opens it from there and
   quits it; and the Linux app on an Intel/AMD and an ARM Ubuntu, in `Masna-linux-x64.deb` and
   `Masna-linux-arm64.deb`, which it installs, opens and quits; and the
   Windows app in `Masna-windows-x64.exe`, on a Windows machine that also runs the engine's tests, installs
   the app, opens it, updates it while it runs and takes it away. No agent runs there: GitHub's Windows
   machines have no Docker for Linux containers;
6. writes a GitHub Release with the version's notes and those four files attached. Copies of the app that
   people have show the new version within a day.

A HIGH or CRITICAL vulnerability that has a fix stops the image (step 3), and with it the GitHub
Release; npm still stages, since the package carries no Debian. What to do then:
[Security scanning](security-scanning.md#when-a-scan-fails).

Every push to main also publishes the image as `:edge`. npm only gets releases. Pull requests build
and check all of it, and publish nothing. Every run keeps its apps for a week: open the run on GitHub
and download **mac-app**, **linux-app** or **windows-app** under Artifacts to try the app the way people will
get it. **windows-picture** shows the app on that machine's screen.

## Approve the npm version

The workflow can only stage a version (`npm stage publish`). Nobody can install it until you approve
it with two-factor authentication, either way:

- on npmjs.com, open **Staged Packages** in your account, check the version and click **Approve**;
- or in a terminal (npm 11.15 or newer):

  ```bash
  npm stage list @masna-dev/cli     # shows the stage id
  npm stage approve <stage-id>
  ```

To throw a staged version away, use **Reject** or `npm stage reject <stage-id>`. The Docker image and
the GitHub Release do not wait for this approval. After it, npm can take a few minutes to serve the
new version.

## What the npm package holds

Node does not run `.ts` files inside `node_modules`, so the package ships compiled JavaScript:
`npm run build` compiles `src/` to `dist/` (with `tsconfig.build.json`) and builds the dashboard into
`dashboard/out/`. `npm pack` and `npm publish` run it for you (`prepack`). The `files` list in
`package.json` decides the rest: `bin/`, `dist/`, `dashboard/out/`, `examples/policy.yml`, the setup
skill in `plugins/masna/`, the license and the README. Tests, docs, the site and the sources stay out.

`bin/masna` runs `src/cli.ts` when it exists (a clone, the Docker image) and `dist/cli.js` otherwise
(the npm package), so `npm link` in a clone always runs the code you are editing.

## One-time npm setup

The first version went out from your own machine, before the workflow was linked:

1. Create an account on [npmjs.com](https://www.npmjs.com/signup) and turn on two-factor
   authentication.
2. On the release commit (after `npm run release`, before or after pushing the tag):

   ```bash
   npm login
   npm run pack:check            # builds, checks and test-installs masna-dev-cli-X.Y.Z.tgz
   npm publish masna-dev-cli-X.Y.Z.tgz   # asks for your two-factor code
   ```

   The package is `@masna-dev/cli` because npm refused `masna` as too similar to `asn1` and `hasha`,
   and the npm organization `masna` was taken. The command is still `masna`.
3. Link the repo: on npmjs.com, open the `@masna-dev/cli` package's **Settings**, **Trusted publishing**, choose
   GitHub Actions, and enter owner `mahmoud0alabsi`, repository `masna`, workflow file
   `release.yml`, with no environment. Leave `npm publish` and `npm dist-tag` unchecked under the
   allowed actions: staging is always allowed, and it is all the workflow uses. The link expires
   if it sees no publish within 2 days, so set it up close to the next release, or set it up again.
4. Recommended: under **Publishing access**, choose **Require two-factor authentication and
   disallow tokens**. The workflow keeps staging, because it does not use a token.

From then on, a release is the two commands at the top and your approval. When a tag's version is
already on npm (like the first one, published by hand), the workflow skips the npm step and
carries on with the image and the GitHub Release.
