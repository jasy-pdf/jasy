<script lang="ts">
  import type { DocumentProps } from "../types.js";
  let { children, ...props }: DocumentProps = $props();
</script>

<document props={{ ...props }}>{@render children?.()}</document>
