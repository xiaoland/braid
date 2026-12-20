import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: { options: { typeAware: true, typeCheck: true } },
  build: {
    outDir: "web-dist",
    assetsInlineLimit: 65536,
    rolldownOptions: {
      output: { entryFileNames: "console.js", assetFileNames: "console[extname]" },
    },
  },
  pack: {
    entry: ["src/braid.ts"],
    platform: "node",
    format: "esm",
    exe: {
      seaConfig: {
        assets: {
          "index.html": "web-dist/index.html",
          "console.js": "web-dist/console.js",
          "console.css": "web-dist/console.css",
        },
      },
    },
    // Bundle every package, including runtime subpaths. Only Node built-ins may remain external.
    deps: { alwaysBundle: [/./], onlyBundle: false, onlyImport: [] },
  },
});
