/** Adds the Home/Lock Screen widget (expo-widgets) when SCREENTIME_WIDGET=1. The widget needs an
 * App Group (group.tech.isolated.screentime) and its own extension bundle id
 * (tech.isolated.screentime.ExpoWidgetsTarget), each with a provisioning profile, so builds
 * signed with a profile that lacks them leave it out (the default).
 * @param {{config:Record<string,any>}} ctx */
export default ({ config }) => {
  const widget = process.env.SCREENTIME_WIDGET === '1';
  return {
    ...config,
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
                  },
                ],
              },
            ],
          ]
        : []),
    ],
  };
};
