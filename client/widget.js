import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { demoOn } from './demo.js';
import { widgetProps } from '../core/multi-device.js';

/** iOS: the widget is built only when the app config turns it on (app.config.js,
 * SCREENTIME_WIDGET=1), because it needs an App Group and its own signed extension. The native
 * module reports whether this build has the App Group; without it this is a no-op.
 * Android: the widget ships with the Screen Time module (TodayWidgetProvider) and needs no setup. */
const folder = /** @type {{widgets?:boolean}|null} */ (
  requireOptionalNativeModule(/** @type {string} */ ('ExportFolder'))
);
const screenTime =
  /** @type {{setWidget?:(props:Record<string,string>)=>Promise<boolean>}|null} */ (
    requireOptionalNativeModule(/** @type {string} */ ('ScreenTime'))
  );
export const widgetEnabled =
  Platform.OS === 'ios'
    ? folder?.widgets === true
    : Platform.OS === 'android' && typeof screenTime?.setWidget === 'function';

/** @type {Promise<import('expo-widgets').Widget<any>|null>|null} */
let loaded = null;
function widget() {
  loaded ??= import('../widgets/TodayWidget.js')
    .then((m) => /** @type {import('expo-widgets').Widget<any>} */ (m.default))
    .catch(() => null);
  return loaded;
}

/** Write today's numbers for the Home/Lock Screen widget (iOS: the shared App Group container;
 * Android: the widget's own preferences).
 * @param {{minutes:number|null,categories:{name:string,minutes:number}[],scope:string,now:Date}} input */
export function updateWidget(input) {
  // Demo data never reaches the widget (docs/demo-mode.md).
  if (!widgetEnabled || demoOn()) return;
  const props = widgetProps(input);
  if (Platform.OS === 'android') {
    void screenTime?.setWidget?.(props).catch(() => {});
    return;
  }
  void widget()
    .then((w) => w?.updateSnapshot(props))
    .catch(() => {});
}
