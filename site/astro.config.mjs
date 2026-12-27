import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { sidebar } from "./src/data/docs.ts";

// The page is served from https://mahmoud0alabsi.github.io/masna. To move it to a custom domain or
// an organization, change SITE_URL and SITE_BASE (in the Pages workflow, or here). For a custom
// domain served from its root, SITE_BASE is "/".
const site = process.env.SITE_URL ?? "https://mahmoud0alabsi.github.io";
const base = process.env.SITE_BASE ?? "/masna";
const share = new URL(`${base.replace(/\/$/, "")}/share.png`, site).href;
const own = (name) => `./src/components/docs/${name}.astro`;

export default defineConfig({
  site,
  base,
  trailingSlash: "ignore",
  build: { assets: "assets" },
  // The docs, under /docs, from src/content/docs/docs/. The landing page stays src/pages/index.astro.
  integrations: [
    starlight({
      title: "masna",
      favicon: "/media/masna-symbol.svg",
      customCss: ["@fontsource/ibm-plex-sans-arabic/arabic-600.css", "./src/styles/docs.css"],
      editLink: { baseUrl: "https://github.com/mahmoud0alabsi/masna/edit/main/site/" },
      head: [{ tag: "meta", attrs: { property: "og:image", content: share } }],
      sidebar,
      components: Object.fromEntries(["Head", "ThemeProvider", "Header", "PageTitle", "Footer", "MobileMenuFooter"].map((name) => [name, own(name)])),
      expressiveCode: {
        themes: ["github-dark", "github-light"],
        styleOverrides: {
          borderRadius: "12px",
          borderColor: "var(--line)",
          codeBackground: "var(--panel)",
          frames: {
            shadowColor: "transparent",
            editorTabBarBackground: "var(--sunk)",
            editorActiveTabBackground: "var(--panel)",
            terminalBackground: "var(--panel)",
            terminalTitlebarBackground: "var(--panel)",
            terminalTitlebarBorderBottomColor: "var(--line)",
          },
        },
      },
    }),
  ],
});
