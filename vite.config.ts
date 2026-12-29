import { defineConfig, type Plugin } from "vite";

/**
 * The privacy promise, enforced by the browser: no request may leave the page once it has loaded.
 * Left out of the dev server, which needs a socket for live reload.
 */
export const CSP = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "style-src 'self'", "font-src 'self' data:",
  "img-src 'self' data: blob:", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");

const csp: Plugin = {
  name: "csp", apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
};

export default defineConfig({
  root: "web", base: "./", plugins: [csp],
  worker: { format: "es" },
  preview: { open: false },
  build: { outDir: "../dist-web", emptyOutDir: true, target: "es2022", modulePreload: { polyfill: false }, chunkSizeWarningLimit: 700 },
  server: { fs: { allow: [".."] } },
});
