// Release signing and version overrides for the generated android/app/build.gradle.
//
// - A `release` signingConfig with the Play upload key, read from Gradle properties
//   (-Pscreentime.uploadStoreFile=…) or the environment (SCREENTIME_UPLOAD_STORE_FILE=…):
//     screentime.uploadStoreFile      SCREENTIME_UPLOAD_STORE_FILE      keystore path
//     screentime.uploadStorePassword  SCREENTIME_UPLOAD_STORE_PASSWORD
//     screentime.uploadKeyAlias       SCREENTIME_UPLOAD_KEY_ALIAS
//     screentime.uploadKeyPassword    SCREENTIME_UPLOAD_KEY_PASSWORD
//   Release builds use it only when the store file is set, so local release builds keep the
//   debug key. A store file without the other three values fails the build.
// - versionCode / versionName from -Pscreentime.versionCode / -Pscreentime.versionName (or
//   SCREENTIME_VERSION_CODE / SCREENTIME_VERSION_NAME); app.json's values otherwise.
const { withAppBuildGradle } = require('expo/config-plugins');

const marker = '// screentime.md release signing (plugins/android-release-signing.cjs)';

const helpers = `${marker}
def screentimeSetting = { String property, String env ->
    def value = findProperty(property) ?: System.getenv(env)
    return value ? value.toString() : null
}
def screentimeUploadStoreFile = screentimeSetting('screentime.uploadStoreFile', 'SCREENTIME_UPLOAD_STORE_FILE')
def screentimeVersionCode = screentimeSetting('screentime.versionCode', 'SCREENTIME_VERSION_CODE')
def screentimeVersionName = screentimeSetting('screentime.versionName', 'SCREENTIME_VERSION_NAME')
if (screentimeVersionCode != null && !(screentimeVersionCode ==~ /[1-9][0-9]{0,9}/ && screentimeVersionCode.toLong() <= 2100000000L)) {
    throw new GradleException("screentime.versionCode must be a positive integer <= 2100000000, not '\${screentimeVersionCode}'")
}

`;

const releaseSigningConfig = `
        release {
            if (screentimeUploadStoreFile != null) {
                def uploadStorePassword = screentimeSetting('screentime.uploadStorePassword', 'SCREENTIME_UPLOAD_STORE_PASSWORD')
                def uploadKeyAlias = screentimeSetting('screentime.uploadKeyAlias', 'SCREENTIME_UPLOAD_KEY_ALIAS')
                def uploadKeyPassword = screentimeSetting('screentime.uploadKeyPassword', 'SCREENTIME_UPLOAD_KEY_PASSWORD')
                if (uploadStorePassword == null || uploadKeyAlias == null || uploadKeyPassword == null) {
                    throw new GradleException('screentime.uploadStoreFile is set: also set screentime.uploadStorePassword, screentime.uploadKeyAlias and screentime.uploadKeyPassword')
                }
                storeFile file(screentimeUploadStoreFile)
                storePassword uploadStorePassword
                keyAlias uploadKeyAlias
                keyPassword uploadKeyPassword
            }
        }`;

/** @param {string} source @param {RegExp} pattern @param {string | ((match: string, ...groups: string[]) => string)} replacement */
function replaceOnce(source, pattern, replacement) {
  if (!pattern.test(source))
    throw new Error(`android-release-signing: ${pattern} not found in app/build.gradle`);
  return source.replace(pattern, /** @type {any} */ (replacement));
}

/** @param {string} gradle */
function applyReleaseSigning(gradle) {
  if (gradle.includes(marker)) return gradle;
  let out = replaceOnce(gradle, /^android \{/m, `${helpers}android {`);
  out = replaceOnce(
    out,
    /versionCode (\d+)/,
    (_, code) =>
      `versionCode screentimeVersionCode != null ? screentimeVersionCode.toInteger() : ${code}`,
  );
  out = replaceOnce(
    out,
    /versionName ("[^"]*")/,
    (_, name) => `versionName screentimeVersionName ?: ${name}`,
  );
  // Add the release config after the debug one inside signingConfigs { … }.
  out = replaceOnce(
    out,
    /(signingConfigs \{\s*debug \{[^}]*\})/,
    (block) => `${block}${releaseSigningConfig}`,
  );
  // Inside buildTypes › release: the upload key when configured, the debug key otherwise.
  out = replaceOnce(
    out,
    /(release \{\s*(?:\/\/[^\n]*\n\s*)*)signingConfig signingConfigs\.debug/,
    (_, head) =>
      `${head}signingConfig screentimeUploadStoreFile != null ? signingConfigs.release : signingConfigs.debug`,
  );
  return out;
}

/** @param {import('expo/config').ExpoConfig} config */
module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy')
      throw new Error('android-release-signing: expected a Groovy app/build.gradle');
    mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
    return mod;
  });
};
module.exports.applyReleaseSigning = applyReleaseSigning;
