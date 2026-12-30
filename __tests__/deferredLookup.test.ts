import {createDeferredLookup} from '../src/core/deferredLookup';
import type {DictLookup, LookupResult} from '../src/core/lookup';

const RESULT: LookupResult = {queriedFor: 'hello', hits: [], loading: []};
const engine = (): DictLookup => ({lookup: jest.fn(async () => RESULT)});

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('createDeferredLookup', () => {
  test('waits for the engine, then forwards the word and the callback', async () => {
    let start!: (l: DictLookup) => void;
    const ready = new Promise<DictLookup>(resolve => {
      start = resolve;
    });
    const real = engine();
    const onUpdate = jest.fn();
    const pending = createDeferredLookup(() => ready, 1000).lookup('hello', onUpdate);
    expect(real.lookup).not.toHaveBeenCalled();
    start(real);
    await expect(pending).resolves.toBe(RESULT);
    expect(real.lookup).toHaveBeenCalledWith('hello', onUpdate);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('rejects once the wait runs out', async () => {
    const never = new Promise<DictLookup>(() => undefined);
    const pending = createDeferredLookup(() => never, 1000).lookup('hello');
    jest.advanceTimersByTime(1000);
    await expect(pending).rejects.toThrow('dictionaries not ready after 1s');
  });

  test('rejects with the reason when the engine failed to start', async () => {
    const failed = Promise.reject(new Error('no base.db'));
    await expect(
      createDeferredLookup(() => failed, 1000).lookup('hello'),
    ).rejects.toThrow('no base.db');
    expect(jest.getTimerCount()).toBe(0);
  });
});
