import type { Snippet } from "svelte";
import type {
  AlignOptions,
  BoxOptions,
  CanvasOptions,
  CanvasPaint,
  CheckboxOptions,
  ChoiceOptionInput,
  DividerOptions,
  DocumentOptions,
  DropdownOptions,
  ExpandedOptions,
  FlowOptions,
  FlowPage,
  FontSource,
  ImageOptions,
  ImageSource,
  Insets,
  LayoutSpace,
  ListBoxOptions,
  PageInfo,
  PageNumberOptions,
  PageOptions,
  PositionedInsets,
  PushButtonOptions,
  RadioChoice,
  RadioGroupOptions,
  RegionOptions,
  SignatureFieldOptions,
  SizedBoxOptions,
  SplitViewOptions,
  StackOptions,
  SvgOptions,
  SvgSource,
  TableOptions,
  TextDefaults,
  TextFieldOptions,
  TextOptions,
  TextStyle,
  VerticalDividerOptions,
} from "@jasy/pdf";

// Every prop type is the engine's own option type, so a new option is a typed prop the day it ships.

type WithChildren = { children?: Snippet };

export type DocumentProps = DocumentOptions &
  WithChildren & {
    /** Fonts by family name: the file's bytes, a path (Node) or a family of styles. */
    fonts?: Record<string, FontSource>;
  };
export type PageProps = Omit<PageOptions, "header" | "footer"> &
  WithChildren & {
    /** Laid out at the top of every physical page the content flows onto. */
    header?: Snippet;
    /** Laid out at the bottom of every physical page the content flows onto. */
    footer?: Snippet;
  };
export type StackProps = StackOptions & WithChildren;
export type BoxProps = BoxOptions & WithChildren;
export type PaddingProps = WithChildren & { insets?: Insets };
export type ExpandedProps = ExpandedOptions & WithChildren;
export type SpacerProps = { flex?: number };
export type DividerProps = DividerOptions;
export type VerticalDividerProps = VerticalDividerOptions;
export type AlignProps = AlignOptions & WithChildren;
export type SizedBoxProps = SizedBoxOptions & WithChildren;
export type ImageProps = ImageOptions & { src: ImageSource };
export type SvgProps = SvgOptions & { src: SvgSource };
export type CanvasProps = CanvasOptions & { paint: CanvasPaint };
export type TextProps = TextOptions & WithChildren;
export type SpanProps = TextStyle & WithChildren;
export type TableProps = Omit<TableOptions, "header"> & WithChildren;
export type TableRowProps = WithChildren & {
  /** Repeat this row at the top of every page the table flows onto. */
  header?: boolean;
};
export type FlowProps = Omit<FlowOptions, "template"> &
  WithChildren & {
    /** One page of the Flow, per page: the `Region`s in it are where the content goes. */
    page: Snippet<[FlowPage]>;
  };
export type RegionProps = RegionOptions;
export type SplitViewProps = SplitViewOptions & WithChildren;
export type PositionedProps = PositionedInsets & WithChildren;
export type DefaultTextStyleProps = TextDefaults & WithChildren;
/** Exactly one target: `href` opens a URL, `to` jumps to an `Anchor` of that name. */
export type LinkProps = WithChildren &
  ({ href: string; to?: never } | { to: string; href?: never });
export type AnchorProps = WithChildren & { name: string };
export type BookmarkProps = WithChildren & { title: string; level?: number };
export type RotatedProps = WithChildren & { angle: number };
export type RotatedBoxProps = WithChildren & { turns: number };
export type PageNumberProps = PageNumberOptions;
export type LayoutBuilderProps = {
  /** What to show, built from the width it is offered. */
  children: Snippet<[LayoutSpace]>;
};
export type PageBuilderProps = {
  /** What to show, built from the page it lands on. */
  children: Snippet<[PageInfo]>;
};
export type TextFieldProps = TextFieldOptions;
/** A field's children are the text it draws as its label: `<Checkbox name="agree">I agree</Checkbox>`. */
export type CheckboxProps = CheckboxOptions & WithChildren;
export type RadioGroupProps = RadioGroupOptions & {
  /** The choices: `["S", "M"]`, or `{ value, label }` when the label differs. */
  options: Array<string | RadioChoice>;
};
export type DropdownProps = DropdownOptions & { options: ChoiceOptionInput[] };
export type ListBoxProps = ListBoxOptions & { options: ChoiceOptionInput[] };
export type PushButtonProps = Omit<PushButtonOptions, "label"> & WithChildren & { label?: string };
export type SignatureFieldProps = SignatureFieldOptions & WithChildren;
