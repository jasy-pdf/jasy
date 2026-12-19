<script lang="ts">
  import type { PositionedProps } from "../types.js";
  let { children, ...props }: PositionedProps = $props();
</script>

<positioned props={{ ...props }}>{@render children?.()}</positioned>
