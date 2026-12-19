<script lang="ts">
  import type { Component } from "svelte";
  import Document from "./Document.jasy.svelte";
  import Page from "./Page.jasy.svelte";

  // What `measure` mounts: the component inside a Document and a Page, so it measures with the fonts
  // and text defaults it is drawn with.
  let {
    component: Measured,
    props,
    document,
  }: { component: Component<any>; props: Record<string, any>; document: Record<string, any> } = $props();
</script>

<Document {...document}><Page><Measured {...props} /></Page></Document>
