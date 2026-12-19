<script lang="ts">
  import type { SplitViewProps } from "../types.js";
  let { children, ...props }: SplitViewProps = $props();
</script>

<split-view props={{ ...props }}>{@render children?.()}</split-view>
