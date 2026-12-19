<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
</script>

<Doc>
  <Align h="end"><Text>right</Text></Align>
  <Row><Text>a</Text><VerticalDivider color="#ccc" /><Text>b</Text></Row>
  <SizedBox height={12} />
  <Box height={80}><Center><Text>middle</Text></Center></Box>
  <SizedBox width={60} height={20}><Box bg="#abc" /></SizedBox>
</Doc>
