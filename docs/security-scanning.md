# Security scanning (maintainers)

[Back to the README](../README.md)

Masna's images and releases are scanned with [Trivy](https://trivy.dev), and its workflows with
[zizmor](https://docs.zizmor.sh). Nothing needs setting up: it all runs in GitHub Actions.

| What | When | Fails on |
| --- | --- | --- |
| The repo: npm lockfiles, the Dockerfile | every pull request, push to main and tag (`release.yml`, job `scan`) | HIGH or CRITICAL with a fix |
| The amd64 image, before anything is published | the same (`release.yml`, job `image`) | HIGH or CRITICAL with a fix; secrets in the image |
| The published `:latest`, amd64 and arm64 | every Monday (`security.yml`) | the same |
| The workflows | every change under `.github/` (`security.yml`) | zizmor's findings |

Vulnerabilities that have no fix yet (most are Debian's) are listed in the image job's log and never
fail a run: there is nothing to update to. The rest goes to the repo's **Security** tab, Code scanning,
one category per scan.

## When a scan fails

1. Open the failed run: the last step prints a table of what it found, with the package, the
   installed version and the version that fixes it.
2. Fix it, most often by updating:
   - an npm package: `npm update <name>` (or a newer version in `package.json`), then `npm install`;
   - a Debian package: nothing to do by hand. The image runs `apt-get upgrade`, and the build refreshes
     that layer every week. Re-run the workflow, or push again, once Debian ships the fix;
   - the Node or Docker base image: a newer `NODE_IMAGE` or `docker:29-cli` in the Dockerfile.
3. If it does not apply to Masna, or there is no way to fix it yet, accept it in
   [.trivyignore.yaml](../.trivyignore.yaml): the id, a statement saying why, and `expired_at`, a date
   at most a few weeks away. When it passes, the scan fails again and you look at it again.

A release tag whose image scan fails publishes no image and no GitHub Release (npm still stages: the
package has no Debian in it). A tag must match `package.json`, so do not move it: fix the finding on
main and make a patch release (`npm run release`).

When the weekly scan fails, `:latest` holds a vulnerability found after it was released. Fix it the
same way, then make a patch release.

## Running the scans yourself

```bash
brew install trivy   # or see trivy.dev
trivy fs . --scanners vuln,misconfig --severity HIGH,CRITICAL --ignore-unfixed \
  --ignorefile .trivyignore.yaml --skip-dirs site --skip-dirs .masna
docker build -t masna:check . && docker/check-user.sh masna:check
trivy image masna:check --scanners vuln,secret --severity HIGH,CRITICAL --ignore-unfixed \
  --ignorefile .trivyignore.yaml
uvx zizmor .github
```

## The tools themselves

In March 2026 attackers moved the version tags of `aquasecurity/trivy-action` and `setup-trivy` to
malicious commits ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)).
So every action in the workflows is pinned by commit, with its version in a comment, Trivy itself by
version, and Dependabot (`.github/dependabot.yml`) opens a pull request when a new version is out.
Check that pull request's release notes before merging it.

## Settings on GitHub

Worth turning on once, in the repo's Settings:

- **Rules, Rulesets**: a rule for `main` that requires the `scan` and `image` checks, so a failing scan
  blocks a merge, not just shows red.
- **Advanced Security**: Dependabot alerts, Dependabot security updates, CodeQL (default setup), and
  Private vulnerability reporting (what [SECURITY.md](../SECURITY.md) points to).
