<script lang="ts">
  import type { TableProps } from "../types.js";
  let { children, ...props }: TableProps = $props();
</script>

<table props={{ ...props }}>{@render children?.()}</table>
