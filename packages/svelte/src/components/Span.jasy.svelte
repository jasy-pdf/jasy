<script lang="ts">
  import type { SpanProps } from "../types.js";
  let { children, ...props }: SpanProps = $props();
</script>

<span props={{ ...props }}>{@render children?.()}</span>
