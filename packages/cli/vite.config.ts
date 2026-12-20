import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: { options: { typeAware: true, typeCheck: true } },
  pack: {
    entry: ["src/braid.ts"],
    platform: "node",
    format: "esm",
    exe: true,
    // Bundle every package, including runtime subpaths. Only Node built-ins may remain external.
    deps: { alwaysBundle: [/./], onlyBundle: false, onlyImport: [] },
  },
});
