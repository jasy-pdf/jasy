<script lang="ts">
  import type { PageProps } from "../types.js";
  let { header, footer, children, ...props }: PageProps = $props();
</script>

<page props={{ ...props }}>
  {#if header}<page-header>{@render header()}</page-header>{/if}
  {#if footer}<page-footer>{@render footer()}</page-footer>{/if}
  {@render children?.()}
</page>
