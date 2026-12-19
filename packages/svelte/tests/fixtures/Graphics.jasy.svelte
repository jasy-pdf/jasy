<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  import type { CanvasPaint } from "@jasy/pdf";
  let { png, svg, paint }: { png: Uint8Array; svg: string; paint: CanvasPaint } = $props();
</script>

<Doc>
  <Image src={png} width={30} height={60} fit="contain" align="end" />
  <Svg src={svg} width={40} />
  <Canvas width={50} height={20} {paint} />
</Doc>
