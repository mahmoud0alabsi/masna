# Releasing Masna (maintainers)

[Back to the README](../README.md)

One tag publishes everything: the Docker image, the npm package and the GitHub Release.

```bash
npm run release            # 0.1.0 -> 0.1.1; or: npm run release minor | major
git push --follow-tags
```

`npm run release` checks you are on a clean main, runs the typecheck and tests, bumps
`package.json`, and makes the commit and the `vX.Y.Z` tag. The push starts
[.github/workflows/release.yml](../.github/workflows/release.yml), which:

1. runs the typecheck and tests, and checks the tag matches `package.json`;
2. builds the image for amd64 and arm64 and publishes `:X.Y.Z`, `:X.Y` and `:latest` to GitHub's
   registry with the repo's own token;
3. packs the npm package, checks what it holds, installs it in a throwaway folder and runs
   `masna --version` and `masna doctor --json` (`npm run pack:check` does the same on your machine),
   then publishes that exact tarball as `@masna-dev/cli@X.Y.Z`;
4. writes a GitHub Release with notes from the commits.

Every push to main also publishes the image as `:edge`. npm only gets releases. Pull requests build
and check both, and publish nothing.

## What the npm package holds

Node does not run `.ts` files inside `node_modules`, so the package ships compiled JavaScript:
`npm run build` compiles `src/` to `dist/` (with `tsconfig.build.json`) and builds the dashboard into
`dashboard/out/`. `npm pack` and `npm publish` run it for you (`prepack`). The `files` list in
`package.json` decides the rest: `bin/`, `dist/`, `dashboard/out/`, `examples/policy.yml`, the setup
skill in `plugins/masna/`, the license and the README. Tests, docs, the site and the sources stay out.

`bin/masna` runs `src/cli.ts` when it exists (a clone, the Docker image) and `dist/cli.js` otherwise
(the npm package), so `npm link` in a clone always runs the code you are editing.

## One-time npm setup

npm only lets a workflow publish a package that already exists, so the first version goes out
from your own machine:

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
   `release.yml`. The link expires if it sees no publish within 2 days, so set it up close to the
   next release, or set it up again.
4. Recommended: under **Publishing access**, choose **Require two-factor authentication and
   disallow tokens**. The workflow keeps publishing, because it does not use a token.

From then on, releases need nothing but the two commands at the top. When a tag's version is
already on npm (like the first one, published by hand), the workflow skips the npm publish and
carries on with the image and the GitHub Release.
