import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Badge, Banner, Button, Card, color, mono, s } from './kit.js';
import { UsageList } from './charts.js';
import { openApp } from './overview.js';
import { formatMinutes } from '../../core/summary.js';
import { syncHealth } from '../../core/insights.js';
import { seenDevices, viewOnlyDevices } from '../../core/multi-device.js';
import { keepsDay, managedDevices } from '../../core/device-list.js';
import { unnamed } from '../../core/names.js';

/** Which devices a view shows: 'all', 'phone' (this phone, as before), or one device's key.
 * @param {{value:string,options:{key:string,label:string}[],onChange:(v:string)=>void}} props */
export function DeviceSwitcher({ value, options, onChange }) {
  return (
    <View
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
      accessibilityRole="radiogroup"
      accessibilityLabel="Devices"
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            testID={`view-${o.key}`}
            style={{
              paddingHorizontal: 12,
              minHeight: 34,
              justifyContent: 'center',
              borderRadius: 999,
              borderWidth: 1,
              borderColor: on ? color.ink : color.line,
              backgroundColor: on ? color.ink : color.card,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: on ? '#fff' : color.text2 }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Switcher options and the chosen one for a combined load. Without other devices there is
 * only this phone. @param {import('../../client/combined.js').CombinedLoad|null} data
 * @param {string} chosen @param {string} phoneLabel */
export function viewOptions(data, chosen, phoneLabel) {
  /** @type {Map<string,string>} */
  const others = new Map();
  for (const c of data?.combined ?? [])
    for (const d of c.devices) if (d.key !== data?.ownId) others.set(d.key, d.label);
  if (!others.size) return { value: 'phone', options: [] };
  const options = [
    { key: 'all', label: 'All devices' },
    ...(data?.ownAvailable === false ? [] : [{ key: 'phone', label: phoneLabel }]),
    ...[...others].map(([key, label]) => ({ key, label })),
  ];
  return { value: options.some((o) => o.key === chosen) ? chosen : 'all', options };
}

/** Freshness of each other device, keyed by device id.
 * @param {import('../../client/combined.js').CombinedLoad|null} data */
export function healthById(data) {
  const now = Date.now();
  return new Map(
    seenDevices(data?.others.latest ?? [], data?.ownId ?? null).map((d) => [
      d.device.id,
      { ...syncHealth(d.updatedAt, now), name: d.device.name },
    ]),
  );
}

/** Warnings about the sync folder: it cannot be opened, the last sync failed, another device has
 * stopped syncing. @param {{data:import('../../client/combined.js').CombinedLoad|null,lastError:string}} props */
export function SyncWarnings({ data, lastError }) {
  const folderError = data?.others.folderError ?? '';
  const stale = [...healthById(data).values()].filter((h) => h.state !== 'fresh');
  if (!folderError && !lastError && !stale.length && !data?.others.pending) return null;
  return (
    <View style={{ gap: 8 }} testID="sync-warning">
      {!!folderError && <Banner tone="warn">{`Can't open the sync folder: ${folderError}`}</Banner>}
      {!folderError && !!lastError && (
        <Banner tone="warn">{`Sync with your computer is failing: ${lastError}`}</Banner>
      )}
      {!!data?.others.pending && (
        <Banner>{`${data.others.pending} synced ${data.others.pending === 1 ? 'file is' : 'files are'} still downloading from iCloud, so other devices may be incomplete.`}</Banner>
      )}
      {stale.map((h) => (
        <Banner
          key={h.name}
          tone="warn"
        >{`${h.name} ${h.label}. Its numbers may be out of date.`}</Banner>
      ))}
      <Button
        kind="outline"
        label={folderError ? 'Choose the folder again' : 'Open Sync'}
        testID="sync-warning-open"
        onPress={() => router.push('/sync')}
      />
    </View>
  );
}

/** Per-device totals in the All devices view.
 * @param {{view:import('../../core/multi-device.js').UsageView,health:ReturnType<typeof healthById>,data:import('../../client/combined.js').CombinedLoad|null}} props */
export function DeviceTotals({ view, health, data }) {
  const byKey = new Map((data?.combined.at(-1)?.devices ?? []).map((d) => [d.key, d]));
  return (
    <Card style={{ paddingVertical: 6 }}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink, paddingVertical: 10 }}>
        Devices
      </Text>
      {view.devices.map((d, i) => {
        const h = health.get(byKey.get(d.key)?.device.id ?? '');
        const own = d.key === data?.ownId;
        return (
          <View
            key={d.key}
            testID={`device-${d.key}`}
            accessible
            accessibilityLabel={`${d.label}, ${formatMinutes(d.minutes)}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingVertical: 9,
              borderTopWidth: i ? 1 : 0,
              borderTopColor: color.faint,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontSize: 14, fontWeight: '500', color: color.ink }} numberOfLines={1}>
                {d.label}
              </Text>
              <Text style={s.small}>
                {own
                  ? 'This phone, live'
                  : d.duplicate
                    ? 'Shown, not added again (also syncs its own files)'
                    : (h?.label ?? 'Reported by Screen Time')}
              </Text>
            </View>
            {!!h && h.state !== 'fresh' && (
              <Badge tone="warn">{h.state === 'never' ? 'never' : 'stale'}</Badge>
            )}
            <Text style={[mono, { fontSize: 13, color: color.text2 }]}>
              {formatMinutes(d.minutes)}
            </Text>
          </View>
        );
      })}
      <Text style={[s.small, { paddingBottom: 10 }]}>
        Combined device time adds devices: two screens at once count twice. Websites count inside
        their computer's time.
      </Text>
    </Card>
  );
}

/** Top apps with "Name this app" for apps Screen Time reports only as a bundle ID; other apps
 * (with an identifier, so not websites) open their page unless `opens` is false.
 * @param {{title:string,items:import('../../core/multi-device.js').ViewItem[],aliases:Record<string,string>,right?:React.ReactNode,showBars?:boolean,opens?:boolean}} props */
export function AppList({ title, items, aliases, right, showBars = true, opens = true }) {
  return (
    <Card style={{ paddingVertical: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          minHeight: 44,
        }}
      >
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>{title}</Text>
        {right}
      </View>
      {items.length ? (
        <UsageList
          showBars={showBars}
          items={items.map((a) => {
            const id = a.identifier;
            const nameable = !!id && (unnamed(id, a.name) || !!aliases[id]);
            return {
              key: a.key,
              name: a.name,
              detail: id && unnamed(id, a.name) ? 'Name this app' : a.detail,
              minutes: a.minutes,
              // Apps still to name (or renamed) open the name sheet; the others open their page.
              ...(nameable && id
                ? {
                    testID: `name-${id}`,
                    onPress: () =>
                      router.push({ pathname: '/name-app', params: { id, name: a.name } }),
                  }
                : opens && id
                  ? {
                      testID: `app-row-${id}`,
                      opens: true,
                      onPress: () => openApp({ name: a.name, identifier: id }),
                    }
                  : {}),
            };
          })}
        />
      ) : (
        <Text style={[s.small, { paddingBottom: 10 }]}>No records yet.</Text>
      )}
    </Card>
  );
}

/** Minutes per category. @param {{title:string,categories:{name:string,minutes:number}[],testID?:string}} props */
export function CategoryCard({ title, categories, testID }) {
  const list = categories.filter((c) => c.minutes >= 0.5).slice(0, 8);
  if (!list.length) return null;
  return (
    <Card style={{ paddingVertical: 6 }}>
      <View testID={testID}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink, paddingVertical: 10 }}>
          {title}
        </Text>
        <UsageList items={list.map((c) => ({ key: c.name, name: c.name, minutes: c.minutes }))} />
      </View>
    </Card>
  );
}

/** The managed device list (core/device-list.js) from what the Sync screen read: devices with day
 * files, view-only phones and devices whose files were deleted, split into the list and the
 * archive. Each row keeps its newest day (null when it has none that counts) or view-only info.
 * @param {import('../../client/devices.js').OtherDevices|null} others
 * @param {{deviceId:string|null,deviceName:string}} own
 * @param {import('../../core/device-list.js').DeviceChoices} choices */
export function deviceRows(others, own, choices) {
  const seen = others?.seen ?? [];
  const latest = new Map(seen.map((d) => [d.device.id, d]));
  const viewOnly = new Map(
    viewOnlyDevices(
      others?.settings ?? [],
      seen.map((d) => d.device.id),
      { id: own.deviceId, name: own.deviceName },
    ).map((a) => [a.info.id, a]),
  );
  const list = managedDevices(
    [
      ...seen.map((d) => ({ info: d.device, files: keepsDay(choices, d.device.id, d.date) })),
      // A view-only phone writes no days; its settings file is all there is, and it stays.
      ...[...viewOnly.values()].map((a) => ({
        info: a.info,
        files: !choices[a.info.id]?.clearedBefore,
      })),
    ],
    choices,
    own.deviceId,
  );
  /** @param {import('../../core/device-list.js').ManagedDevice} m */
  const withDetail = (m) => {
    const day = latest.get(m.id) ?? null;
    return {
      ...m,
      day: day && m.files ? day : null,
      viewOnly: viewOnly.get(m.id) ?? null,
    };
  };
  return { active: list.active.map(withDetail), archived: list.archived.map(withDetail) };
}
