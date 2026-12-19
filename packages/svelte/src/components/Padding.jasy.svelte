<script lang="ts">
  import type { PaddingProps } from "../types.js";
  let { children, ...props }: PaddingProps = $props();
</script>

<padding props={{ ...props }}>{@render children?.()}</padding>
