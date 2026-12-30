// #57 Pin-to-page (F4): pick the page-pixel rectangle where a captured
// lookup-slice PNG is dropped onto the current note page.
//
// Pure and host-tested: no SDK, no device. The engine (pinToPageEngine) reads the
// real page size, the captured PNG size, and the bounds of existing page
// elements, then calls this to decide the rect it hands to
// `createElement(TYPE_PICTURE)`. Keeping the geometry pure is what lets the
// placement logic meet the 97% coverage gate without a device.
//
// Coordinates are page pixels under sn-plugin-lib 0.2.x (points -> pixels is
// host-gated on the reported SDK version); a Rect is {left,top,right,bottom}
// with left < right and top < bottom.

export type Size = {width: number; height: number};
export type Rect = {left: number; top: number; right: number; bottom: number};

/** Default pinned width as a fraction of page width (tunable per call). */
export const DEFAULT_WIDTH_FRACTION = 0.55;

/** Page margin as a fraction of the page's shorter side. */
const MARGIN_FRACTION = 0.04;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const rectAt = (left: number, top: number, width: number, height: number): Rect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

/** Overlap area of two rects (0 when they do not intersect). */
export const overlapArea = (a: Rect, b: Rect): number => {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return w * h;
};

/**
 * Compute where to pin the captured slice.
 *
 * - Width is `widthFraction` of the page width (default 0.55); height keeps
 *   the PNG's aspect ratio. The rect is always clamped inside the page, never
 *   larger than it (a PNG taller/wider than the page is scaled down).
 * - Placement prefers an empty region: below existing content, then a side
 *   margin, then the top. The first candidate that does not intersect any
 *   existing element wins; if the page is full, the least-overlapping
 *   (clamped) candidate is returned so the pinned image still lands on-page
 *   and can be dragged. The live probe reports ONE box around everything on
 *   the page, so a page with writing at both top and bottom counts as full.
 */
export const computePinRect = (
  page: Size,
  png: Size,
  existing: Rect[],
  widthFraction: number = DEFAULT_WIDTH_FRACTION,
): Rect => {
  // Degenerate page (never a real Supernote page): return an empty rect at the
  // origin rather than forcing a 1px rect that would sit outside a 0-size page.
  if (page.width <= 0 || page.height <= 0) {
    return {left: 0, top: 0, right: 0, bottom: 0};
  }

  const fraction =
    Number.isFinite(widthFraction) && widthFraction > 0
      ? widthFraction
      : DEFAULT_WIDTH_FRACTION;
  const aspect = png.width > 0 && png.height > 0 ? png.height / png.width : 1;

  // Size: target width, aspect-correct height, then clamp to page bounds.
  let width = Math.round(page.width * fraction);
  let height = Math.round(width * aspect);
  if (width > page.width) {
    width = page.width;
    height = Math.round(width * aspect);
  }
  if (height > page.height) {
    height = page.height;
    width = Math.round(height / aspect);
  }
  width = clamp(width, 1, page.width);
  height = clamp(height, 1, page.height);

  const margin = Math.round(Math.min(page.width, page.height) * MARGIN_FRACTION);
  const centerLeft = Math.round((page.width - width) / 2);
  const contentBottom = existing.length
    ? Math.max(...existing.map((e) => e.bottom))
    : 0;

  // Candidate top-left corners, in preference order.
  const candidates: Array<{left: number; top: number}> = [
    {left: centerLeft, top: contentBottom + margin}, // below existing content
    {left: page.width - width - margin, top: margin}, // right margin
    {left: margin, top: margin}, // left margin
    {left: centerLeft, top: margin}, // top, centered
  ];

  const rects = candidates.map(({left, top}) => {
    const l = clamp(left, 0, Math.max(0, page.width - width));
    const t = clamp(top, 0, Math.max(0, page.height - height));
    return rectAt(l, t, width, height);
  });

  const overlapSum = (r: Rect): number =>
    existing.reduce((sum, e) => sum + overlapArea(r, e), 0);

  const clear = rects.find((r) => overlapSum(r) === 0);
  if (clear) {
    return clear;
  }
  // Page is full: fall back to the candidate that overlaps existing least.
  return rects.reduce((best, r) => (overlapSum(r) < overlapSum(best) ? r : best));
};
