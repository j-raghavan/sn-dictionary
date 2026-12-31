import {createPinToPageEngine} from '../src/core/pin/pinToPageEngine';
import {createSdkPinPort, type PinSdk} from '../src/sdk/pinPort';

// Responses use the SDK's real envelope: failures RESOLVE with success:false.
const ok = <T>(result: T) => ({success: true, result});
const refused = {success: false, error: {code: 107, message: 'refused'}};
const PNG = {pngPath: '/files/slice.png', width: 800, height: 600};
const logger = {log: jest.fn(), warn: jest.fn(), error: jest.fn()};

const makeSdk = () => ({
  comm: {
    getCurrentFilePath: jest.fn(async () => ok('/Note/a.note')),
    getCurrentPageNum: jest.fn(async () => ok(0)),
    createElement: jest.fn(async () => ok({uuid: 'u1', type: 200})),
    reloadFile: jest.fn(async () => ok(true)),
    lassoElements: jest.fn(async () => ok(true)),
    getLassoRect: jest.fn(async () =>
      ok({left: 100, top: 200, right: 900, bottom: 500}),
    ),
    setLassoBoxState: jest.fn(async () => ok(true)),
  },
  file: {
    getPageSize: jest.fn(async () => ok({width: 1920, height: 2560})),
    insertElements: jest.fn(async () => ok(true)),
  },
  note: {saveCurrentNote: jest.fn(async () => ok(true))},
});
type Sdk = ReturnType<typeof makeSdk>;
const pin = (sdk: Sdk) =>
  createPinToPageEngine(createSdkPinPort(sdk as unknown as PinSdk, logger))(PNG);

describe('createSdkPinPort', () => {
  it('inserts the unwrapped element at the unwrapped path and page', async () => {
    const sdk = makeSdk();
    await pin(sdk);
    expect(sdk.file.getPageSize).toHaveBeenCalledWith('/Note/a.note', 0);
    // 55% of 1920 wide, one margin (4% of 1920 = 77) below the content (500).
    expect(sdk.file.insertElements).toHaveBeenCalledWith('/Note/a.note', 0, [
      {
        uuid: 'u1',
        type: 200,
        pageNum: 0,
        layerNum: 0,
        picture: {
          picturePath: '/files/slice.png',
          rect: {left: 432, top: 577, right: 1488, bottom: 1369},
        },
      },
    ]);
    expect(sdk.comm.setLassoBoxState).toHaveBeenCalledWith(2);
    // Probe the whole page, let go, then select only the pinned image.
    expect(sdk.comm.lassoElements.mock.calls).toEqual([
      [{left: 0, top: 0, right: 1920, bottom: 2560}],
      [{left: 420, top: 565, right: 1500, bottom: 1381}],
    ]);
    const [probe, select] = sdk.comm.lassoElements.mock.invocationCallOrder;
    const [release] = sdk.comm.setLassoBoxState.mock.invocationCallOrder;
    expect(probe).toBeLessThan(release);
    expect(release).toBeLessThan(select);
  });

  it.each<[string, (sdk: Sdk) => jest.Mock]>([
    ['getCurrentFilePath', s => s.comm.getCurrentFilePath],
    ['getCurrentPageNum', s => s.comm.getCurrentPageNum],
    ['getPageSize', s => s.file.getPageSize],
    ['createElement', s => s.comm.createElement],
    ['saveCurrentNote', s => s.note.saveCurrentNote],
    ['insertElements', s => s.file.insertElements],
  ])('rejects when %s resolves success:false', async (name, pick) => {
    const sdk = makeSdk();
    pick(sdk).mockResolvedValue(refused);
    await expect(pin(sdk)).rejects.toThrow(`${name} failed: refused`);
  });

  it('keeps the pin when only the reload is refused', async () => {
    const sdk = makeSdk();
    sdk.comm.reloadFile.mockResolvedValue(refused as never);
    await expect(pin(sdk)).resolves.toBeUndefined();
    expect(sdk.file.insertElements).toHaveBeenCalledTimes(1);
  });

  it('rejects when the insert reports result:false', async () => {
    const sdk = makeSdk();
    sdk.file.insertElements.mockResolvedValue(ok(false));
    await expect(pin(sdk)).rejects.toThrow('insertElements failed');
  });

  it('treats the page as full when it has content whose extent cannot be read', async () => {
    const sdk = makeSdk();
    sdk.comm.getLassoRect.mockResolvedValue(refused as never);
    await pin(sdk);
    expect(sdk.file.insertElements).toHaveBeenCalledTimes(1);
    // Only the probe: a pre-select could take the user's writing with it.
    expect(sdk.comm.lassoElements).toHaveBeenCalledTimes(1);
  });

  it('keeps the extent it read when releasing the probe lasso fails', async () => {
    const sdk = makeSdk();
    sdk.comm.setLassoBoxState.mockRejectedValue(new Error('gone'));
    await pin(sdk);
    // Still placed below the content, not at the top of the page.
    expect(sdk.comm.lassoElements).toHaveBeenLastCalledWith(
      expect.objectContaining({top: 565}),
    );
  });

  it.each<[string, (sdk: Sdk) => void]>([
    ['the page has nothing to lasso', s =>
      (s.comm.lassoElements as jest.Mock).mockResolvedValue(refused)],
    ['the extent is empty', s =>
      s.comm.getLassoRect.mockResolvedValue(
        ok({left: 0, top: 0, right: 0, bottom: 0}),
      )],
  ])('pins near the top and clears the lasso when %s', async (_name, arrange) => {
    const sdk = makeSdk();
    arrange(sdk);
    await pin(sdk);
    const [, , elements] = sdk.file.insertElements.mock.calls[0] as unknown as [
      string,
      number,
      {picture: {rect: {top: number}}}[],
    ];
    expect(elements[0].picture.rect.top).toBe(77);
    expect(sdk.comm.setLassoBoxState).toHaveBeenCalledWith(2);
  });
});
