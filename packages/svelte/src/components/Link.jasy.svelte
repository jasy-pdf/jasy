<script lang="ts">
  import type { LinkProps } from "../types.js";
  let { children, ...props }: LinkProps = $props();
</script>

<!-- `<link>` is a void element in HTML; the compiler checks a literal tag, not a dynamic one. -->
<svelte:element this={"link"} props={{ ...props }}>{@render children?.()}</svelte:element>
