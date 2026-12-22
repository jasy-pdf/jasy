<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
</script>

<Doc>
  <Table columns={["auto", "1fr"]} cellBorder="#ccc">
    <TableRow header><TableCell>Item</TableCell><TableCell>Qty</TableCell></TableRow>
    <TableRow><TableCell>Pen</TableCell><TableCell>3</TableCell></TableRow>
    <TableRow><TableCell><Text bold>Ink</Text></TableCell><TableCell>1</TableCell></TableRow>
  </Table>
</Doc>
