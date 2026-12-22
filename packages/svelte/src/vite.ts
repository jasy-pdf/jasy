import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "svelte/compiler";
import type { Plugin } from "vite";

export interface JasyPluginOptions {
  /**
   * Which `.svelte` files are PDF components, beside every `*.jasy.svelte`: a test on the absolute
   * path, e.g. `/\/src\/pdf\//` for a folder of them.
   */
  include?: RegExp;
}

// A PDF component gets an id of its own, so vite-plugin-svelte never compiles it for the DOM or the
// server. Not `.js`: that would read as a Svelte module (`*.svelte.js`) to it.
const SUFFIX = ".jasy-pdf.mjs";
const RENDERER = "@jasy/svelte/renderer";
// Our own modules (`dist`, or `src` in our tests): their imports of Svelte take the client runtime too.
const ownDir = dirname(fileURLToPath(import.meta.url)) + sep;

/**
 * `jasy()` in `vite.config`: compiles every `*.jasy.svelte` against the PDF renderer, in the browser
 * and on the server. A server build gets Svelte's client runtime for those files only (the PDF is
 * built there); every other component keeps rendering as before.
 */
export function jasy(options: JasyPluginOptions = {}): Plugin {
  const isPdfFile = (file: string) =>
    file.endsWith(".jasy.svelte") || (file.endsWith(".svelte") && !!options.include?.test(file));
  const inPdfGraph = (importer: string | undefined) =>
    !!importer && (importer.endsWith(SUFFIX) || importer.startsWith(ownDir));
  const svelte = svelteEntries();
  let dev = false;

  return {
    name: "jasy:svelte",
    enforce: "pre",
    config: () => ({
      // Vite must not prebundle our components with Svelte's DOM settings, and the server must run
      // them through this plugin rather than load them as plain Node modules.
      optimizeDeps: { exclude: ["@jasy/svelte"], include: ["@jasy/svelte > @jasy/pdf"] },
      ssr: { noExternal: ["@jasy/svelte"] },
    }),
    configResolved(config) {
      dev = !config.isProduction;
    },
    async resolveId(source, importer, opts) {
      // Asked again for our own id, maybe as a path from the root (`/src/...`): resolve the file it names.
      const [file] = (source.endsWith(SUFFIX) ? source.slice(0, -SUFFIX.length) : source).split(
        "?",
      );
      if (isPdfFile(file!)) {
        const resolved = await this.resolve(file!, importer, { ...opts, skipSelf: true });
        return resolved && resolved.id.split("?")[0] + SUFFIX;
      }
      const onServer = this.environment ? this.environment.config.consumer === "server" : opts.ssr;
      if (onServer && inPdfGraph(importer)) return svelte(source);
    },
    async load(id) {
      if (!id.endsWith(SUFFIX)) return;
      const file = id.slice(0, -SUFFIX.length);
      this.addWatchFile(file);
      const { js } = compile(await readFile(file, "utf8"), {
        filename: file,
        generate: "client",
        dev,
        experimental: { customRenderer: () => RENDERER },
      });
      return { code: js.code, map: js.map };
    },
    // Vite knows the module by our id, not by the file that changed, so it would keep the old one.
    hotUpdate({ file, modules }) {
      if (!isPdfFile(file)) return;
      const ours = [...(this.environment.moduleGraph.getModulesByFile(file + SUFFIX) ?? [])];
      for (const m of ours) this.environment.moduleGraph.invalidateModule(m);
      return [...modules, ...ours];
    },
  };
}

/**
 * Where `svelte` and `svelte/*` point with the `svelte-custom-renderer` condition: Svelte's client
 * runtime, which is what renders through a custom renderer - also on a server. `undefined` for an id
 * outside Svelte, which then resolves as usual.
 */
function svelteEntries(): (source: string) => string | undefined {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("svelte/package.json"));
  const exportsMap: Record<string, string | Record<string, string>> = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ).exports;
  return (source) => {
    if (source !== "svelte" && !source.startsWith("svelte/")) return undefined;
    const entry = exportsMap[source === "svelte" ? "." : `./${source.slice("svelte/".length)}`];
    const target =
      typeof entry === "string"
        ? entry
        : (entry?.["svelte-custom-renderer"] ?? entry?.browser ?? entry?.default);
    return target ? join(root, target) : undefined;
  };
}
