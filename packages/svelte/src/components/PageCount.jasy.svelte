<script lang="ts">
  import type { PageNumberProps } from "../types.js";
  let props: PageNumberProps = $props();
</script>

<page-count props={{ ...props }}></page-count>
