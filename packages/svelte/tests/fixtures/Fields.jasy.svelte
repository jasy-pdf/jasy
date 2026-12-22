<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
</script>

<Doc>
  <TextField name="email" width={160} />
  <Checkbox name="terms" onValue="On">I agree to {2} terms</Checkbox>
  <RadioGroup name="size" options={["S", { value: "M", label: "Medium" }]} />
  <Dropdown name="country" options={["DE", { value: "AT", label: "Austria" }]} />
  <ListBox name="tags" height={40} options={["a", "b"]} />
  <PushButton name="reset" action="reset">Reset</PushButton>
  <SignatureField name="sig" label="Signature" />
</Doc>
