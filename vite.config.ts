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

export default defineConfig({
  root: "web",
  base: "./",
  plugins: [csp],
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
