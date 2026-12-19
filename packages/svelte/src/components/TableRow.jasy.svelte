<script lang="ts">
  import type { TableRowProps } from "../types.js";
  let { children, ...props }: TableRowProps = $props();
</script>

<table-row props={{ ...props }}>{@render children?.()}</table-row>
