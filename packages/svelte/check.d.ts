// For svelte-check only: our components hand their props to the PDF renderer as ONE `props` attribute,
// also on tags HTML already knows (`text`, `image`, `table`, `link`). Not shipped.
import "svelte/elements";

declare module "svelte/elements" {
  interface HTMLAttributes<T> {
    props?: Record<string, unknown>;
  }
  interface SVGAttributes<T> {
    props?: Record<string, unknown>;
  }
}
