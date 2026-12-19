import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { jasy, type JasyPluginOptions } from "../src/vite.ts";

// The plugin's hooks, called as Vite calls them, with a context that resolves a path to itself.

const src = fileURLToPath(new URL("../src/", import.meta.url));
const app = "/app/src/";

function hooks(options?: JasyPluginOptions, consumer: "server" | "client" = "server") {
  const plugin = jasy(options) as any;
  const invalidated: unknown[] = [];
  const graph = {
    getModulesByFile: (file: string) =>
      file.endsWith(".jasy-pdf.mjs") ? new Set([{ file }]) : undefined,
    invalidateModule: (m: unknown) => invalidated.push(m),
  };
  const ctx = {
    environment: { config: { consumer }, moduleGraph: graph },
    resolve: async (source: string) => ({ id: source.startsWith("/") ? source : app + source }),
  };
  return {
    resolve: (source: string, importer?: string) =>
      plugin.resolveId.call(ctx, source, importer, {}) as Promise<string | undefined>,
    hotUpdate: (file: string) =>
      plugin.hotUpdate.call(ctx, { file, modules: [] }) as unknown[] | undefined,
    invalidated,
  };
}

describe("jasy()", () => {
  it("gives every *.jasy.svelte an id of its own, so vite-plugin-svelte leaves it alone", async () => {
    const { resolve } = hooks();
    const id = await resolve("Invoice.jasy.svelte", `${app}routes/+server.ts`);
    expect(id).toBe(`${app}Invoice.jasy.svelte.jasy-pdf.mjs`);
    expect(await resolve(id!)).toBe(id);
    expect(await resolve("Card.svelte", `${app}routes/+page.svelte`)).toBeUndefined();
  });

  it("takes a folder of plain .svelte files as PDF components with `include`", async () => {
    const { resolve } = hooks({ include: /\/src\/pdf\// });
    expect(await resolve("/app/src/pdf/Card.svelte")).toBe("/app/src/pdf/Card.svelte.jasy-pdf.mjs");
    expect(await resolve("/app/src/routes/Card.svelte")).toBeUndefined();
  });

  it("on the server, points Svelte to its client runtime for PDF modules only", async () => {
    const { resolve } = hooks();
    const pdfModule = `${app}Invoice.jasy.svelte.jasy-pdf.mjs`;
    expect(await resolve("svelte", pdfModule)).toMatch(/svelte\/src\/index-client\.js$/);
    expect(await resolve("svelte/internal/flags/custom-renderer", pdfModule)).toMatch(
      /flags\/custom-renderer\.js$/,
    );
    expect(await resolve("svelte", `${src}index.ts`)).toMatch(/index-client\.js$/);
    // Every other module keeps Svelte's server build: the app's pages render by SSR as before.
    expect(await resolve("svelte", `${app}routes/+page.svelte`)).toBeUndefined();
    expect(await resolve("esm-env", pdfModule)).toBeUndefined();
  });

  it("leaves the browser's resolution alone", async () => {
    const { resolve } = hooks({}, "client");
    expect(await resolve("svelte", `${app}Invoice.jasy.svelte.jasy-pdf.mjs`)).toBeUndefined();
  });

  it("on a change to a PDF component, invalidates the module Vite knows by our id", () => {
    const { hotUpdate, invalidated } = hooks();
    const updated = hotUpdate(`${app}Invoice.jasy.svelte`);
    expect(updated).toEqual([{ file: `${app}Invoice.jasy.svelte.jasy-pdf.mjs` }]);
    expect(invalidated).toHaveLength(1);
    expect(hotUpdate(`${app}routes/+page.svelte`)).toBeUndefined();
  });
});
