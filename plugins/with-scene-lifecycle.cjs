// iOS 27 asserts at launch unless the app adopts the UIScene life cycle. Expo SDK 57 provides
// ExpoAppSceneDelegate, which creates the window and starts React Native per scene and forwards
// scene events to the ExpoAppDelegate, so the AppDelegate must stop creating its own window.
// Adapted from myself.md's plugin, without its debug-only Scrawl window.
const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');

const sceneDelegate = `
class SceneDelegate: ExpoAppSceneDelegate {}
`;

/** @param {import('expo/config').ExpoConfig} config */
module.exports = function withSceneLifecycle(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return mod;
  });
  return withAppDelegate(config, (mod) => {
    let source = mod.modResults.contents;
    if (source.includes('class SceneDelegate: ExpoAppSceneDelegate')) return mod;
    const declaration = 'class AppDelegate: ExpoAppDelegate {';
    const start =
      /\n#if os\(iOS\) \|\| os\(tvOS\)\n[\s\S]*?factory\.startReactNative\([\s\S]*?\)\n#endif\n/;
    if (!source.includes(declaration) || !start.test(source))
      throw new Error('Scene lifecycle requires the Expo SDK 57 Swift AppDelegate window hook.');
    source = source
      .replace(declaration, 'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {')
      .replace(start, '\n');
    mod.modResults.contents = `import UIKit\n${source}\n${sceneDelegate}`;
    return mod;
  });
};
