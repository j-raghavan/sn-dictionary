import {
  createPinToPageEngine,
  TYPE_PICTURE,
  type PinElement,
  type PinPort,
} from '../src/core/pin/pinToPageEngine';
import type {Rect, Size} from '../src/core/pin/computePinRect';

const PAGE: Size = {width: 1000, height: 1500};
const PNG = {pngPath: '/data/slice.png', width: 800, height: 600};
// computePinRect(PAGE, {800,600}, []) === below the top margin, centered.
const RECT: Rect = {left: 225, top: 40, right: 775, bottom: 453};

// A fake port that records the call order and returns a fresh element.
const makePort = (
  overrides: Partial<PinPort> = {},
): {port: PinPort; calls: string[]; el: PinElement; inserted: PinElement[][]} => {
  const calls: string[] = [];
  const el: PinElement = {};
  const inserted: PinElement[][] = [];
  const port: PinPort = {
    getCurrentFilePath: () => {
      calls.push('getCurrentFilePath');
      return '/notes/page.note';
    },
    getCurrentPageNum: () => {
      calls.push('getCurrentPageNum');
      return 3;
    },
    getPageSize: (notePath: string, page: number) => {
      calls.push(`getPageSize(${notePath},${page})`);
      return PAGE;
    },
    probeExtent: () => {
      calls.push('probeExtent');
      return [];
    },
    createElement: (type: number) => {
      calls.push(`createElement(${type})`);
      return el;
    },
    saveCurrentNote: () => {
      calls.push('saveCurrentNote');
    },
    insertElements: (notePath: string, page: number, els: PinElement[]) => {
      calls.push(`insertElements(${notePath},${page})`);
      inserted.push(els);
    },
    reloadFile: () => {
      calls.push('reloadFile');
    },
    lassoElements: (rect: Rect) => {
      calls.push(`lassoElements(${rect.left},${rect.top},${rect.right},${rect.bottom})`);
    },
    ...overrides,
  };
  return {port, calls, el, inserted};
};

describe('pinToPageEngine - happy path', () => {
  it('builds the TYPE_PICTURE element with the computed rect and pins it', async () => {
    const {port, el, inserted} = makePort();
    await createPinToPageEngine(port)(PNG);
    expect(el.pageNum).toBe(3);
    expect(el.layerNum).toBe(0);
    expect(el.picture).toEqual({picturePath: '/data/slice.png', rect: RECT});
    // The ADDITIVE insert carries exactly the one built element.
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toEqual([el]);
  });

  it('passes TYPE_PICTURE (200) to createElement', async () => {
    const createElement = jest.fn((_type: number) => ({}) as PinElement);
    const {port} = makePort({createElement});
    await createPinToPageEngine(port)(PNG);
    expect(createElement).toHaveBeenCalledWith(TYPE_PICTURE);
    expect(TYPE_PICTURE).toBe(200);
  });

  it('orders save BEFORE insert, reload AFTER, then the pre-select lasso', async () => {
    const {port, calls} = makePort();
    await createPinToPageEngine(port)(PNG);
    const save = calls.indexOf('saveCurrentNote');
    const insert = calls.findIndex(c => c.startsWith('insertElements'));
    const reload = calls.indexOf('reloadFile');
    const lasso = calls.findIndex(c => c.startsWith('lassoElements'));
    expect(save).toBeGreaterThanOrEqual(0);
    expect(save).toBeLessThan(insert);
    expect(insert).toBeLessThan(reload);
    expect(reload).toBeLessThan(lasso);
  });

  it('pre-selects the pinned rect grown by the default halo (12)', async () => {
    const {port, calls} = makePort();
    await createPinToPageEngine(port)(PNG);
    // RECT grown by 12 on each side.
    expect(calls).toContain('lassoElements(213,28,787,465)');
  });

  it('honours a custom halo, kept inside the page', async () => {
    const {port, calls} = makePort();
    await createPinToPageEngine(port, {halo: 50})(PNG);
    expect(calls).toContain('lassoElements(175,0,825,503)');
  });

  it('passes a custom widthFraction through to computePinRect', async () => {
    const {port, el} = makePort();
    await createPinToPageEngine(port, {widthFraction: 0.3})(PNG);
    // width 300, height 225, centered left 350, top 40.
    expect(el.picture?.rect).toEqual({left: 350, top: 40, right: 650, bottom: 265});
  });
});

