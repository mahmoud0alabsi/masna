import { defineConfig } from "astro/config";

// The page is served from https://mahmoud0alabsi.github.io/masna. To move it to a custom domain or
// an organization, change SITE_URL and SITE_BASE (in the Pages workflow, or here). For a custom
// domain served from its root, SITE_BASE is "/".
export default defineConfig({
  site: process.env.SITE_URL ?? "https://mahmoud0alabsi.github.io",
  base: process.env.SITE_BASE ?? "/masna",
  trailingSlash: "ignore",
  build: { assets: "assets" },
});
