/** The iOS build number (CFBundleVersion): SCREENTIME_BUILD_NUMBER, or the UTC time as YYYYMMDDHHmm,
 * so every App Store upload gets a higher number without a commit. */
function buildNumber() {
  const fromEnv = process.env.SCREENTIME_BUILD_NUMBER;
  if (fromEnv) {
    if (!/^\d+(\.\d+){0,2}$/.test(fromEnv)) {
      throw new Error(`SCREENTIME_BUILD_NUMBER must be digits like 202612031530, got "${fromEnv}"`);
    }
    return fromEnv;
  }
  return new Date().toISOString().slice(0, 16).replace(/\D/g, '');
}

/** SCREENTIME_SCRAWL=1 adds ScrawlKit to development builds (plugins/with-scrawl.cjs, docs/scrawl.md).
 *
 * Adds the iOS Home/Lock Screen widget (expo-widgets) when SCREENTIME_WIDGET=1. The widget needs an
 * App Group (group.tech.isolated.screentime) and its own extension bundle id
 * (tech.isolated.screentime.ExpoWidgetsTarget), each with a provisioning profile, so builds
 * signed with a profile that lacks them leave it out (the default).
 * @param {{config:Record<string,any>}} ctx */
export default ({ config }) => {
  const widget = process.env.SCREENTIME_WIDGET === '1';
  const scrawl = process.env.SCREENTIME_SCRAWL === '1';
  return {
    ...config,
    ios: { ...config.ios, buildNumber: buildNumber() },
    plugins: [
      ...(config.plugins ?? []),
      ...(widget
        ? [
            [
              'expo-widgets',
              {
                groupIdentifier: 'group.tech.isolated.screentime',
                widgets: [
                  {
                    name: 'TodayWidget',
                    displayName: 'Screen time today',
                    description: "Today's screen time and top category.",
                    ios: {
                      supportedFamilies: [
                        'systemSmall',
                        'systemMedium',
                        'accessoryRectangular',
                        'accessoryCircular',
                        'accessoryInline',
                      ],
                    },
                    // Android's widget ships with modules/screen-time (TodayWidgetProvider);
                    // expo-widgets 57 only draws a placeholder there.
                    android: null,
                  },
                ],
              },
            ],
          ]
        : []),
      ...(scrawl ? ['./plugins/with-scrawl.cjs'] : []),
    ],
  };
};
