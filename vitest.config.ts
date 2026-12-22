import { defineConfig, configDefaults } from "vitest/config";
import { resolve } from "path";
import { fileURLToPath } from "url";
import { jasy } from "./packages/svelte/src/vite.ts";

// Resolve relative to this config (the repo root), not process.cwd(), so a per-package run
// (`pnpm --filter @jasy/vue test`) finds the core source too, not just a root-level `pnpm test`.
const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  // @jasy/svelte's `*.jasy.svelte` test documents, compiled against the PDF renderer as in an app.
  plugins: [jasy()],
  // Workspace packages (e.g. @jasy/e-invoice, @jasy/vue) import the core as "@jasy/pdf"; resolve that to
  // the TS source so they run against live source without a build step.
  resolve: {
    alias: {
      // The subpath needs its own entry: an alias matches exactly, so "@jasy/pdf" alone would leave
      // "@jasy/pdf/edit" to fall through to node resolution, which vitest handles differently.
      "@jasy/svelte/renderer": resolve(rootDir, "packages/svelte/src/renderer.ts"),
      "@jasy/pdf/edit": resolve(rootDir, "src/lib/edit/index.ts"),
      "@jasy/pdf": resolve(rootDir, "src/lib/index.ts"),
      // @jasy/e-invoice has no dist in a fresh CI test job (build runs in a separate job); alias it to
      // source too so the CLI suites resolve it without a build, same as @jasy/pdf above.
      "@jasy/e-invoice": resolve(rootDir, "packages/e-invoice/src/index.ts"),
    },
  },
  test: {
    // Loads the standard font metrics once, as a render would, for the tests that measure directly.
    setupFiles: [resolve(rootDir, "tests/setup.ts")],
    // @jasy/nuxt is a Nuxt module with heavy @nuxt/test-utils e2e tests - run those via its own
    // `pnpm --filter @jasy/nuxt test`, not the root suite (which gates every package release).
    exclude: [...configDefaults.exclude, "packages/nuxt/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      reportsDirectory: "./coverage", // Optional - How to save the protocols?
    },
  },
});
