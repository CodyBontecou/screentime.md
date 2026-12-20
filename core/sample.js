import { record } from './record.js';

/** Store-screenshot names (`store` option): plausible apps, sites and devices instead of the
 * "Sample …" and example.* ones. The numbers stay fictional; only the labels change. */
const STORE_NAMES = /** @type {Record<string,string>} */ ({
  'Sample iPhone': 'iPhone',
  'Sample iPhone mini': 'iPhone mini',
  'Sample MacBook': 'MacBook Air',
  'Sample Editor': 'Obsidian',
  'Sample Player': 'Music',
  'com.example.editor': 'md.obsidian',
  'com.example.player': 'com.apple.Music',
  'com.example.tally': 'com.apple.mobilecal',
  'example.com': 'wikipedia.org',
  'news.example.org': 'news.ycombinator.com',
  'docs.example.dev': 'developer.apple.com',
});
/** With `store` on Android: the phone's apps as Android ones. */
const STORE_ANDROID = /** @type {Record<string,string>} */ ({
  'Sample iPhone': 'Pixel',
  Safari: 'Chrome',
  'com.apple.mobilesafari': 'com.android.chrome',
  Mail: 'Gmail',
  'com.apple.mobilemail': 'com.google.android.gm',
  'com.apple.MobileSMS': 'com.google.android.apps.messaging',
  'com.apple.Maps': 'com.google.android.apps.maps',
  'com.apple.mobilecal': 'com.google.android.calendar',
  Music: 'YouTube Music',
  'com.apple.Music': 'com.google.android.apps.youtube.music',
});
/** @param {string} name @param {boolean} [store] @param {boolean} [android] @param {boolean} [tablet] */
const label = (name, store, android, tablet) =>
  store
    ? ((android ? STORE_ANDROID[name] : undefined) ??
      (tablet && name === 'Sample iPhone' ? 'iPad' : undefined) ??
      STORE_NAMES[name] ??
      name)
    : name;

/** Fictional usage for simulators and QA, where Screen Time returns nothing. Deterministic per
 * hour so pages and re-reads agree. Records carry `fictional: true`; never mix with real data.
 * @param {import('./record.js').UsageType} type @param {number} start @param {number} end
 * @param {number} now Hours after `now` are not generated.
 * @param {{twoPhones?:boolean,store?:boolean,android?:boolean,tablet?:boolean}} [options] twoPhones: the account also has a second
 *   fictional iPhone, like two iPhones on one Apple Account (exercises "Which iPhone is this?").
 *   store: store-screenshot names (STORE_NAMES); android: with store, Android app and phone names;
 *   tablet: with store, this device is an iPad. */
export function sampleRecords(type, start, end, now, options = {}) {
  const apps =
    type === 'websites'
      ? [
          ['example.com', 'Reference'],
          ['news.example.org', 'News'],
          ['docs.example.dev', 'Reference'],
        ]
      : [
          ['com.apple.MobileSMS', 'Social', 'Messages'],
          ['com.apple.mobilesafari', 'Information & Reading', 'Safari'],
          // Screen Time sometimes reports only a bundle ID; this one exercises "Name this app".
          ['com.example.tally', 'Utilities'],
          ['md.obsidian', 'Productivity', 'Obsidian'],
          ['com.apple.mobilemail', 'Productivity', 'Mail'],
          ['com.apple.Maps', 'Travel', 'Maps'],
          ['com.apple.Music', 'Entertainment', 'Music'],
        ];
  const weight = [
    0, 0, 0, 0, 0, 0, 0, 0.2, 0.5, 0.6, 0.3, 0.4, 0.8, 0.4, 0.3, 0.5, 0.3, 0.5, 0.7, 0.9, 0.8, 1,
    0.5, 0.1,
  ];
  const hour = 3600000;
  /** @type {import('./record.js').UsageRecord[]} */
  const out = [];
  for (
    let t = Math.ceil(start / hour) * hour;
    t + hour <= Math.min(end, now) + hour && t < end;
    t += hour
  ) {
    const h = new Date(t).getHours();
    const w = weight[h] ?? 0;
    if (!w) continue;
    const seed = Math.floor(t / hour);
    apps.forEach(([sampleId = '', category = '', sampleName], i) => {
      const { store, android, tablet } = options;
      const identifier = label(label(sampleId, store), store, android);
      const displayName =
        sampleName !== undefined
          ? label(sampleName, store, android)
          : store && type !== 'websites'
            ? 'Calendar'
            : undefined;
      const mix = ((seed * 31 + i * 17) % 11) / 10;
      const minutes = Math.round(w * (type === 'websites' ? 8 : 22) * mix * (1 - i * 0.12));
      if (minutes < 1) return;
      const native = {
        identifier,
        displayName: displayName ?? identifier,
        category,
        deviceName: label('Sample iPhone', store, android, tablet),
        ...(options.twoPhones ? { deviceModel: 'iphone' } : {}),
        startMs: t,
        endMs: t + hour,
        durationMs: minutes * 60000,
        granularity: 'hourly-aggregate',
        fictional: true,
        ...(type === 'applications'
          ? { pickups: 1 + ((seed + i) % 4), notifications: (seed * 7 + i) % 6 }
          : {}),
      };
      out.push(record(type === 'sessions' ? 'sessions' : type, 'sample', native));
      // The second iPhone: fewer apps, less time, same model.
      if (options.twoPhones && i % 3 === 0)
        out.push(
          record(type === 'sessions' ? 'sessions' : type, 'sample', {
            ...native,
            deviceName: label('Sample iPhone mini', store),
            durationMs: Math.max(60000, Math.round(native.durationMs / 3 / 60000) * 60000),
          }),
        );
    });
  }
  return out;
}

