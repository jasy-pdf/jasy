<script lang="ts">
  import type { FlowProps } from "../types.js";
  import OnRequest from "./OnRequest.jasy.svelte";

  // The content flows through the `Region`s of `page`: the first Region full, then the next, then the
  // next page. `page` is rendered for every page while the engine lays the document out.
  let { page, children, ...props }: FlowProps = $props();
</script>

<OnRequest component="Flow" type="flow" callback="page" props={{ ...props }} render={page} {children} />
