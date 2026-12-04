// App Store signing for scripts/release-ios.sh. When SCREENTIME_IOS_PROFILE is set, the Release
// configuration of the app target signs manually with that App Store provisioning profile (and the
// widget extension with SCREENTIME_IOS_WIDGET_PROFILE). Without them the project keeps Expo's
// automatic signing, so development builds are unchanged. app.json lists it before app.config.js
// adds expo-widgets, and Xcode project mods run last-added first, so the widget target exists here.
const { withXcodeProject } = require('expo/config-plugins');

const TEAM = '67KC823C9A';

/** @param {import('expo/config').ExpoConfig} config */
module.exports = function withReleaseSigning(config) {
  const appId = config.ios?.bundleIdentifier;
  /** @type {Record<string, string | undefined>} */
  const profiles = {
    [String(appId)]: process.env.SCREENTIME_IOS_PROFILE,
    [`${appId}.ExpoWidgetsTarget`]: process.env.SCREENTIME_IOS_WIDGET_PROFILE,
  };
  if (!process.env.SCREENTIME_IOS_PROFILE) return config;
  return withXcodeProject(config, (mod) => {
    const configs = mod.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(configs)) {
      if (typeof entry !== 'object' || entry.name !== 'Release') continue;
      const settings = entry.buildSettings;
      const id = String(settings.PRODUCT_BUNDLE_IDENTIFIER ?? '').replace(/"/g, '');
      const profile = profiles[id];
      if (!profile) continue;
      settings.CODE_SIGN_STYLE = 'Manual';
      settings.DEVELOPMENT_TEAM = TEAM;
      settings.CODE_SIGN_IDENTITY = '"Apple Distribution"';
      settings['"CODE_SIGN_IDENTITY[sdk=iphoneos*]"'] = '"Apple Distribution"';
      settings.PROVISIONING_PROFILE_SPECIFIER = JSON.stringify(profile);
    }
    return mod;
  });
};
