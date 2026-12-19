<script lang="ts">
  import type { BookmarkProps } from "../types.js";
  let { children, ...props }: BookmarkProps = $props();
</script>

<bookmark props={{ ...props }}>{@render children?.()}</bookmark>
