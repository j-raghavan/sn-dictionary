import {
  onDocSelectDefine,
  type DocDefineDeps,
} from '../src/handlers/onDocSelectDefine';
import {isBusy, release, tryAcquire} from '../src/core/reentrancyGuard';
import type {LookupResult} from '../src/core/lookup';
import {
  __testing__,
  hideDefinition,
  showRecognizing,
  watchPopup,
} from '../src/ui/popupController';

const ok = <T>(result: T) => ({success: true, result});
const fail = (message: string) => ({
  success: false,
  error: {code: 1, message},
});

const buildDeps = (
  overrides: Partial<DocDefineDeps> = {},
): DocDefineDeps => {
  const lookupResult: LookupResult = {
    queriedFor: 'hello',
    hits: [{source: 'WordNet', entry: {word: 'hello', definition: 'a greeting'}}],
    loading: [],
  };
  return {
    doc: {
      getLastSelectedText: jest.fn(async () => ok('hello')),
    },
    view: {
      closePluginView: jest.fn(async () => true),
    },
    lookup: {
      lookup: jest.fn(async () => lookupResult),
    },
    showRecognizing: jest.fn(showRecognizing),
    showResult: jest.fn(),
    hidePopup: jest.fn(hideDefinition),
    watchPopup,
    logger: {log: jest.fn(), warn: jest.fn(), error: jest.fn()},
    ...overrides,
  };
};

beforeEach(() => {
  release();
  __testing__.reset();
  jest.clearAllMocks();
});

