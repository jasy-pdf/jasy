<script lang="ts">
  import type { PageNumberProps } from "../types.js";
  let props: PageNumberProps = $props();
</script>

<sub-page-count props={{ ...props }}></sub-page-count>
