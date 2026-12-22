import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { jasy } from "@jasy/svelte/vite";
import { defineConfig } from "vite";

// A SvelteKit app as a user writes it, against the BUILT @jasy/svelte (run `pnpm build` first):
// `/` renders by SSR as usual, `/invoice.pdf` renders the PDF on the server, the button in the browser.
export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() }), jasy()],
});
