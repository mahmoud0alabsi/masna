# Masna's landing page

The page at https://mahmoud0alabsi.github.io/masna, built with [Astro](https://astro.build).

```bash
cd site
npm install
npm run dev       # http://localhost:4321/masna/
npm run build     # static files in site/dist
```

- `src/pages/index.astro` is the page, `src/layouts/Base.astro` its head, `src/styles/global.css`
  its styles. The colours match the dashboard's tokens.
- Pictures and fonts are not copied into this folder by hand: `npm run assets` (run by `dev` and
  `build`) copies them from `docs/` and `dashboard/public/` into `public/media/`, which is not
  committed. Update a screenshot in `docs/screenshots/` and the page picks it up.
- `.github/workflows/pages.yml` builds and publishes the page on every push to `main` that touches
  it. To serve it from a custom domain or an organization, change `SITE_URL` and `SITE_BASE` there.
- The survey figures come from the
  [LeadDev AI Code Review Report 2026](https://leaddev.com/wp-content/uploads/2026/11/FINALL-AI-Code-Review-Report-2026.pdf).
  The comparison table is dated December 2026: check it against each vendor's pages before changing it.
