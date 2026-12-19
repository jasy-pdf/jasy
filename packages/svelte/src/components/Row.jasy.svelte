<script lang="ts">
  import type { StackProps } from "../types.js";
  let { children, ...props }: StackProps = $props();
</script>

<row props={{ ...props }}>{@render children?.()}</row>