describe('pinToPageEngine - bounds probe (best-effort)', () => {
  it('uses the probed existing bounds when the probe returns them', async () => {
    const existing: Rect[] = [{left: 0, top: 0, right: 1000, bottom: 750}];
    const {port, el} = makePort({probeExtent: () => existing});
    await createPinToPageEngine(port)(PNG);
    // Placed below the content: top = 750 + margin 40 = 790.
    expect(el.picture?.rect).toEqual({left: 225, top: 790, right: 775, bottom: 1203});
  });

  it('falls back to [] (default margin) when the probe THROWS, and still pins', async () => {
    const {port, el, inserted} = makePort({
      probeExtent: () => {
        throw new Error('getLassoRect unavailable');
      },
    });
    await createPinToPageEngine(port)(PNG);
    expect(el.picture?.rect).toEqual(RECT); // empty-bounds placement
    expect(inserted).toHaveLength(1); // the pin still proceeded
  });

  it('falls back to [] when the probe rejects', async () => {
    const {port, el} = makePort({
      probeExtent: async () => {
        throw new Error('async probe failed');
      },
    });
    await createPinToPageEngine(port)(PNG);
    expect(el.picture?.rect).toEqual(RECT);
  });

  it('falls back to [] when the probe returns a non-array', async () => {
    const {port, el} = makePort({
      probeExtent: () => null as unknown as Rect[],
    });
    await createPinToPageEngine(port)(PNG);
    expect(el.picture?.rect).toEqual(RECT);
  });

  // The lasso selects everything in its rect: with writing under the image, a
  // drag or delete would take the writing too.
  it('leaves the image unselected when it had to land on existing content', async () => {
    const full: Rect[] = [{left: 0, top: 0, right: 1000, bottom: 1500}];
    const {port, calls, inserted} = makePort({probeExtent: () => full});
    await createPinToPageEngine(port)(PNG);
    expect(inserted).toHaveLength(1);
    expect(calls.some(c => c.startsWith('lassoElements'))).toBe(false);
  });

  it('awaits an async probe that resolves bounds', async () => {
    const existing: Rect[] = [{left: 0, top: 0, right: 1000, bottom: 750}];
    const {port, el} = makePort({probeExtent: async () => existing});
    await createPinToPageEngine(port)(PNG);
    expect(el.picture?.rect).toEqual({left: 225, top: 790, right: 775, bottom: 1203});
  });
});

describe('pinToPageEngine - reject propagation (F3-FR4)', () => {
  it('rejects (does not swallow) when insertElements rejects', async () => {
    const {port} = makePort({
      insertElements: async () => {
        throw new Error('insert failed');
      },
    });
    await expect(createPinToPageEngine(port)(PNG)).rejects.toThrow('insert failed');
  });

  it('rejects when saveCurrentNote rejects (and never inserts)', async () => {
    const inserted: PinElement[][] = [];
    const {port} = makePort({
      saveCurrentNote: async () => {
        throw new Error('save failed');
      },
      insertElements: (_n, _p, els) => {
        inserted.push(els);
      },
    });
    await expect(createPinToPageEngine(port)(PNG)).rejects.toThrow('save failed');
    expect(inserted).toHaveLength(0);
  });

  // The image is on the page by then, so a reported failure invites a retry
  // that inserts a second copy.
  it.each(['reloadFile', 'lassoElements'] as const)(
    'still succeeds, and logs, when %s fails after the insert',
    async step => {
      const warn = jest.fn();
      const {port, inserted} = makePort({
        [step]: async () => {
          throw new Error('refused');
        },
      });
      await expect(
        createPinToPageEngine(port, {logger: {warn}})(PNG),
      ).resolves.toBeUndefined();
      expect(inserted).toHaveLength(1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(step));
    },
  );

  it('still pre-selects the image when the reload fails', async () => {
    const {port, calls} = makePort({
      reloadFile: async () => {
        throw new Error('refused');
      },
    });
    await createPinToPageEngine(port)(PNG);
    expect(calls).toContain('lassoElements(213,28,787,465)');
  });

  it('rejects when getPageSize rejects', async () => {
    const {port} = makePort({
      getPageSize: async () => {
        throw new Error('page size failed');
      },
    });
    await expect(createPinToPageEngine(port)(PNG)).rejects.toThrow('page size failed');
  });
});

describe('pinToPageEngine - additive only (INV1)', () => {
  it('the only mutation is insertElements (the port exposes no replace/modify)', async () => {
    const {port, calls, inserted} = makePort();
    await createPinToPageEngine(port)(PNG);
    // Exactly one insert, and no call name hints at replace/delete/modify.
    expect(calls.filter(c => c.startsWith('insertElements'))).toHaveLength(1);
    expect(
      calls.some(c => /replace|delete|modify|remove/i.test(c)),
    ).toBe(false);
    expect(inserted[0]).toHaveLength(1);
  });
});
