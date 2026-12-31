import {computePinRect, type Rect, type Size} from '../src/core/pin/computePinRect';

const PAGE: Size = {width: 1000, height: 1500};
// For PAGE: margin = round(min(1000,1500) * 0.04) = 40; a 0.55 width = 550.

const intersects = (a: Rect, b: Rect): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const insidePage = (r: Rect, page: Size): boolean =>
  r.left >= 0 && r.top >= 0 && r.right <= page.width && r.bottom <= page.height;

describe('computePinRect - sizing (F4-FR1)', () => {
  it('uses 55% of page width by default, aspect-correct, centered, below the top margin', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, []);
    // width 550, height round(550 * 600/800) = 413; centered left 225; top margin 40.
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 453});
  });

  it('honours a custom widthFraction with exact geometry', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, [], 0.3);
    // width 300, height 225; centered left 350; top 40.
    expect(r).toEqual({left: 350, top: 40, right: 650, bottom: 265});
  });

  it('falls back to the default fraction for a NaN widthFraction', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, [], Number.NaN);
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 453});
  });

  it('falls back to the default fraction for a non-positive widthFraction', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, [], 0);
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 453});
  });

  it('falls back to the default fraction for an infinite widthFraction', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, [], Number.POSITIVE_INFINITY);
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 453});
  });

  it('treats a zero-dimension PNG as square (aspect 1)', () => {
    const r = computePinRect(PAGE, {width: 0, height: 0}, []);
    // width 550, height 550.
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 590});
  });

  it('treats a PNG with zero height as square (aspect 1)', () => {
    const r = computePinRect(PAGE, {width: 800, height: 0}, []);
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 590});
  });
});

describe('computePinRect - clamping to page bounds (F4-FR3)', () => {
  it('clamps width to the page when the fraction exceeds 1', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, [], 2);
    // width clamped 1000, height round(1000 * 0.75) = 750; left 0; top 40.
    expect(r).toEqual({left: 0, top: 40, right: 1000, bottom: 790});
  });

  it('scales a PNG taller than the page down to fit, exactly on-page', () => {
    const r = computePinRect(PAGE, {width: 100, height: 1000}, []); // aspect 10
    // height clamped 1500, width round(1500/10) = 150; centered left 425; top 0.
    expect(r).toEqual({left: 425, top: 0, right: 575, bottom: 1500});
  });
});

describe('computePinRect - degenerate page (F4-FR3 hardening)', () => {
  it('returns an empty origin rect for a zero-width page', () => {
    expect(computePinRect({width: 0, height: 0}, {width: 800, height: 600}, [])).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
    });
  });

  it('returns an empty origin rect for a zero-height page', () => {
    expect(computePinRect({width: 1000, height: 0}, {width: 800, height: 600}, [])).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
    });
  });

  it('returns an empty origin rect for a negative page size', () => {
    const r = computePinRect({width: -100, height: -100}, {width: 800, height: 600}, []);
    expect(r).toEqual({left: 0, top: 0, right: 0, bottom: 0});
  });
});

describe('computePinRect - placement (F4-FR2)', () => {
  it('places into empty space, centered below the top margin (AC1)', () => {
    const r = computePinRect(PAGE, {width: 800, height: 600}, []);
    expect(r).toEqual({left: 225, top: 40, right: 775, bottom: 453});
    expect(insidePage(r, PAGE)).toBe(true);
  });

  it('places below content that fills the top half, not intersecting it (AC2)', () => {
    const existing: Rect[] = [{left: 0, top: 0, right: 1000, bottom: 750}];
    const r = computePinRect(PAGE, {width: 800, height: 600}, existing);
    // below content: top = 750 + margin 40 = 790.
    expect(r).toEqual({left: 225, top: 790, right: 775, bottom: 1203});
    expect(intersects(r, existing[0])).toBe(false);
  });

  it('uses the right margin when below-content is blocked but a side is clear', () => {
    // Full-height left column: "below" clamps up into it; the right margin is clear.
    const existing: Rect[] = [{left: 0, top: 0, right: 400, bottom: 1500}];
    const r = computePinRect(PAGE, {width: 800, height: 600}, existing);
    // right-margin candidate: left = 1000 - 550 - 40 = 410; top 40.
    expect(r).toEqual({left: 410, top: 40, right: 960, bottom: 453});
    expect(intersects(r, existing[0])).toBe(false);
  });

  it('returns the least-overlapping (right-margin) rect when every candidate overlaps (EC3)', () => {
    // Center column, full height: no candidate is clear; the side margins
    // overlap least and the right margin (earlier in order) wins the tie.
    const existing: Rect[] = [{left: 200, top: 0, right: 800, bottom: 1500}];
    const r = computePinRect(PAGE, {width: 800, height: 600}, existing);
    expect(r).toEqual({left: 410, top: 40, right: 960, bottom: 453});
  });

  it('falls back to the below-candidate (clamped on-page) when existing covers the whole page', () => {
    const existing: Rect[] = [{left: 0, top: 0, right: 1000, bottom: 1500}];
    const r = computePinRect(PAGE, {width: 800, height: 600}, existing);
    // all candidates overlap equally; reduce keeps the first (below), clamped
    // to the page bottom: top = 1500 - 413 = 1087.
    expect(r).toEqual({left: 225, top: 1087, right: 775, bottom: 1500});
    expect(insidePage(r, PAGE)).toBe(true);
  });
});
