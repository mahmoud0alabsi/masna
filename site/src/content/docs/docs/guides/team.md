---
title: Running it for a team
description: "One shared service instead of your own machine."
---

Masna is built for one developer first. The same code can also run as one shared service:
`masna init --deployment team` switches to Postgres (`MASNA_DATABASE_URL`), requires a dashboard
password and a webhook secret, and works on every PR, not only yours. The task pipeline is not yet
available in a team deployment. See `masna --help` and [Connect GitHub](../../guides/github/) for
webhooks and branch rules.
