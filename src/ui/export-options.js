import { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Button, Card, Choice, Label, Row, Segmented, color, s } from './kit.js';
import { useDemo } from './hooks.js';
import { sampleMode } from '../../client/env.js';
import { syncState } from '../../client/sync.js';
import { documentsLabel, pickFolder } from '../../client/folder.js';
import { endpointToken, setEndpointToken } from '../../client/endpoint.js';
import { validEndpoint } from '../../core/settings.js';
import { copy } from '../../client/platform.js';

/** What an export writes and where: Export once's settings or an automation's.
 * @typedef {Pick<import('../../core/settings.js').Automation,'scope'|'include'|'devices'|'formats'|'destination'|'conflict'>} Options */
/** @typedef {import('../../core/settings.js').Destination} Destination */

/** Whether this phone can export every device (a sync folder, or sample data), and whether it
 * has no data of its own (a view-only phone), so it can only export every device. */
export function useScopeChoice() {
  const [sync, setSync] = useState(syncState());
  useFocusEffect(useCallback(() => setSync(syncState()), []));
  const demo = useDemo();
  const canAll = !demo && (sampleMode || !!sync.folderId);
  const viewOnly = canAll && sync.viewOnly && !sampleMode;
  return { canAll, viewOnly };
}

/** "Screen Time/…" or the endpoint, for a destination. @param {Destination} dest */
export function destinationLabel(dest) {
  if (dest.kind === 'documents') return `${documentsLabel()}/${dest.subfolder}`;
  if (dest.kind === 'endpoint') return dest.endpoint || 'Not set';
  return `${dest.folderName || 'Choose a folder'}/${dest.subfolder}`;
}

/** The destination kinds, in the order the Export tab and New automation list them. */
export const destinationKinds = /** @type {const} */ ([
  { kind: 'vault', title: 'Obsidian vault', hint: 'Pick your vault folder', testID: 'dest-vault' },
  {
    kind: 'files',
    title: copy.folderShortTitle,
    hint: copy.folderShortHint,
    testID: 'dest-files',
  },
  {
    kind: 'documents',
    title: copy.onThisPhone,
    hint: copy.documentsPath,
    testID: 'dest-documents',
  },
  {
    kind: 'endpoint',
    title: 'Your own endpoint',
    hint: 'POST one JSON record per day',
    testID: 'dest-endpoint',
  },
]);

/** A destination of `kind`, picking a folder first for the folder kinds. Null when the picker
 * is cancelled. @param {Destination} current
 * @param {import('../../core/settings.js').DestinationKind} kind @returns {Promise<Destination|null>} */
export async function chooseDestination(current, kind) {
  if ((kind === 'vault' || kind === 'files') && (current.kind !== kind || !current.folderId)) {
    try {
      const folder = await pickFolder();
      return {
        ...current,
        kind,
        folderId: folder.id,
        folderName: folder.name,
        subfolder: kind === 'vault' ? 'Screen Time' : '',
      };
    } catch (error) {
      if (error instanceof Error && /cancel/i.test(error.message)) return null;
      throw error;
    }
  }
  return { ...current, kind };
}

/** What a destination still needs before it can be written to, or ''.
 * @param {Destination} dest @param {import('../../core/settings.js').Formats} formats */
export function destinationProblem(dest, formats) {
  if ((dest.kind === 'vault' || dest.kind === 'files') && !dest.folderId)
    return 'Choose a folder first.';
  if (dest.kind === 'endpoint' && !validEndpoint(dest.endpoint, copy.localHttp))
    return copy.endpointRule;
  if (dest.kind !== 'endpoint' && !formats.md && !formats.json && !formats.csv)
    return 'Choose at least one format.';
  return '';
}

/** What to export, formats, destination, devices and the file-exists rule: the Export tab's
 * controls, shared by Export once and the automation editor. `locked` marks choices that need
 * Pro and sends `onPaywall` instead of changing them.
 * @param {{value:Options,onChange:(patch:Partial<Options>)=>void,locked:boolean,onPaywall:()=>void,onError:(message:string)=>void,scopeHint?:string}} props */
