import { RendererRegistry } from "../utils/renderer-registry.ts";
import {
  DefaultTextStyleElement,
  ExpandedElement,
  ImageElement,
  LineElement,
  CanvasElement,
  PaddingElement,
  SvgElement,
  TextElement,
} from "../elements/index.ts";
import { TextRenderer } from "./text-renderer.ts";
import { ContainerElement } from "../elements/container-element.ts";
import { RectangleElement } from "../elements/rectangle-element.ts";
import { RowElement } from "../elements/row-element.ts";
import { ContainerRenderer } from "./container-renderer.ts";
import { RectangleRenderer } from "./rectangle-renderer.ts";
import { RowRenderer } from "./row-renderer.ts";
import { ExpandedRenderer } from "./expanded-renderer.ts";
import { PaddingRenderer } from "./padding-renderer.ts";
import { SizedBoxRenderer } from "./sized-box-renderer.ts";
import { SizedBoxElement } from "../elements/layout/sized-box-element.ts";
import { DefaultTextStyleRenderer } from "./default-text-style-renderer.ts";
import { ImageRenderer } from "./image-renderer.ts";
import { LineRenderer } from "./line-renderer.ts";
import { RuleRenderer } from "./rule-renderer.ts";
import { RuleElement } from "../elements/rule-element.ts";
import { SvgRenderer } from "./svg-renderer.ts";
import { CanvasRenderer } from "./canvas-renderer.ts";
import { RepeatingHeaderElement } from "../elements/layout/repeating-header-element.ts";
import { RepeatingHeaderRenderer } from "./repeating-header-renderer.ts";
import { DeferredElement } from "../elements/layout/deferred-element.ts";
import { DeferredRenderer } from "./deferred-renderer.ts";
import { PositionedElement } from "../elements/layout/positioned-element.ts";
import { PositionedRenderer } from "./positioned-renderer.ts";
import { StructGroup } from "../elements/layout/struct-group.ts";
import { StructGroupRenderer } from "./struct-group-renderer.ts";
import { LinkElement } from "../elements/layout/link-element.ts";
import { LinkRenderer } from "./link-renderer.ts";
import { BookmarkElement } from "../elements/layout/bookmark-element.ts";
import { BookmarkRenderer } from "./bookmark-renderer.ts";
import { AnchorElement } from "../elements/layout/anchor-element.ts";
import { PageBreakElement } from "../elements/layout/page-break-element.ts";
import { AnchorRenderer } from "./anchor-renderer.ts";
import { PageBreakRenderer } from "./page-break-renderer.ts";
import { KeepTogetherElement } from "../elements/layout/keep-together-element.ts";
import { KeepTogetherRenderer } from "./keep-together-renderer.ts";
import { TextFieldElement } from "../elements/forms/text-field-element.ts";
import { CheckboxElement } from "../elements/forms/checkbox-element.ts";
import { RadioElement } from "../elements/forms/radio-element.ts";
import { ChoiceElement } from "../elements/forms/choice-element.ts";
import { PushButtonElement } from "../elements/forms/push-button-element.ts";
import { SignatureFieldElement } from "../elements/forms/signature-element.ts";
import { FormFieldRenderer } from "./form-field-renderer.ts";
import { PageBuilderElement } from "../elements/layout/page-builder-element.ts";
import { PageBuilderRenderer } from "./page-builder-renderer.ts";
import { FlowElement, FlowPieceElement } from "../elements/layout/flow-element.ts";
import { RegionElement } from "../elements/layout/region-element.ts";
import { FlowPieceRenderer, FlowRenderer, RegionRenderer } from "./flow-renderer.ts";
import { ColumnBreakElement } from "../elements/layout/column-break-element.ts";
import { ColumnBreakRenderer } from "./column-break-renderer.ts";
import { ColumnSpanElement } from "../elements/layout/column-span-element.ts";
import { ColumnSpanRenderer } from "./column-span-renderer.ts";
import { RotatedElement } from "../elements/layout/rotated-element.ts";
import { RotatedBoxElement } from "../elements/layout/rotated-box-element.ts";
import { RotatedRenderer } from "./rotated-renderer.ts";

/** Pairs every element class with the renderer that draws it (see `RendererRegistry`). */
export function registerRenderers(): void {
  RendererRegistry.register(TextElement, TextRenderer.render);
  RendererRegistry.register(ContainerElement, ContainerRenderer.render);
  RendererRegistry.register(RowElement, RowRenderer.render);
  RendererRegistry.register(RectangleElement, RectangleRenderer.render);
  RendererRegistry.register(ExpandedElement, ExpandedRenderer.render);
  RendererRegistry.register(PaddingElement, PaddingRenderer.render);
  RendererRegistry.register(SizedBoxElement, SizedBoxRenderer.render);
  RendererRegistry.register(PageBreakElement, PageBreakRenderer.render);
  RendererRegistry.register(KeepTogetherElement, KeepTogetherRenderer.render);
  RendererRegistry.register(TextFieldElement, FormFieldRenderer.render);
  RendererRegistry.register(CheckboxElement, FormFieldRenderer.render);
  RendererRegistry.register(RadioElement, FormFieldRenderer.render);
  RendererRegistry.register(ChoiceElement, FormFieldRenderer.render);
  RendererRegistry.register(PushButtonElement, FormFieldRenderer.render);
  RendererRegistry.register(SignatureFieldElement, FormFieldRenderer.render);
  RendererRegistry.register(DefaultTextStyleElement, DefaultTextStyleRenderer.render);
  RendererRegistry.register(ImageElement, ImageRenderer.render);
  RendererRegistry.register(LineElement, LineRenderer.render);
  RendererRegistry.register(RuleElement, RuleRenderer.render);
  RendererRegistry.register(SvgElement, SvgRenderer.render);
  RendererRegistry.register(CanvasElement, CanvasRenderer.render);
  RendererRegistry.register(RepeatingHeaderElement, RepeatingHeaderRenderer.render);
  RendererRegistry.register(DeferredElement, DeferredRenderer.render);
  RendererRegistry.register(PositionedElement, PositionedRenderer.render);
  RendererRegistry.register(StructGroup, StructGroupRenderer.render);
  RendererRegistry.register(LinkElement, LinkRenderer.render);
  RendererRegistry.register(BookmarkElement, BookmarkRenderer.render);
  RendererRegistry.register(AnchorElement, AnchorRenderer.render);
  RendererRegistry.register(PageBuilderElement, PageBuilderRenderer.render);
  RendererRegistry.register(FlowElement, FlowRenderer.render);
  RendererRegistry.register(FlowPieceElement, FlowPieceRenderer.render);
  RendererRegistry.register(RegionElement, RegionRenderer.render);
  RendererRegistry.register(ColumnBreakElement, ColumnBreakRenderer.render);
  RendererRegistry.register(ColumnSpanElement, ColumnSpanRenderer.render);
  RendererRegistry.register(RotatedElement, RotatedRenderer.render);
  RendererRegistry.register(RotatedBoxElement, RotatedRenderer.render);
}
