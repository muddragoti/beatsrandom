import { defineConfig, type Plugin } from "vite";

/**
 * The second lock behind the privacy promise. The browser refuses every fetch, beacon and form, every image from a server,
 * and any script, style or font from another site. A policy cannot stop the page from opening another address.
 * Left out of the dev server, which needs a socket for live reload.
 */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self'",
  "font-src 'self' data:",
  "img-src data: blob:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const csp: Plugin = {
  name: "csp",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
      injectTo: "head-prepend",
    },
  ],
};

/** Link previews need whole addresses. They are only written when SITE_URL says where the page will live. */
const preview: Plugin = {
  name: "preview",
  apply: "build",
  transformIndexHtml: () => {
    const site = process.env.SITE_URL?.replace(/\/*$/, "/"),
      meta = (attrs: Record<string, string>) => ({ tag: "meta", attrs, injectTo: "head" as const });
    return [
      meta({ property: "og:title", content: "Does your lead score beat a coin flip?" }),
      meta({
        property: "og:description",
        content: "Drop in a list of finished leads and find out. Free, and nothing leaves your browser.",
      }),
      meta({ property: "og:type", content: "website" }),
      ...(site
        ? [
            meta({ property: "og:url", content: site }),
            meta({ property: "og:image", content: `${site}social.png` }),
            meta({ name: "twitter:card", content: "summary_large_image" }),
          ]
        : []),
    ];
  },
};

export default defineConfig({
  root: "web",
  base: "./",
  plugins: [csp, preview],
  worker: { format: "es" },
  preview: { open: false },
  build: {
    outDir: "../dist-web",
    emptyOutDir: true,
    target: "es2022",
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 700,
  },
  server: { fs: { allow: [".."] } },
});