export function ExportOptions({ value, onChange, locked, onPaywall, onError, scopeHint }) {
  const { canAll, viewOnly } = useScopeChoice();
  const scope = viewOnly ? 'all' : canAll ? value.scope : 'phone';
  const dest = value.destination;
  const [token, setToken] = useState(/** @type {string|null} */ (null));
  useEffect(() => {
    if (dest.kind === 'endpoint' && token === null) void endpointToken().then(setToken);
  }, [dest.kind, token]);
  const label = destinationLabel(dest);

  /** @param {'md'|'json'|'csv'} f */
  const toggleFormat = (f) => {
    if (locked && f !== 'md') return onPaywall();
    onChange({ formats: { ...value.formats, [f]: !value.formats[f] } });
  };
  /** @param {import('../../core/settings.js').DestinationKind} kind */
  const pick = async (kind) => {
    if (locked && kind === 'endpoint') return onPaywall();
    try {
      const next = await chooseDestination(dest, kind);
      if (next) onChange({ destination: next });
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The folder could not be opened.');
    }
  };
  const changeFolder = async () => {
    try {
      const folder = await pickFolder();
      onChange({ destination: { ...dest, folderId: folder.id, folderName: folder.name } });
    } catch (error) {
      if (error instanceof Error && !/cancel/i.test(error.message)) onError(error.message);
    }
  };

  return (
    <>
      {canAll && (
        <>
          <Label>What to export</Label>
          {viewOnly ? (
            <Text style={s.small} testID="export-view-only">
              {copy.noOwnDataExport}
            </Text>
          ) : (
            <Segmented
              label="What to export"
              value={scope}
              onChange={(v) => onChange({ scope: v })}
              options={[
                { value: 'phone', label: copy.thisPhone },
                { value: 'all', label: 'All devices' },
              ]}
            />
          )}
          {scope === 'all' && (
            <Text style={s.small}>
              One note per day with every device that syncs the folder, each listed on its own.
              {scopeHint ? ` ${scopeHint}` : ''}
            </Text>
          )}
        </>
      )}

      {dest.kind !== 'endpoint' && (
        <Card padded={false}>
          <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
            <Label>Formats</Label>
          </View>
          <Choice
            first
            checked={value.formats.md}
            onPress={() => toggleFormat('md')}
            title="Markdown note"
            detail=".md"
            testID="format-md"
          />
          <Choice
            checked={value.formats.json}
            onPress={() => toggleFormat('json')}
            title="JSON"
            detail=".json"
            locked={locked}
            testID="format-json"
          />
          <Choice
            checked={value.formats.csv}
            onPress={() => toggleFormat('csv')}
            title="CSV (hourly rows)"
            detail=".csv"
            locked={locked}
            testID="format-csv"
          />
        </Card>
      )}

      <Card padded={false}>
        <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
          <Label>Destination</Label>
        </View>
        {destinationKinds.map((d, i) => (
          <Choice
            key={d.kind}
            first={i === 0}
            mark="radio"
            checked={dest.kind === d.kind}
            onPress={() => void pick(d.kind)}
            title={d.title}
            hint={
              dest.kind === d.kind && (d.kind === 'vault' || d.kind === 'files') ? label : d.hint
            }
            locked={locked && d.kind === 'endpoint'}
            testID={d.testID}
          />
        ))}
        {(dest.kind === 'vault' || dest.kind === 'files') && (
          <Row
            title="Folder"
            hint={label}
            right={<Button kind="quiet" label="Change" onPress={() => void changeFolder()} />}
          />
        )}
        {dest.kind === 'endpoint' && (
          <View style={{ padding: 14, gap: 8, borderTopWidth: 1, borderTopColor: color.faint }}>
            <TextInput
              value={dest.endpoint}
              onChangeText={(t) => onChange({ destination: { ...dest, endpoint: t.trim() } })}
              placeholder="https://example.com/ingest"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Endpoint URL"
              style={inputStyle}
              testID="endpoint-url"
            />
            <TextInput
              value={token ?? ''}
              onChangeText={setToken}
              onEndEditing={() => void setEndpointToken(token ?? '')}
              placeholder="Bearer token (optional)"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              accessibilityLabel="Bearer token"
              style={inputStyle}
            />
            {!!dest.endpoint && !validEndpoint(dest.endpoint, copy.localHttp) && (
              <Text style={[s.small, { color: color.warn }]}>{copy.endpointRule}</Text>
            )}
            <Text style={s.small}>
              Each day is sent as one complete JSON snapshot; resending a day should replace it. The
              token is kept in the {copy.secretStore}, and every endpoint uses the same one.
            </Text>
          </View>
        )}
      </Card>

      <Card padded={false}>
        <View style={{ paddingHorizontal: 14, paddingTop: 12, gap: 8, paddingBottom: 12 }}>
          <Label>Devices</Label>
          <Segmented
            label="Devices"
            value={value.devices}
            onChange={(v) => onChange({ devices: v })}
            options={[
              { value: 'main', label: 'Main device' },
              { value: 'each', label: 'Each device' },
            ]}
          />
          {dest.kind !== 'endpoint' && (
            <>
              <Label>When the file exists</Label>
              <Segmented
                label="When the file exists"
                value={value.conflict}
                onChange={(v) => onChange({ conflict: v })}
                options={[
                  { value: 'replace', label: 'Replace' },
                  { value: 'keep', label: 'Keep both' },
                  { value: 'skip', label: 'Skip' },
                ]}
              />
            </>
          )}
        </View>
      </Card>
    </>
  );
}

export const inputStyle = {
  height: 44,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: color.line,
  paddingHorizontal: 12,
  fontSize: 15,
  color: color.ink,
  backgroundColor: color.ground,
};
