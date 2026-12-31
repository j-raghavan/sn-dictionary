import type {DictLookup} from './lookup';

// The buttons go live before the engine has finished starting, so a lookup can
// arrive first. This one waits for the engine, up to `waitMs`: startup can sit
// behind a dialog nobody answers. `ready` is a getter because the handlers are
// wired before startup begins.
export const createDeferredLookup = (
  ready: () => Promise<DictLookup>,
  waitMs: number,
): DictLookup => ({
  async lookup(text, onUpdate) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`dictionaries not ready after ${waitMs / 1000}s`)),
        waitMs,
      );
    });
    try {
      const engine = await Promise.race([ready(), timeout]);
      return await engine.lookup(text, onUpdate);
    } finally {
      clearTimeout(timer);
    }
  },
});
