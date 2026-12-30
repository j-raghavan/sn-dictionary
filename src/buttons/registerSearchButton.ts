import {
  resolveIconUri,
  type ButtonEvent,
  type PluginManagerLike,
} from './buttonCommon';
import {localizedPluginName} from '../i18n/i18n';

// SDK button type 1 = the NOTE/DOC toolbar. The firmware lists it in the
// toolbar's Plugins menu. The system side menu takes Android apps only.
const BUTTON_TYPE_TOOLBAR = 1;
const APP_TYPES = ['NOTE', 'DOC'];

export const SEARCH_BUTTON_ID = 300;

export type RegisterSearchDeps = {
  pluginManager: PluginManagerLike;
  onPress: (event: ButtonEvent) => void;
  logger: {warn: (msg: string) => void};
  // Defaults to true. Pass false at startup; see the NOTE lasso button
  // for the full rationale.
  initiallyEnabled?: boolean;
};

export const registerSearchButton = async (
  deps: RegisterSearchDeps,
): Promise<void> => {
  const iconUri = await resolveIconUri(
    deps.pluginManager,
    deps.logger,
    'search',
  );

  await deps.pluginManager.registerButton(BUTTON_TYPE_TOOLBAR, APP_TYPES, {
    id: SEARCH_BUTTON_ID,
    // The plugin's name, not "Lookup": nothing is selected here, and the
    // Plugins menu lists this entry next to other plugins.
    name: localizedPluginName(),
    icon: iconUri,
    enable: deps.initiallyEnabled ?? true,
    // Defensive double-set across SDK versions; see
    // src/buttons/registerNoteLassoButton.ts for rationale.
    showType: 1,
    regionType: 1,
    regionWidth: 720,
    regionHeight: 540,
  });

  deps.pluginManager.registerButtonListener({
    onButtonPress: event => {
      if (event.id !== SEARCH_BUTTON_ID) {
        return;
      }
      deps.onPress(event);
    },
  });
};
