import { diagnose, elementName, pageOf } from "../common/diagnostics.ts";
import type { LayoutContext } from "../elements/pdf-element.ts";
import type { BoxConstraints, ExtentSpec } from "./box-constraints.ts";

// A point value outranks its `%` form, which is then never resolved at all.
const hasPercent = (s: ExtentSpec) =>
  (s.fixed === undefined && s.factor !== undefined) ||
  (s.min === undefined && s.minFactor !== undefined) ||
  (s.max === undefined && s.maxFactor !== undefined);

/**
 * A percentage on an axis that is open where the element is PLACED has nothing to be a percentage of,
 * and does nothing (CSS: a `%` height in an auto-height parent). Asked at layout only: measuring at an
 * open axis is how intrinsic sizes are found, and says nothing about where the element ends up.
 */
export function reportUnresolvedPercent(
  about: object,
  specs: { width: ExtentSpec; height: ExtentSpec },
  constraints: BoxConstraints,
  ctx: LayoutContext,
): void {
  const open = [
    hasPercent(specs.width) && !constraints.hasBoundedWidth ? "width" : undefined,
    hasPercent(specs.height) && !constraints.hasBoundedHeight ? "height" : undefined,
  ].filter((axis) => axis !== undefined);
  if (open.length > 0) reportOpen(about, open.join(" and "), ctx);
}

/** The same for percentage insets, which resolve against the width. */
export function reportUnresolvedPercentInsets(
  about: object,
  base: number,
  ctx: LayoutContext,
): void {
  if (!Number.isFinite(base)) reportOpen(about, "padding", ctx, "width");
}

function reportOpen(about: object, what: string, ctx: LayoutContext, of = what): void {
  diagnose(ctx.diagnostics, {
    code: "percent-unresolved",
    severity: "warning",
    message:
      `${elementName(about)} has a percentage ${what}, but nothing around it has a ${of} to take ` +
      `it from, so it is ignored. Give a parent a ${of}, or fill the space with Expanded.`,
    about,
    page: pageOf(ctx),
    fallback: "silent",
  });
}
