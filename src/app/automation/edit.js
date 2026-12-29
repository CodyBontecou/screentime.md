import { useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Banner,
  Button,
  Card,
  Label,
  Screen,
  Title,
  Toggle,
  TopLink,
  color,
  s,
} from '../../ui/kit.js';
import { useEntitlement } from '../../ui/hooks.js';
import { ExportOptions, destinationProblem, inputStyle } from '../../ui/export-options.js';
import { ScheduleSection } from '../../ui/schedule-editor.js';
import { automationSentence, automationTitle } from '../../ui/automations.js';
import { disconnectMyself } from '../../../client/myselfmd.js';
import {
  addAutomation,
  automation,
  newAutomationId,
  saveScheduleState,
  settings,
  updateAutomation,
} from '../../../client/store.js';
import { runDue, setAutomationEnabled, syncBackgroundTask } from '../../../client/background.js';
import { allowNotifications } from '../../../client/notify.js';
import { copy } from '../../../client/platform.js';
import { prefs } from '../../../client/prefs.js';
import { startedState } from '../../../core/automations.js';
import { emptyScheduleState } from '../../../core/schedule.js';
import { defaultSchedule, maxAutomations } from '../../../core/settings.js';

/** @typedef {import('../../../core/settings.js').Automation} Automation */
const kinds = ['vault', 'files', 'documents', 'endpoint', 'myselfmd'];

/** A new automation's settings: Export once's data and formats, sent to `kind`, every day at
 * 6:00 once saved. @param {import('../../../core/settings.js').DestinationKind} kind
 * @returns {Automation} */
function draftFor(kind) {
  const s = settings();
  const same = s.destination.kind === kind;
  return {
    // A myself.md connection belongs to its automation, so it gets its id before Save.
    id: kind === 'myselfmd' ? newAutomationId() : '',
    name: '',
    scope: prefs().exportScope,
    include: s.include,
    devices: s.devices,
    formats: s.formats,
    destination: same
      ? s.destination
      : {
          ...s.destination,
          kind,
          folderId: null,
          folderName: '',
          subfolder: kind === 'vault' ? 'Screen Time' : s.destination.subfolder,
          account: '',
          historyFrom: null,
        },
    conflict: s.conflict,
    schedule: { ...defaultSchedule(), enabled: true },
  };
}

/** Edit an automation (`id`), or set up a new one for the destination `kind` from New
 * automation. Nothing is saved until Save. */
export default function EditAutomationScreen() {
  const params = useLocalSearchParams();
  const id = typeof params.id === 'string' ? params.id : null;
  const existing = id ? automation(id) : null;
  const kind = /** @type {import('../../../core/settings.js').DestinationKind} */ (
    kinds.includes(String(params.kind)) ? params.kind : 'documents'
  );
  const [draft, setDraft] = useState(() => existing ?? draftFor(kind));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ent = useEntitlement();
  const isNew = !existing;
  /** @param {Partial<Automation>} patch */
  const change = (patch) => setDraft((d) => ({ ...d, ...patch }));
  /** @param {Partial<Automation['schedule']>} patch */
  const changeSchedule = (patch) =>
    setDraft((d) => ({ ...d, schedule: { ...d.schedule, ...patch } }));

  const save = async () => {
    if (!ent.pro) return router.push('/paywall?from=schedule');
    const problem = destinationProblem(draft.destination, draft.formats);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      let savedId = existing?.id ?? '';
      if (existing) {
        // Leaving myself.md disconnects this automation (the days sent stay in the account).
        if (existing.destination.kind === 'myselfmd' && draft.destination.kind !== 'myselfmd')
          await disconnectMyself(existing.id);
        // Everything but on/off; turning it on or off also resets when it starts counting.
        updateAutomation(existing.id, () => ({
          ...draft,
          schedule: { ...draft.schedule, enabled: existing.schedule.enabled },
        }));
        if (draft.schedule.enabled !== existing.schedule.enabled)
          setError(await setAutomationEnabled(existing.id, draft.schedule.enabled));
      } else {
        if (settings().automations.length >= maxAutomations)
          throw new Error(`You can have up to ${maxAutomations} automations.`);
        savedId = draft.id || newAutomationId();
        addAutomation({ ...draft, id: savedId });
        // A new automation starts from now: it never backfills days from before it existed.
        saveScheduleState(
          savedId,
          draft.schedule.enabled ? startedState(Date.now()) : emptyScheduleState(),
        );
        setError(await syncBackgroundTask());
      }
      // "Also send history" starts now, in the background (runDue sends it before anything due).
      if (draft.destination.kind === 'myselfmd' && draft.destination.historyFrom)
        void runDue().catch(() => {});
      if (isNew) router.replace(`/automation/${savedId}`);
      else router.back();
      // Turning Notify on failure on asks right away; a new automation has it on from the start,
      // so ask once it is saved, without holding the screen.
      if (isNew && draft.schedule.enabled && draft.schedule.notifyOnFailure)
        void allowNotifications().catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The automation could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="screen-automation-edit" edges={['top', 'bottom']} inTabs={false}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <TopLink
          label={isNew ? 'Cancel' : 'Back'}
          chevron={!isNew}
          onPress={() => {
            // A new automation that connected but was never saved leaves no connection behind.
            if (isNew && draft.destination.account) void disconnectMyself(draft.id);
            router.back();
          }}
          testID="automation-edit-back"
        />
        <TopLink
          label={busy ? 'Saving…' : 'Save'}
          onPress={() => void save()}
          align="right"
          testID="automation-save"
        />
      </View>
      <Title>{isNew ? 'New automation' : automationTitle(draft)}</Title>
      {!!error && <Banner tone="warn">{error}</Banner>}

      <Label>Name</Label>
      <TextInput
        value={draft.name}
        onChangeText={(name) => change({ name: name.slice(0, 60) })}
        placeholder={automationTitle({ ...draft, name: '' })}
        accessibilityLabel="Name"
        style={inputStyle}
        testID="automation-name"
      />

      <ExportOptions
        value={draft}
        onChange={change}
        locked={!ent.pro}
        onPaywall={() => router.push('/paywall?from=schedule')}
        onError={setError}
        scopeHint="Needs this phone to keep syncing the folder."
        profile={{
          id: draft.id,
          name: automationTitle(draft),
          schedule: automationSentence(draft),
        }}
        offerHistory
      />

      <Label>Schedule</Label>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>
            Run automatically
          </Text>
          <Text style={s.small}>
            {draft.schedule.enabled
              ? automationSentence(draft)
              : 'Paused: runs only when you tap Run now'}
          </Text>
        </View>
        <Toggle
          value={draft.schedule.enabled}
          onChange={(enabled) => changeSchedule({ enabled })}
          label="Run automatically"
          testID="schedule-toggle"
        />
      </Card>
      {draft.schedule.enabled && (
        <ScheduleSection schedule={draft.schedule} onChange={changeSchedule} />
      )}
      <Text style={s.small}>
        {copy.backgroundOS} decides when background work runs. A missed run catches up at the next
        chance or when you open the app. Unless you include today, days are exported once they are
        complete, so late{Platform.OS === 'android' ? ' usage' : ' Screen Time'} data isn&apos;t cut
        off.
      </Text>
      <Button
        label={busy ? 'Saving…' : isNew ? 'Save automation' : 'Save'}
        onPress={() => void save()}
        disabled={busy}
        testID="automation-save-bottom"
      />
    </Screen>
  );
}
