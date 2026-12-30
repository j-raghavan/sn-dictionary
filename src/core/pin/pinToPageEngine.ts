// #57 Pin-to-page (F3): the host-testable orchestration that drops a captured
// slice onto the current note page as an erasable image element.
//
// The ORDER and policy live here (host-tested with a fake port); every
// device/SDK specific is behind the injected `PinPort`, so src/sdk/pinPort.ts only has
// to translate the real SDK calls into this shape. The placement geometry is
// the pure `computePinRect` (host-tested to the branch).
//
// Device-verified recipe (Manta / Chauvet / sn-plugin-lib 0.2.5), which this
// engine encodes exactly:
//   createElement(TYPE_PICTURE) -> set {pageNum, layerNum:0, picture:
//   {picturePath, rect}} -> saveCurrentNote -> insertElements (ADDITIVE) ->
//   reloadFile -> lassoElements(rect + halo) to pre-select, unless existing
//   content would be selected with it.
// It NEVER reads-and-rewrites existing content (INV1): the only mutation is
// the single additive insertElements.

import type {Logger} from '../../sdk/types';
import {
  computePinRect,
  overlapArea,
  type Rect,
  type Size,
} from './computePinRect';

// Element.TYPE_PICTURE === 200 (sn-plugin-lib model/Element).
export const TYPE_PICTURE = 200;

// Halo (page pixels) grown around the pinned rect for the pre-select lasso,
// so the dropped image is comfortably inside the selection box.
const DEFAULT_HALO = 12;

// The capture handed over by the component: the PNG path (written by the
// native capture view into the plugin files dir) and its pixel size.
export type PinCapture = {pngPath: string; width: number; height: number};

// A mutable picture element. createElement returns the bare element; the
// engine sets the three fields the device recipe requires.
export type PinElement = {
  pageNum?: number;
  layerNum?: number;
  picture?: {picturePath: string; rect: Rect};
  [key: string]: unknown;
};

// The SDK surface the engine drives, injected so the order/policy is
// host-testable. Each method maps 1:1 to a real SDK call (src/sdk/pinPort.ts).
// Methods may be sync or async; the engine awaits each.
export type PinPort = {
  getCurrentFilePath(): Promise<string> | string;
  getCurrentPageNum(): Promise<number> | number;
  getPageSize(notePath: string, page: number): Promise<Size> | Size;
  // BEST-EFFORT probe of existing page-element bounds (the lasso-extent
  // sequence; see src/sdk/pinPort.ts). Returns [] when there is nothing to avoid or the
  // probe is unavailable; may throw (the engine treats that as []).
  probeExtent(pageSize: Size): Promise<Rect[]> | Rect[];
  createElement(type: number): Promise<PinElement> | PinElement;
  saveCurrentNote(): Promise<unknown> | unknown;
  insertElements(
    notePath: string,
    page: number,
    elements: PinElement[],
  ): Promise<unknown> | unknown;
  reloadFile(): Promise<unknown> | unknown;
  lassoElements(rect: Rect): Promise<unknown> | unknown;
};

export type PinDeps = {
  // Page-pixel halo for the pre-select lasso (default 12).
  halo?: number;
  // Pinned-image width as a fraction of page width (passed through to
  // computePinRect; default there is 0.55).
  widthFraction?: number;
  // Records a best-effort step that failed after the image was inserted.
  logger?: Pick<Logger, 'warn'>;
};

// Build the pinToPage implementation around an injected port. The returned
// function REJECTS if any required SDK call rejects (the component surfaces
// that inline and stays open). The bounds probe, and everything after the
// insert, are best-effort.
export const createPinToPageEngine = (
  port: PinPort,
  deps: PinDeps = {},
): ((capture: PinCapture) => Promise<void>) => {
  const halo = deps.halo ?? DEFAULT_HALO;
  return async (capture: PinCapture): Promise<void> => {
    const notePath = await port.getCurrentFilePath();
    const page = await port.getCurrentPageNum();
    const pageSize = await port.getPageSize(notePath, page);

    // Existing-content bounds are BEST-EFFORT: a throw or a non-array / empty
    // result falls back to [] (computePinRect then uses a default margin). The
    // probe must never fail the pin.
    let existing: Rect[] = [];
    try {
      const probed = await port.probeExtent(pageSize);
      existing = Array.isArray(probed) ? probed : [];
    } catch {
      existing = [];
    }

    const rect = computePinRect(
      pageSize,
      {width: capture.width, height: capture.height},
      existing,
      deps.widthFraction,
    );

    const el = await port.createElement(TYPE_PICTURE);
    el.pageNum = page;
    el.layerNum = 0;
    el.picture = {picturePath: capture.pngPath, rect};

    // Order is load-bearing (device-verified): save, then the single ADDITIVE
    // insert, then reload, then pre-select the dropped image. No replace /
    // modify call exists on the port (INV1).
    await port.saveCurrentNote();
    await port.insertElements(notePath, page, [el]);
    // The image is on the page by now. Reporting a later failure as a failed
    // pin would invite a retry that inserts a second copy.
    const bestEffort = async (name: string, step: () => unknown) => {
      try {
        await step();
      } catch (e) {
        deps.logger?.warn(
          `[pin] image inserted, but ${name}: ${(e as Error).message}`,
        );
      }
    };
    await bestEffort('reloadFile', () => port.reloadFile());
    const selection: Rect = {
      left: Math.max(0, rect.left - halo),
      top: Math.max(0, rect.top - halo),
      right: Math.min(pageSize.width, rect.right + halo),
      bottom: Math.min(pageSize.height, rect.bottom + halo),
    };
    // The lasso takes everything in its rect. If the page was too full to place
    // the image clear of existing content, selecting it would select that
    // content as well, and a delete would remove the user's writing.
    if (existing.every(e => overlapArea(selection, e) === 0)) {
      await bestEffort('lassoElements', () => port.lassoElements(selection));
    }
  };
};
