<script lang="ts">
  import type { StackProps } from "../types.js";
  let { children, ...props }: StackProps = $props();
</script>

<column props={{ ...props }}>{@render children?.()}</column>