/** A fictional Mac for simulators: exact app sessions and browser sites, written like the desktop
 * app writes them, so the phone's All devices view has something to show. Never mixed with real
 * folders. @param {import('./days.js').Day} day @param {number} now
 * @param {{store?:boolean}} [options] store: store-screenshot names (STORE_NAMES).
 * @returns {import('./sync.js').DeviceDay} */
export function sampleComputerDay(day, now, options = {}) {
  const store = options.store;
  const start = Date.parse(day.start);
  const minute = 60000;
  /** @type {[number,number,string,string][]} start minute of day, length, id, name */
  const apps = [
    [9 * 60 + 5, 52, 'com.example.editor', 'Sample Editor'],
    [10 * 60, 38, 'com.apple.Safari', 'Safari'],
    [11 * 60 + 10, 45, 'com.example.editor', 'Sample Editor'],
    [13 * 60 + 30, 25, 'com.apple.mail', 'Mail'],
    [14 * 60, 50, 'com.example.editor', 'Sample Editor'],
    [16 * 60, 30, 'com.apple.Safari', 'Safari'],
    [20 * 60 + 15, 40, 'com.example.player', 'Sample Player'],
  ];
  /** @type {[number,number,string][]} */
  const sites = [
    [10 * 60, 22, 'docs.example.dev'],
    [10 * 60 + 22, 16, 'news.example.org'],
    [16 * 60, 30, 'example.com'],
  ];
  /** @param {string} type @param {number} s @param {number} len @param {string} id @param {string} name */
  const rec = (type, s, len, id, name) => {
    const startMs = start + s * minute,
      endMs = Math.min(startMs + len * minute, now);
    return endMs <= startMs
      ? null
      : record(
          /** @type {'sessions'|'websites'} */ (type),
          type === 'websites' ? 'extension:safari' : 'desktop-app',
          {
            identifier: label(id, store),
            displayName: label(name, store),
            startMs,
            endMs,
            durationMs: endMs - startMs,
            granularity: type === 'websites' ? 'tab-session' : 'foreground-session',
            deviceName: label('Sample MacBook', store),
            endReason: 'switch',
            fictional: true,
          },
        );
  };
  const records = [
    ...apps.map(([s, len, id, name]) => rec('sessions', s, len, id, name)),
    ...sites.map(([s, len, id]) => rec('websites', s, len, id, id)),
  ].filter((r) => r !== null);
  const end = Date.parse(day.end);
  return {
    format: 'screentime.md.device-day.v1',
    device: {
      id: 'sample-macbook-0001',
      name: label('Sample MacBook', store),
      platform: 'macos',
      kind: 'computer',
    },
    date: day.date,
    timezone: 'UTC',
    updatedAt: new Date(Math.min(end, now) - 20 * minute).toISOString(),
    partial: now < end,
    records,
  };
}

/** A fictional Whereday visits export for one day (docs/places.md), as Whereday writes it at
 * 9 PM: visits that arrived that day, the last one still open. Sample mode writes these into a
 * folder so the Places setup and views can be tried without Whereday.
 * @param {import('./days.js').Day} day @returns {string} */
export function sampleWheredayFile(day) {
  const start = Date.parse(day.start);
  const weekday = new Date(start + 12 * 3600000).getDay();
  const at = (/** @type {number} */ h, /** @type {number} */ m) => start + (h * 60 + m) * 60000;
  /** @type {[number,number|null,string][]} */
  const stays =
    weekday === 0 || weekday === 6
      ? [
          [at(10, 40), at(13, 15), 'Dolores Park'],
          [at(13, 40), at(14, 30), 'Blue Bottle Coffee'],
          [at(14, 55), null, 'Home'],
        ]
      : [
          [at(8, 52), at(12, 58), 'Office'],
          [at(13, 6), at(13, 42), 'Blue Bottle Coffee'],
          [at(13, 50), at(17, 35), 'Office'],
          [at(18, 10), null, 'Home'],
        ];
  const iso = (/** @type {number} */ t) => new Date(t).toISOString();
  return `${JSON.stringify(
    {
      exportDate: iso(at(21, 0)),
      visits: stays.map(([a, d, name]) => ({
        arrivedAt: iso(a),
        ...(d === null ? {} : { departedAt: iso(d), durationMinutes: (d - a) / 60000 }),
        locationName: name,
        source: 'automatic',
      })),
    },
    null,
    2,
  )}\n`;
}
