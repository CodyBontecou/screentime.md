import { useCallback, useState } from 'react';
import { Text, TextInput } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Banner, Button, Card, Screen, Title, color, s } from '../ui/kit.js';
import { useSyncState } from '../ui/hooks.js';
import { deviceRows } from '../ui/devices.js';
import { clearDeviceCache, readOtherDevices } from '../../client/devices.js';
import { changeDevice, deviceChoices, today } from '../../client/device-list.js';
import { syncState } from '../../client/sync-state.js';
import { syncNow } from '../../client/sync.js';
import { nicknameMax } from '../../core/device-list.js';

/** One other device: give it a nickname, archive or restore it, delete its day files, or both
 * (core/device-list.js). The choice is shared with the other devices on the next sync. */
export default function DeviceScreen() {
  const params = useLocalSearchParams();
  const id = typeof params.id === 'string' ? params.id : '';
  const state = useSyncState();
  const [others, setOthers] = useState(
    /** @type {import('../../client/devices.js').OtherDevices|null} */ (null),
  );
  const [nickname, setNickname] = useState('');
  const [confirm, setConfirm] = useState(/** @type {''|'deleteFiles'|'delete'} */ (''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useFocusEffect(
    useCallback(() => {
      void readOtherDevices([today()], true)
        .then(setOthers)
        .catch(() => setOthers(null));
    }, []),
  );
  const rows = deviceRows(others, state, deviceChoices());
  const device = [...rows.active, ...rows.archived].find((d) => d.id === id) ?? null;

  /** @param {import('../../core/device-list.js').DeviceAction['type']} type @param {string} [name] */
  const act = async (type, name = '') => {
    if (!device) return;
    setBusy(true);
    setError('');
    try {
      await changeDevice(id, device.info, { type, nickname: name, today: today() });
      clearDeviceCache();
      // Share the choice now; failures show on the Sync screen.
      if (syncState().folderId) void syncNow().catch(() => {});
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
      setBusy(false);
    }
  };

  if (!device)
    return (
      <Screen testID="screen-device" edges={['top', 'bottom']}>
        <Title kicker="Devices">Device</Title>
        <Text style={s.body}>
          {others ? 'This device is no longer in the folder.' : 'Loading…'}
        </Text>
        <Button kind="outline" label="Done" testID="device-done" onPress={() => router.back()} />
      </Screen>
    );

  const archived = device.state === 'archived';
  return (
    <Screen testID="screen-device" edges={['top', 'bottom']}>
      <Title kicker={archived ? 'Archived device' : 'Devices'}>{device.label}</Title>
      {!!error && <Banner tone="warn">{error}</Banner>}

      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>Nickname</Text>
        <Text style={s.small}>
          {`Shown instead of “${device.info.name}” on all your devices, in views and exports.`}
        </Text>
        <TextInput
          value={nickname}
          onChangeText={setNickname}
          placeholder={device.nickname || device.info.name}
          maxLength={nicknameMax}
          autoCorrect={false}
          autoCapitalize="words"
          returnKeyType="done"
          onSubmitEditing={() => nickname.trim() && void act('rename', nickname)}
          accessibilityLabel="Nickname"
          testID="device-nickname"
          style={{
            height: 44,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: color.line,
            paddingHorizontal: 12,
            fontSize: 15,
            color: color.ink,
            backgroundColor: color.ground,
          }}
        />
        <Button
          label="Save nickname"
          disabled={busy || !nickname.trim()}
          testID="device-nickname-save"
          onPress={() => void act('rename', nickname)}
        />
        {!!device.nickname && (
          <Button
            kind="outline"
            label={`Use “${device.info.name}”`}
            disabled={busy}
            testID="device-nickname-clear"
            onPress={() => void act('rename', '')}
          />
        )}
      </Card>

      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
          {archived ? 'Archive' : 'Remove from your list'}
        </Text>
        <Text style={s.small}>
          {archived
            ? 'Archived: left out of Today, Trends, totals and exports. Its files are kept, so it can come back.'
            : 'Archiving leaves it out of Today, Trends, totals and exports on all your devices. Its files are kept.'}
        </Text>
        <Button
          kind="outline"
          label={archived ? 'Restore to your list' : 'Archive, keep files'}
          disabled={busy}
          testID={archived ? 'device-restore' : 'device-archive'}
          onPress={() => void act(archived ? 'restore' : 'archive')}
        />
      </Card>

      {device.files && !device.viewOnly && (
        <Card style={{ gap: 10 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>Delete files</Text>
          <Text style={s.small}>
            {archived
              ? 'Deletes its day files through today from the sync folder for every device. It then leaves the archive.'
              : 'Deletes its day files through today from the sync folder for every device. It stays in your list; if it is still in use, it syncs again from tomorrow.'}
          </Text>
          {confirm ? (
            <>
              <Banner tone="warn">
                {confirm === 'delete' || archived
                  ? 'Delete its files and remove it? This cannot be undone.'
                  : 'Delete its files? This cannot be undone.'}
              </Banner>
              <Button
                label="Delete"
                disabled={busy}
                testID="device-confirm"
                onPress={() => void act(archived ? 'delete' : confirm)}
              />
              <Button
                kind="outline"
                label="Cancel"
                disabled={busy}
                onPress={() => setConfirm('')}
              />
            </>
          ) : (
            <>
              <Button
                kind="outline"
                label={archived ? 'Delete its files' : 'Delete files, keep device'}
                disabled={busy}
                testID="device-delete-files"
                onPress={() => setConfirm('deleteFiles')}
              />
              {!archived && (
                <Button
                  kind="outline"
                  label="Delete files and device"
                  disabled={busy}
                  testID="device-delete"
                  onPress={() => setConfirm('delete')}
                />
              )}
            </>
          )}
        </Card>
      )}

      <Button kind="quiet" label="Done" testID="device-done" onPress={() => router.back()} />
    </Screen>
  );
}
