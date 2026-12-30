// #57 the sn-plugin-lib binding for the pin-to-page engine. The SDK reports
// failure by RESOLVING {success: false, error}, it does not reject, so every
// call goes through unwrap: a refused step has to reject for the popup to stay
// open and say so.
import type {Rect, Size} from '../core/pin/computePinRect';
import type {PinElement, PinPort} from '../core/pin/pinToPageEngine';
import type {APIResponse, Logger} from './types';
import {unwrap} from './unwrap';

const LASSO_BOX_STATE_RELEASED = 2;

export type PinSdk = {
  comm: {
    getCurrentFilePath(): Promise<APIResponse<string>>;
    getCurrentPageNum(): Promise<APIResponse<number>>;
    createElement(type: number): Promise<APIResponse<PinElement>>;
    reloadFile(): Promise<APIResponse<boolean>>;
    lassoElements(rect: Rect): Promise<APIResponse<boolean>>;
    getLassoRect(): Promise<APIResponse<Rect>>;
    setLassoBoxState(state: number): Promise<APIResponse<boolean>>;
  };
  file: {
    getPageSize(notePath: string, page: number): Promise<APIResponse<Size>>;
    insertElements(
      notePath: string,
      page: number,
      elements: PinElement[],
    ): Promise<APIResponse<boolean>>;
  };
  note: {saveCurrentNote(): Promise<APIResponse<boolean>>};
};

// The boolean calls can also report failure as {success: true, result: false}.
const confirm = (res: APIResponse<boolean>, name: string): void => {
  if (unwrap(res, name) === false) {
    throw new Error(`${name} failed: returned false`);
  }
};

export const createSdkPinPort = (
  {comm, file, note}: PinSdk,
  logger: Logger,
): PinPort => {
  const lassoElements = async (rect: Rect): Promise<void> =>
    confirm(await comm.lassoElements(rect), 'lassoElements');

  return {
    getCurrentFilePath: async () =>
      unwrap(await comm.getCurrentFilePath(), 'getCurrentFilePath'),
    getCurrentPageNum: async () =>
      unwrap(await comm.getCurrentPageNum(), 'getCurrentPageNum'),
    getPageSize: async (notePath, page) =>
      unwrap(await file.getPageSize(notePath, page), 'getPageSize'),
    // Lasso the whole page and read the selection's extent (getElements is
    // EMR-scaled and unreliable). An empty page has nothing to lasso, which the
    // SDK reports as a failure, so a refused lasso means "nothing to avoid".
    // Once it succeeds there IS content: if its extent then can't be read, call
    // the whole page occupied rather than empty.
    probeExtent: async pageSize => {
      const wholePage: Rect = {
        left: 0,
        top: 0,
        right: pageSize.width,
        bottom: pageSize.height,
      };
      let hasContent = false;
      try {
        await lassoElements(wholePage);
        hasContent = true;
        const {left, top, right, bottom} = unwrap(
          await comm.getLassoRect(),
          'getLassoRect',
        );
        return right > left && bottom > top ? [{left, top, right, bottom}] : [];
      } catch (e) {
        logger.log(`[pin] no content bounds: ${(e as Error).message}`);
        return hasContent ? [wholePage] : [];
      } finally {
        // Never leave the probe's selection box on the page.
        await comm.setLassoBoxState(LASSO_BOX_STATE_RELEASED).catch(e => {
          logger.warn(`[pin] probe lasso not released: ${(e as Error).message}`);
        });
      }
    },
    createElement: async type =>
      unwrap(await comm.createElement(type), 'createElement'),
    saveCurrentNote: async () =>
      confirm(await note.saveCurrentNote(), 'saveCurrentNote'),
    insertElements: async (notePath, page, elements) =>
      confirm(
        await file.insertElements(notePath, page, elements),
        'insertElements',
      ),
    reloadFile: async () => confirm(await comm.reloadFile(), 'reloadFile'),
    lassoElements,
  };
};
