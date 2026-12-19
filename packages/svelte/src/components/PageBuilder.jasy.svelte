<script lang="ts">
  import type { PageBuilderProps } from "../types.js";
  import OnRequest from "./OnRequest.jasy.svelte";

  // Built from the page it lands on: `{#snippet children({ pageNumber, pageCount })}`. Build nothing to
  // show it on some pages only.
  let { children }: PageBuilderProps = $props();
</script>

<OnRequest component="PageBuilder" type="page-builder" callback="build" render={children} />
