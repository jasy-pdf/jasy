<script lang="ts">
  import type { LayoutBuilderProps } from "../types.js";
  import OnRequest from "./OnRequest.jasy.svelte";

  // Built from the width it is offered, while the document is laid out; again only when it changes.
  let { children }: LayoutBuilderProps = $props();
</script>

<OnRequest component="LayoutBuilder" type="layout-builder" callback="build" render={children} />
