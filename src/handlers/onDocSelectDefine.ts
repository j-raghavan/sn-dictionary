import {tryAcquire, release} from '../core/reentrancyGuard';
import type {DictLookup, LookupResult} from '../core/lookup';
import type {APIResponse, Logger} from '../sdk/types';
import {unwrap} from '../sdk/unwrap';
import {safeClosePluginView, type ClosablePluginView} from '../sdk/closeView';
import type {PopupWatch} from '../ui/popupController';

// Narrow DI surface — same shape style as onNoteLassoDefine.

export type DocAPILike = {
  getLastSelectedText: () => Promise<APIResponse<string>>;
};

export type DocDefineDeps = {
  doc: DocAPILike;
  // PluginManager surface for closing the firmware overlay. Same
  // split as the NOTE handler: closePluginView is NOT on
  // PluginCommAPI, so wiring it through the comm dep would silently
  // resolve to undefined at runtime.
  view: ClosablePluginView;
  lookup: DictLookup;
  // Opens the popup before the lookup, so the user has feedback and a Close
  // button however long the lookup takes.
  showRecognizing: () => void;
  showResult: (result: LookupResult) => void;
  hidePopup: () => void;
  // Tells the handler when the user closes that popup.
  watchPopup: () => PopupWatch;
  // Lookup history (ADR-0011). Fire-and-forget: never awaited, so it
  // can't hold the reentrancy guard or delay the popup.
  recordLookup?: (word: string) => Promise<void>;
  logger: Logger;
};

export type DocDefineOutcome =
  | 'ok'
  | 'busy'
  | 'no-selection'
  | 'dismissed'
  | 'failed';

export const onDocSelectDefine = async (
  deps: DocDefineDeps,
): Promise<DocDefineOutcome> => {
  // Reuse the same module-level guard as the NOTE handler so tapping
  // Define mid-pipeline (across either context) is rejected cleanly.
  if (!tryAcquire()) {
    deps.logger.warn('[doc-define] pipeline already running — ignoring re-entry');
    await safeClosePluginView(deps.view, deps.logger);
    return 'busy';
  }

  // When the popup is rendered, leave the firmware overlay open and
  // let the popup's own Close button release it. See onNoteLassoDefine
  // for the full rationale.
  let popupShown = false;
  let watch: PopupWatch | undefined;

  try {
    const selected = unwrap(
      await deps.doc.getLastSelectedText(),
      'getLastSelectedText',
    );
    const text = selected.trim();
    if (text.length === 0) {
      deps.logger.warn('[doc-define] no selection — nothing to define');
      return 'no-selection';
    }
    deps.showRecognizing();
    popupShown = true;
    const popup = (watch = deps.watchPopup());
    // Streaming progress: re-render as each source resolves, for as long
    // as the user keeps this popup open.
    const result = await popup.whileOpen(
      deps.lookup.lookup(text, snapshot => {
        if (!popup.isClosed()) {
          deps.showResult(snapshot);
        }
      }),
    );
    if (result !== null) {
      deps.showResult(result);
    }
    // Closed early is still a lookup, so it goes in the history too.
    deps.recordLookup?.(text);
    return result === null ? 'dismissed' : 'ok';
  } catch (e) {
    deps.logger.error(`[doc-define] pipeline crashed: ${(e as Error).message}`);
    // Take the placeholder down; the finally block closes the overlay.
    if (popupShown) {
      deps.hidePopup();
      popupShown = false;
    }
    return 'failed';
  } finally {
    watch?.stop();
    // Release the reentrancy flag synchronously before any await; same
    // rationale as the NOTE handler — see src/handlers/onNoteLassoDefine.ts.
    release();
    if (!popupShown) {
      await safeClosePluginView(deps.view, deps.logger);
    }
  }
};
