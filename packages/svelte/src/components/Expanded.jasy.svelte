<script lang="ts">
  import type { ExpandedProps } from "../types.js";
  let { children, ...props }: ExpandedProps = $props();
</script>

<expanded props={{ ...props }}>{@render children?.()}</expanded>
