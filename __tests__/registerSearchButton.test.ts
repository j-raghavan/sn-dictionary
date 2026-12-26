import {
  registerSearchButton,
  SEARCH_BUTTON_ID,
  type RegisterSearchDeps,
} from '../src/buttons/registerSearchButton';
import type {ButtonListener} from '../src/buttons/buttonCommon';

const setup = async (overrides: Partial<RegisterSearchDeps> = {}) => {
  let listener: ButtonListener | undefined;
  const registerButton = jest.fn(
    async (_type: number, _apps: string[], _button: object) => true,
  );
  const onPress = jest.fn();
  await registerSearchButton({
    pluginManager: {
      registerButton,
      registerButtonListener: (l: ButtonListener) => {
        listener = l;
      },
      getPluginDirPath: async () => '/data/plugins/sn-dict',
      setButtonState: async () => true,
    },
    onPress,
    logger: {warn: jest.fn()},
    ...overrides,
  });
  const [type, appTypes, button] = registerButton.mock.calls[0];
  return {
    type,
    appTypes,
    button: button as Record<string, unknown>,
    listener: listener!,
    onPress,
  };
};

describe('registerSearchButton', () => {
  test('registers a type:1 toolbar button for NOTE and DOC, named after the plugin', async () => {
    const {type, appTypes, button} = await setup();
    expect(type).toBe(1);
    expect(appTypes).toEqual(['NOTE', 'DOC']);
    expect(button).toMatchObject({
      id: SEARCH_BUTTON_ID,
      icon: 'file:///data/plugins/sn-dict/icon.png',
      enable: true,
      showType: 1,
    });
    expect(JSON.parse(button.name as string).en).toBe('Dictionary');
    expect(button.editDataTypes).toBeUndefined();
  });

  test('initiallyEnabled=false registers the button disabled', async () => {
    const {button} = await setup({initiallyEnabled: false});
    expect(button.enable).toBe(false);
  });

  test('listener ignores the lasso and selection buttons', async () => {
    const {listener, onPress} = await setup();
    listener.onButtonPress({id: 100});
    listener.onButtonPress({id: 200});
    expect(onPress).not.toHaveBeenCalled();
    listener.onButtonPress({id: SEARCH_BUTTON_ID});
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