describe('onDocSelectDefine', () => {
  test('happy path: getLastSelectedText → lookup → showResult (no closePluginView — popup owns close)', async () => {
    const deps = buildDeps();
    const outcome = await onDocSelectDefine(deps);
    expect(outcome).toBe('ok');
    expect(deps.doc.getLastSelectedText).toHaveBeenCalledTimes(1);
    expect(deps.lookup.lookup).toHaveBeenCalledWith('hello', expect.any(Function));
    expect(deps.showResult).toHaveBeenCalledTimes(1);
    expect(deps.showResult).toHaveBeenCalledWith(
      expect.objectContaining({hits: expect.arrayContaining([expect.anything()])}),
    );
    expect(deps.view.closePluginView).not.toHaveBeenCalled();
  });

  test('trims whitespace before passing to lookup', async () => {
    const deps = buildDeps({
      doc: {
        getLastSelectedText: jest.fn(async () => ok('  hello   ')),
      },
    });
    await onDocSelectDefine(deps);
    expect(deps.lookup.lookup).toHaveBeenCalledWith('hello', expect.any(Function));
  });

  test('empty selection: returns no-selection and still closes plugin view', async () => {
    const deps = buildDeps({
      doc: {
        getLastSelectedText: jest.fn(async () => ok('   ')),
      },
    });
    const outcome = await onDocSelectDefine(deps);
    expect(outcome).toBe('no-selection');
    expect(deps.lookup.lookup).not.toHaveBeenCalled();
    expect(deps.view.closePluginView).toHaveBeenCalled();
  });

  test('records the trimmed word after the final showResult, without awaiting it (ADR-0011)', async () => {
    const order: string[] = [];
    const recordLookup = jest.fn(() => {
      order.push('record');
      return new Promise<void>(() => {}); // never settles — must not block
    });
    const deps = buildDeps({
      doc: {getLastSelectedText: jest.fn(async () => ok('  hello  '))},
      showResult: jest.fn(() => order.push('show')),
      recordLookup,
    });
    expect(await onDocSelectDefine(deps)).toBe('ok');
    expect(recordLookup).toHaveBeenCalledWith('hello');
    expect(order).toEqual(['show', 'record']);
  });

  test('does not record an empty selection', async () => {
    const recordLookup = jest.fn(async () => {});
    const deps = buildDeps({
      doc: {getLastSelectedText: jest.fn(async () => ok('   '))},
      recordLookup,
    });
    await onDocSelectDefine(deps);
    expect(recordLookup).not.toHaveBeenCalled();
  });

  test('reentrancy: when guard is busy, returns busy and closes view without calling SDK', async () => {
    expect(tryAcquire()).toBe(true);
    const deps = buildDeps();
    const outcome = await onDocSelectDefine(deps);
    expect(outcome).toBe('busy');
    expect(deps.doc.getLastSelectedText).not.toHaveBeenCalled();
    expect(deps.lookup.lookup).not.toHaveBeenCalled();
    expect(deps.view.closePluginView).toHaveBeenCalled();
  });

  test('SDK failure: returns failed, releases guard, closes view', async () => {
    const deps = buildDeps({
      doc: {
        getLastSelectedText: jest.fn(async () => fail('boom')),
      },
    });
    const outcome = await onDocSelectDefine(deps);
    expect(outcome).toBe('failed');
    expect(deps.view.closePluginView).toHaveBeenCalled();

    // Subsequent call must succeed (guard was released).
    const next = buildDeps();
    expect(await onDocSelectDefine(next)).toBe('ok');
  });

  test('streaming progress: showResult fires per snapshot emission and once for the final result', async () => {
    // The streaming variant of lookup() invokes the onUpdate callback
    // for the initial empty snapshot and after each source resolves.
    // The handler must forward every snapshot to showResult so the
    // popup renders incrementally instead of waiting for the slowest
    // source.
    const initialSnapshot: LookupResult = {
      queriedFor: 'hello',
      hits: [],
      loading: ['UserA', 'WordNet'],
    };
    const finalSnapshot: LookupResult = {
      queriedFor: 'hello',
      hits: [{source: 'WordNet', entry: {word: 'hello', definition: 'a greeting'}}],
      loading: [],
    };
    const lookup = jest.fn(
      async (
        _t: string,
        onUpdate?: (snap: LookupResult) => void,
      ): Promise<LookupResult> => {
        onUpdate?.(initialSnapshot);
        onUpdate?.(finalSnapshot);
        return finalSnapshot;
      },
    );
    const deps = buildDeps({lookup: {lookup}});
    const outcome = await onDocSelectDefine(deps);
    expect(outcome).toBe('ok');
    expect(deps.showResult).toHaveBeenCalledTimes(3);
    expect((deps.showResult as jest.Mock).mock.calls[0][0]).toEqual(initialSnapshot);
    expect((deps.showResult as jest.Mock).mock.calls[1][0]).toEqual(finalSnapshot);
    expect((deps.showResult as jest.Mock).mock.calls[2][0]).toEqual(finalSnapshot);
    expect(deps.view.closePluginView).not.toHaveBeenCalled();
  });

  test('lookup throws WITHOUT emitting any snapshot: outcome is failed and view is closed', async () => {
    // Defensive path: a custom DictLookup impl that throws before
    // calling onUpdate must not leave popupShown=true (which would
    // skip closePluginView in the finally and leak the host overlay).
    const lookup = jest.fn(async (): Promise<LookupResult> => {
      throw new Error('lookup boom');
    });
    const deps = buildDeps({lookup: {lookup}});
    const outcome = await onDocSelectDefine(deps);
    expect(outcome).toBe('failed');
    expect(deps.showResult).not.toHaveBeenCalled();
    expect(deps.view.closePluginView).toHaveBeenCalled();
  });

  test('opens the popup before the lookup, so a slow one has a Close button', async () => {
    const order: string[] = [];
    const deps = buildDeps({
      showRecognizing: jest.fn(() => {
        order.push('recognizing');
        showRecognizing();
      }),
      lookup: {
        lookup: jest.fn(async () => {
          order.push('lookup');
          return {queriedFor: 'hello', hits: [], loading: []};
        }),
      },
    });
    await onDocSelectDefine(deps);
    expect(order).toEqual(['recognizing', 'lookup']);
  });

  test('a failed lookup takes the placeholder popup down', async () => {
    const deps = buildDeps({
      lookup: {
        lookup: jest.fn(async (): Promise<LookupResult> => {
          throw new Error('engine still starting');
        }),
      },
    });
    expect(await onDocSelectDefine(deps)).toBe('failed');
    expect(deps.hidePopup).toHaveBeenCalledTimes(1);
  });

  test('closing the popup frees the next lookup and drops the late result', async () => {
    let finish!: (r: LookupResult) => void;
    let update: ((s: LookupResult) => void) | undefined;
    const late: LookupResult = {queriedFor: 'hello', hits: [], loading: []};
    const recordLookup = jest.fn(async () => {});
    const deps = buildDeps({
      recordLookup,
      lookup: {
        lookup: jest.fn((_t, onUpdate) => {
          update = onUpdate;
          return new Promise<LookupResult>(resolve => {
            finish = resolve;
          });
        }),
      },
    });
    const running = onDocSelectDefine(deps);
    await new Promise(resolve => setImmediate(resolve));
    hideDefinition();
    expect(await running).toBe('dismissed');
    expect(isBusy()).toBe(false);
    // The popup closed the view itself; a second close could hit the next one.
    expect(deps.view.closePluginView).not.toHaveBeenCalled();
    update?.(late);
    finish(late);
    await new Promise(resolve => setImmediate(resolve));
    expect(deps.showResult).not.toHaveBeenCalled();
    // Still a lookup, so it still belongs in the history (ADR-0011).
    expect(recordLookup).toHaveBeenCalledTimes(1);
    expect(recordLookup).toHaveBeenCalledWith('hello');
  });
});
