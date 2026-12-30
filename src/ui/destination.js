import { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Banner, Button, Card, Choice, Row, color, s } from './kit.js';
import { useSettings } from './hooks.js';
import { updateSettings } from '../../client/store.js';
import { documentsLabel, pickFolder } from '../../client/folder.js';
import { endpointToken, setEndpointToken } from '../../client/endpoint.js';
import { copy } from '../../client/platform.js';
import { validEndpoint } from '../../core/settings.js';

/** Where notes go, by name. Picking a folder kind opens the folder picker, and cancelling it
 * changes nothing. `full` (Export) adds the chosen folder's path and the server's address and
 * token; setup leaves those for later. `locked`: without Pro, your own server opens the paywall.
 * @param {{onChange?:()=>void,full?:boolean,onLocked?:(()=>void)|undefined}} props */
export function DestinationCard({ onChange, full = false, onLocked }) {
  const { destination: dest } = useSettings();
  const [error, setError] = useState('');
  /** @param {import('../../core/settings.js').DestinationKind} kind */
  const choose = async (kind) => {
    if (kind === 'endpoint' && onLocked) return onLocked();
    setError('');
    /** @type {Partial<typeof dest>} */
    let change = { kind };
    if (kind === 'documents') change = { kind, subfolder: 'Screen Time' };
    if (kind === 'vault' || kind === 'files')
      try {
        const folder = await pickFolder();
        change = {
          kind,
          folderId: folder.id,
          folderName: folder.name,
          subfolder: kind === 'vault' ? 'Screen Time' : '',
        };
      } catch (e) {
        if (e instanceof Error && !/cancel/i.test(e.message)) setError(e.message);
        return;
      }
    updateSettings((x) => ({ ...x, destination: { ...x.destination, ...change } }));
    onChange?.();
  };
  const inFolder = dest.kind === 'vault' || dest.kind === 'files';
  /** @type {[import('../../core/settings.js').DestinationKind,string][]} */
  const options = [
    ['vault', 'Obsidian'],
    ['files', copy.folderShortTitle],
    ['documents', copy.onThisPhone],
    ['endpoint', 'Your own server'],
  ];
  return (
    <>
      <Card padded={false}>
        {options.map(([kind, title], i) => (
          <Choice
            key={kind}
            first={!i}
            mark="radio"
            checked={dest.kind === kind}
            onPress={() => void choose(kind)}
            title={title}
            hint={
              full && kind === 'documents'
                ? copy.documentsPath
                : !full && dest.kind === kind && inFolder
                  ? dest.folderName
                  : ''
            }
            locked={kind === 'endpoint' && !!onLocked}
            testID={`dest-${kind}`}
          />
        ))}
        {full && inFolder && (
          <Row
            title="Folder"
            hint={destinationPath(dest)}
            right={<Button kind="quiet" label="Change" onPress={() => void choose(dest.kind)} />}
          />
        )}
      </Card>
      {full && dest.kind === 'endpoint' && <ServerCard />}
      {!!error && <Banner tone="warn">{error}</Banner>}
    </>
  );
}

/** The chosen folder and subfolder, as the export's own message names them.
 * @param {import('../../core/settings.js').Settings['destination']} dest */
export function destinationPath(dest) {
  const root = dest.kind === 'documents' ? documentsLabel() : dest.folderName || 'Choose a folder';
  return dest.subfolder ? `${root}/${dest.subfolder}` : root;
}

/** The address each day is sent to, and its token. */
function ServerCard() {
  const { destination: dest } = useSettings();
  const [token, setToken] = useState('');
  /** Typed but not stored yet: also stored when the screen closes mid-edit. */
  const typed = useRef(/** @type {string|null} */ (null));
  const store = () => {
    if (typed.current === null) return;
    const value = typed.current;
    typed.current = null;
    void setEndpointToken(value);
  };
  useEffect(() => {
    void endpointToken().then((saved) => {
      if (typed.current === null) setToken(saved ?? '');
    });
    return store;
  }, []);
  return (
    <Card style={{ gap: 8 }}>
      <TextInput
        value={dest.endpoint}
        onChangeText={(t) =>
          updateSettings((x) => ({
            ...x,
            destination: { ...x.destination, endpoint: t.trim() },
          }))
        }
        placeholder="https://example.com/ingest"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="Server URL"
        style={inputStyle}
        testID="endpoint-url"
      />
      <TextInput
        value={token}
        onChangeText={(t) => {
          typed.current = t;
          setToken(t);
        }}
        onEndEditing={store}
        placeholder="Bearer token (optional)"
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        accessibilityLabel="Bearer token"
        style={inputStyle}
        testID="endpoint-token"
      />
      {!!dest.endpoint && !validEndpoint(dest.endpoint, copy.localHttp) && (
        <Text style={[s.small, { color: color.warn }]}>{copy.endpointRule}</Text>
      )}
      <View>
        <Text style={s.small}>
          Each day is sent as one complete JSON snapshot; resending a day should replace it. The
          token is kept in the {copy.secretStore}.
        </Text>
      </View>
    </Card>
  );
}

const inputStyle = {
  height: 44,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: color.line,
  paddingHorizontal: 12,
  fontSize: 15,
  color: color.ink,
  backgroundColor: color.ground,
};
