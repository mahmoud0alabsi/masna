# Masna's landing page

The page at https://mahmoud0alabsi.github.io/masna, built with [Astro](https://astro.build).

```bash
npm ci            # in the repo's root: the engine and the dashboard, for the example on the page
cd site
npm ci
npm run demo      # builds the example dashboard once, before the first `npm run dev`
npm run dev       # http://localhost:4321/masna/
npm run build     # static files in site/dist, the example dashboard included
```

- `src/pages/index.astro` is the page, one component for each section in `src/components/`, and
  what the sections list in `src/data/`. `src/scripts/` holds what moves; the factory line is drawn
  with [three.js](https://threejs.org) in `line-scene.ts`. The colours in `src/styles/base.css`
  match the dashboard's tokens.
- Logos and fonts are not copied into this folder by hand: `npm run assets` (run by `dev` and
  `build`) copies them from `docs/brand/` and `dashboard/public/` into `public/media/`, which is not
  committed.
- `public/share.png` is the picture shown when someone shares the link.
- `.github/workflows/pages.yml` builds and publishes the page on every push to `main` that touches
  it, the dashboard or the engine. To serve it from a custom domain or an organization, change
  `SITE_URL` and `SITE_BASE` there.
- The survey figures come from the
  [LeadDev AI Code Review Report 2026](https://leaddev.com/wp-content/uploads/2026/11/FINALL-AI-Code-Review-Report-2026.pdf).
  The comparison table is dated December 2026: check it against each vendor's pages before changing it.

## The dashboard on the page

After the first screen, visitors see a film of the dashboard. On a computer, a click opens the
dashboard itself, with an example project they can use. Nothing they do leaves their browser.

`npm run demo` makes it, in `public/demo/` (not committed), from the code in this repo:

- `demo/seed.ts` fills a new Masna home with the example project, `budget-app`. Everything in it is
  made up. `demo/changes/` holds the diffs, and `demo/github.ts` stands in for GitHub.
- `demo/record.ts` starts the real engine on it and keeps its answers, once for every state a visitor
  can bring the example to: each of the three waiting tasks can be approved, sent back or left alone.
- `demo/browser.js` runs in the page before the dashboard and gives it those answers.

So the example follows the dashboard and the engine by itself. The film does not: when the look of
the dashboard changes, serve the built page and film it again. This needs Chrome, ffmpeg and
`playwright-core`, which the site does not install:

```bash
npm run preview   # in another terminal, after `npm run build`
node demo/film.mjs http://localhost:4321/masna/demo public/film
```
