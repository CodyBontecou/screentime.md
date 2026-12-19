// ScrawlKit for development builds (docs/scrawl.md). app.config.js adds this plugin only when
// SCREENTIME_SCRAWL=1, because ScrawlKit needs iOS 18 and Android API 26, above the app's minimums.
// iOS: the ScreentimeScrawl pod (plugins/scrawl/ios) is started from SceneDelegate in Debug builds.
// Android: the zero-code scrawlkit-autoinstall artifact, debug variant only, from ~/.m2
// (`./gradlew publishToMavenLocal` in ~/dev/scrawl/android).
const fs = require('node:fs');
const path = require('node:path');
const {
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withInfoPlist,
  withPodfile,
  withPodfileProperties,
  withProjectBuildGradle,
  withXcodeProject,
} = require('expo/config-plugins');

/** Setup links: `screentimescrawl://scrawl?url=…&token=…`; `screentimescrawl://scrawl?reset=1` unpairs. */
const SCHEME = 'screentimescrawl';
const IOS_TARGET = '18.0';
const ANDROID_MIN_SDK = '26';
const ARTIFACT = 'dev.kitlangton.scrawl:scrawlkit-autoinstall:0.1.0';
const MARK = '// scrawl (plugins/with-scrawl.cjs)';

/**
 * @param {string} source
 * @param {string} anchor
 * @param {string} insert
 * @param {string} file
 */
function insertAfter(source, anchor, insert, file) {
  if (source.includes(insert.trim())) return source;
  const at = source.indexOf(anchor);
  if (at < 0) throw new Error(`with-scrawl: "${anchor}" not found in ${file}`);
  return source.slice(0, at + anchor.length) + insert + source.slice(at + anchor.length);
}

/** @param {import('expo/config').ExpoConfig} config */
function withScrawlIos(config) {
  config = withPodfileProperties(config, (mod) => {
    mod.modResults['ios.deploymentTarget'] = IOS_TARGET;
    return mod;
  });
  config = withXcodeProject(config, (mod) => {
    const configurations = mod.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(configurations)) {
      const settings = entry?.buildSettings;
      if (settings?.IPHONEOS_DEPLOYMENT_TARGET) settings.IPHONEOS_DEPLOYMENT_TARGET = IOS_TARGET;
    }
    return mod;
  });
  config = withPodfile(config, (mod) => {
    const pod = path.relative(
      path.join(mod.modRequest.platformProjectRoot),
      path.join(mod.modRequest.projectRoot, 'plugins/scrawl/ios'),
    );
    mod.modResults.contents = insertAfter(
      mod.modResults.contents,
      'use_expo_modules!\n',
      `  pod 'ScreentimeScrawl', :path => '${pod}' ${MARK.replace('//', '#')}\n`,
      'Podfile',
    );
    return mod;
  });
  config = withInfoPlist(config, (mod) => {
    const plist = mod.modResults;
    plist.NSMicrophoneUsageDescription ??=
      'Record narration when you start a Scrawl development capture.';
    const ats = /** @type {Record<string, unknown>} */ (plist.NSAppTransportSecurity ?? {});
    ats.NSAllowsLocalNetworking = true;
    plist.NSAppTransportSecurity = /** @type {any} */ (ats);
    const types = plist.CFBundleURLTypes ?? [];
    if (!types.some((t) => t.CFBundleURLSchemes?.includes(SCHEME))) {
      types.push({ CFBundleURLSchemes: [SCHEME] });
    }
    plist.CFBundleURLTypes = types;
    return mod;
  });
  return withDangerousMod(config, [
    'ios',
    (mod) => {
      const file = path.join(
        mod.modRequest.platformProjectRoot,
        mod.modRequest.projectName ?? '',
        'SceneDelegate.swift',
      );
      let source = fs.readFileSync(file, 'utf8');
      if (source.includes(MARK)) return mod;
      source = insertAfter(
        source,
        'internal import Expo\n',
        'import ScreentimeScrawl\nimport UIKit\n',
        file,
      );
      source = insertAfter(
        source,
        '  // Extension point for config plugins.\n',
        `
  ${MARK}
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    super.scene(scene, willConnectTo: session, options: connectionOptions)
    ScreentimeScrawl.attach(to: window)
    connectionOptions.urlContexts.forEach { _ = ScreentimeScrawl.handle($0.url) }
  }

  override func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    let others = URLContexts.filter { !ScreentimeScrawl.handle($0.url) }
    if !others.isEmpty { super.scene(scene, openURLContexts: others) }
  }
`,
        file,
      );
      fs.writeFileSync(file, source);
      return mod;
    },
  ]);
}

/** @param {import('expo/config').ExpoConfig} config */
function withScrawlAndroid(config) {
  config = withGradleProperties(config, (mod) => {
    const items = mod.modResults.filter(
      (item) => !(item.type === 'property' && item.key === 'android.minSdkVersion'),
    );
    items.push({ type: 'property', key: 'android.minSdkVersion', value: ANDROID_MIN_SDK });
    mod.modResults = items;
    return mod;
  });
  config = withProjectBuildGradle(config, (mod) => {
    mod.modResults.contents = insertAfter(
      mod.modResults.contents,
      'allprojects {\n  repositories {\n',
      `    mavenLocal { content { includeGroup('dev.kitlangton.scrawl') } } ${MARK}\n`,
      'android/build.gradle',
    );
    return mod;
  });
  return withAppBuildGradle(config, (mod) => {
    let source = mod.modResults.contents;
    source = insertAfter(
      source,
      '    defaultConfig {\n',
      `        manifestPlaceholders += [scrawlScheme: '${SCHEME}'] ${MARK}\n`,
      'android/app/build.gradle',
    );
    source = insertAfter(
      source,
      '\ndependencies {\n',
      `    debugImplementation('${ARTIFACT}') ${MARK}\n`,
      'android/app/build.gradle',
    );
    mod.modResults.contents = source;
    return mod;
  });
}

/** @param {import('expo/config').ExpoConfig} config */
module.exports = function withScrawl(config) {
  return withScrawlAndroid(withScrawlIos(config));
};
