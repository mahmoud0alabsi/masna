# Security

## Reporting a vulnerability

Please do not open a public issue. Report it privately on GitHub:
[Security, Report a vulnerability](https://github.com/mahmoud0alabsi/masna/security/advisories/new).
Say what is affected, how to reproduce it, and what it lets someone do. You get a reply within a
week, and credit in the release notes once it is fixed, unless you prefer not to be named.

## Supported versions

Only the newest release gets fixes: the latest `@masna-dev/cli` on npm and
`ghcr.io/mahmoud0alabsi/masna:latest`.

## What is checked

Every pull request, push to main and release tag scans the Docker image and the repo with
[Trivy](https://trivy.dev). Every change to the workflows is checked with
[zizmor](https://docs.zizmor.sh). A HIGH or CRITICAL vulnerability that has a fix stops the image from being published. The published `:latest`
image is scanned again every week. Accepted findings are listed, with a reason and an expiry date, in
[.trivyignore.yaml](.trivyignore.yaml). See [docs/security-scanning.md](docs/security-scanning.md).
