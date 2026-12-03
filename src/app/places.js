import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Badge,
  Banner,
  Button,
  Card,
  Label,
  Row,
  Screen,
  Title,
  Toggle,
  color,
  mono,
  s,
} from '../ui/kit.js';
import { copy } from '../../client/platform.js';
import { usePlaceSettings } from '../ui/hooks.js';
import { PlaceLink, SampleStrip, WheredayRow, shortDay, wheredayIcon } from '../ui/places.js';
import {
  chooseWheredayFolder,
  disconnectWhereday,
  openWhereday,
  scanFolder,
  updatePlaceSettings,
} from '../../client/places.js';
import { dateTitle } from '../../core/format.js';
import { PLACE_RULES, exportAgeDays } from '../../core/places.js';

/** Places from Whereday: set up, check the folder, and settings once connected
 * (docs/places.md). */

/** @typedef {import('../../core/places.js').FolderReport} FolderReport */

export default function PlacesScreen() {
  const ps = usePlaceSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(/** @type {FolderReport|null} */ (null));

  /** @param {()=>Promise<{report:FolderReport}>} work */
  const check = async (work) => {
    setBusy(true);
    setError('');
    try {
      setReport((await work()).report);
    } catch (e) {
      // Cancelling the picker is not an error.
      const message = e instanceof Error ? e.message : '';
      if (!/cancel/i.test(message)) setError(message || 'The folder could not be read.');
    } finally {
      setBusy(false);
    }
  };
  const choose = () => check(chooseWheredayFolder);
  const recheck = () => {
    const id = ps.folderId;
    if (id) void check(() => scanFolder(id));
  };

  // Connected: check the folder when the screen opens, so the status is current. Choosing a
  // folder checks it on its own.
  useEffect(() => {
    recheck();
  }, []);

  if (!ps.folderId)
    return (
      <Screen testID="screen-places" edges={['top', 'bottom']}>
        <Intro busy={busy} onChoose={() => void choose()} />
        {!!error && <Banner tone="warn">{error}</Banner>}
        <Button kind="quiet" label="Not now" onPress={() => router.back()} testID="places-close" />
      </Screen>
    );

  return (
    <Screen testID="screen-places" edges={['top', 'bottom']}>
      <Kicker />
      <Title>Places</Title>
      {!!error && (
        <View style={{ gap: 8 }} testID="places-folder-error">
          <Banner tone="warn">{`screentime.md can't open the Whereday folder: ${error}`}</Banner>
          <Button label="Choose the folder again" onPress={() => void choose()} disabled={busy} />
        </View>
      )}
      {busy && !report && (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <ActivityIndicator />
          <Text style={s.body}>Reading the Whereday folder…</Text>
        </Card>
      )}
      {report && (
        <Status
          report={report}
          folderName={ps.folderName}
          busy={busy}
          onChoose={() => void choose()}
          onRecheck={recheck}
        />
      )}
      {report?.state === 'ready' && <Settings />}
      <Label>Folder</Label>
      <Card padded={false}>
        <Row
          first
          title={ps.folderName || 'Whereday folder'}
          hint="screentime.md only reads it"
          right={
            <Button
              kind="quiet"
              label="Change"
              onPress={() => void choose()}
              disabled={busy}
              testID="places-change"
            />
          }
          testID="places-folder"
        />
        <Row
          title="Open Whereday"
          onPress={() => void openWhereday()}
          testID="places-open-whereday"
        />
        <Row
          title="What screentime.md reads"
          onPress={() => router.push('/places-privacy')}
          testID="places-privacy-row"
        />
      </Card>
      <Button
        kind="outline"
        label="Disconnect Whereday"
        testID="places-disconnect"
        onPress={() =>
          Alert.alert(
            'Disconnect Whereday?',
            'Places leave Today and Trends. Notes already exported keep their Place column. Whereday and its files are not touched.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Disconnect',
                style: 'destructive',
                onPress: () => {
                  disconnectWhereday();
                  setReport(null);
                },
              },
            ],
          )
        }
      />
      <Button kind="outline" label="Done" onPress={() => router.back()} testID="places-done" />
    </Screen>
  );
}

function Kicker() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Image source={wheredayIcon} style={{ width: 18, height: 18, borderRadius: 5 }} />
      <Text style={s.kicker}>Works with Whereday</Text>
    </View>
  );
}

/** Before a folder is chosen. @param {{busy:boolean,onChoose:()=>void}} props */
function Intro({ busy, onChoose }) {
  return (
    <>
      <Kicker />
      <Title>Places</Title>
      <Text style={s.body}>
        See where your screen time happens. screentime.md reads the daily files Whereday exports and
        labels each hour with a place. It never asks for your location.
      </Text>
      <Card style={{ gap: 12 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: color.ink }}>What you get</Text>
        <SampleStrip />
        <View style={{ gap: 6 }}>
          <Text style={s.small}>A place strip under your hourly trend</Text>
          <Text style={s.small}>Minutes and top apps for each place</Text>
          <Text style={s.small}>A Place column in your Markdown, JSON and CSV notes</Text>
        </View>
      </Card>
      <Label>Three steps</Label>
      <Card padded={false}>
        <Step n={1} first title="In Whereday, turn on Auto Export" hint={copy.wheredayFolderHint} />
        <Step n={2} title="Choose that folder here" hint="screentime.md only reads it" />
        <Step
          n={3}
          title="Places show up after the next export"
          hint="Earlier days fill in from files already there"
        />
      </Card>
      <Button
        label={busy ? 'Reading the folder…' : 'Choose Whereday folder'}
        icon="folder-outline"
        disabled={busy}
        onPress={onChoose}
        testID="places-choose"
      />
      <PlaceLink label="Open Auto Export in Whereday" onPress={() => void openWhereday()} icon />
      <Card style={{ gap: 10 }}>
        <Text style={s.small}>Don't have Whereday yet?</Text>
        <WheredayRow />
        <Text style={s.small}>Auto Export is part of Whereday's paid plan.</Text>
      </Card>
      <PlaceLink label="What screentime.md reads" onPress={() => router.push('/places-privacy')} />
    </>
  );
}

/** @param {{n:number,title:string,hint:string,first?:boolean}} props */
function Step({ n, title, hint, first }) {
  return (
    <View
      style={[
        { flexDirection: 'row', gap: 12, padding: 14, alignItems: 'flex-start' },
        !first && { borderTopWidth: 1, borderTopColor: color.faint },
      ]}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: color.accentSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: '600', color: color.accentInk }}>{n}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.rowTitle}>{title}</Text>
        <Text style={s.rowHint}>{hint}</Text>
      </View>
    </View>
  );
}

/** What the folder check found, and how to fix each problem.
 * @param {{report:FolderReport,folderName:string,busy:boolean,onChoose:()=>void,onRecheck:()=>void}} props */
function Status({ report, folderName, busy, onChoose, onRecheck }) {
  const [details, setDetails] = useState(false);
  const age = exportAgeDays(report.newestExport, Date.now());
  /** @param {{title:string,body:string,fix:string,action:string,steps?:string[]}} p */
  const problem = (p) => (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="alert-circle-outline" size={20} color={color.warn} />
        <Text
          style={{ fontSize: 17, fontWeight: '600', color: color.ink, flex: 1 }}
          testID="places-status-title"
        >
          {p.title}
        </Text>
      </View>
      <Text style={s.body}>{p.body}</Text>
      {!!p.steps && (
        <View style={{ gap: 4 }}>
          {p.steps.map((step, i) => (
            <Text key={step} style={s.small}>{`${i + 1}. ${step}`}</Text>
          ))}
        </View>
      )}
      <Text style={s.small}>{p.fix}</Text>
      <Button label={p.action} onPress={() => void openWhereday()} testID="places-fix" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            kind="outline"
            label="Check again"
            onPress={onRecheck}
            disabled={busy}
            testID="places-recheck"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button kind="outline" label="Another folder" onPress={onChoose} disabled={busy} />
        </View>
      </View>
    </Card>
  );
  if (report.state === 'empty')
    return (
      <>
        {problem({
          title: 'No Whereday exports here',
          body: `${folderName || 'This folder'} has ${report.unrelated} other ${report.unrelated === 1 ? 'file' : 'files'} and no Whereday files.`,
          steps: [
            'In Whereday, open Export and turn on Auto Export',
            'Set Format to JSON and Data to Visits',
            'Save to this folder, then check again',
          ],
          fix: 'Or choose the folder Whereday already exports to.',
          action: 'Open Auto Export in Whereday',
        })}
        <Card style={{ gap: 10 }}>
          <Text style={s.small}>Don't have Whereday?</Text>
          <WheredayRow />
        </Card>
      </>
    );
  if (report.state === 'wrong-format')
    return problem({
      title: `Whereday is exporting ${report.formats.join(' and ') || 'another format'}`,
      body: 'screentime.md reads Whereday’s JSON files only. Days already exported in another format stay without places; export them again as JSON to add them.',
      fix: 'In Whereday’s Auto Export, set Format to JSON. Future days will work on their own.',
      action: 'Switch Auto Export to JSON',
    });
  if (report.state === 'no-visits')
    return problem({
      title: 'These files have no visits',
      body: 'Whereday is exporting location points or outings, not visits. Places come from visits.',
      fix: 'In Whereday’s Auto Export, set Data to Visits (or All). Visits files are small, a few KB a day.',
      action: 'Set Data to Visits in Whereday',
    });
  if (report.state === 'pending')
    return (
      <Card style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ActivityIndicator />
          <Text
            style={{ fontSize: 17, fontWeight: '600', color: color.ink }}
            testID="places-status-title"
          >
            Still in iCloud
          </Text>
        </View>
        <Text style={s.body}>
          {`${report.pending} ${report.pending === 1 ? 'file is' : 'files are'} still downloading from iCloud. This phone fetches them on its own; check again in a moment.`}
        </Text>
        <Text style={s.small}>
          To keep them on this phone, long-press the folder in Files and choose Keep Downloaded.
        </Text>
        <Button label="Check again" onPress={onRecheck} disabled={busy} testID="places-recheck" />
      </Card>
    );
  return (
    <Card style={{ gap: 10 }}>
      <View
        style={{ backgroundColor: color.goodSoft, borderRadius: 12, padding: 12, gap: 4 }}
        testID="places-ready"
      >
        <Text
          style={{ fontSize: 15, fontWeight: '600', color: color.goodInk }}
          testID="places-status-title"
        >
          {`Found ${report.days.length} ${report.days.length === 1 ? 'day' : 'days'}`}
        </Text>
        {!!report.first && !!report.last && (
          <Text style={{ fontSize: 13, color: color.goodInk }}>
            {report.first === report.last
              ? dateTitle(report.first)
              : `${dateTitle(report.first)} to ${dateTitle(report.last)}`}
          </Text>
        )}
      </View>
      {report.newestExport !== null && (
        <Text style={s.small} testID="places-newest">
          {`Newest export ${shortDay(report.newestExport)}, ${new Date(report.newestExport).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}
        </Text>
      )}
      {age !== null && age >= 2 && (
        <Banner tone="warn" testID="places-stale">
          {`No new Whereday files for ${age} days. Check that Auto Export is on and saving to this folder. iOS can delay exports until Whereday is opened.`}
        </Banner>
      )}
      {report.pending > 0 && (
        <Text
          style={s.small}
        >{`${report.pending} more ${report.pending === 1 ? 'file is' : 'files are'} still downloading from iCloud.`}</Text>
      )}
      {report.skipped.length > 0 && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setDetails(!details)}
          style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}
          testID="places-skipped"
        >
          <Badge tone="warn">{`${report.skipped.length} skipped`}</Badge>
          <Text style={{ fontSize: 13, color: color.accent }}>
            {details ? 'Hide details' : 'Show details'}
          </Text>
        </Pressable>
      )}
      {details &&
        report.skipped.map((f) => (
          <View key={f.name} style={{ gap: 2 }}>
            <Text style={[s.small, mono, { color: color.ink }]} numberOfLines={1}>
              {f.name}
            </Text>
            <Text style={s.small}>{f.reason}</Text>
          </View>
        ))}
    </Card>
  );
}

/** Settings once connected. */
function Settings() {
  const ps = usePlaceSettings();
  const rules = ps.rules;
  /** @param {Partial<import('../../core/places.js').PlaceRules>} patch */
  const setRules = (patch) => updatePlaceSettings({ rules: { ...rules, ...patch } });
  return (
    <>
      <Label>Show</Label>
      <Card padded={false}>
        <Row
          first
          title="Place strip on Today"
          hint="Under the hourly trend"
          right={
            <Toggle
              value={ps.strip}
              onChange={(v) => updatePlaceSettings({ strip: v })}
              label="Place strip on Today"
              testID="places-strip-toggle"
            />
          }
        />
      </Card>
      <Label>Add a Place column to notes</Label>
      <Card padded={false}>
        {
          /** @type {const} */ (['md', 'json', 'csv']).map((f, i) => (
            <Row
              key={f}
              first={i === 0}
              title={{ md: 'Markdown', json: 'JSON', csv: 'CSV' }[f]}
              right={
                <Toggle
                  value={ps.notes[f]}
                  onChange={(v) => updatePlaceSettings({ notes: { ...ps.notes, [f]: v } })}
                  label={`Place column in ${f.toUpperCase()} notes`}
                  testID={`places-note-${f}`}
                />
              }
            />
          ))
        }
      </Card>
      <Label>Advanced</Label>
      <Card padded={false}>
        <Row
          first
          title="Label an hour after"
          hint="Minutes at one place within the hour"
          right={
            <Stepper
              value={rules.minMinutes}
              unit="min"
              min={5}
              max={55}
              step={5}
              onChange={(v) => setRules({ minMinutes: v })}
              testID="places-min"
            />
          }
        />
        <Row
          title="Gaps count as moving up to"
          hint="Longer gaps between visits are unknown"
          right={
            <Stepper
              value={rules.gapHours}
              unit="h"
              min={0}
              max={6}
              step={1}
              onChange={(v) => setRules({ gapHours: v })}
              testID="places-gap"
            />
          }
        />
        {(rules.minMinutes !== PLACE_RULES.minMinutes ||
          rules.gapHours !== PLACE_RULES.gapHours) && (
          <Row title="Reset to 20 min and 2 h" onPress={() => setRules({ ...PLACE_RULES })} />
        )}
      </Card>
    </>
  );
}

/** @param {{value:number,unit:string,min:number,max:number,step:number,onChange:(v:number)=>void,testID?:string}} props */
function Stepper({ value, unit, min, max, step, onChange, testID }) {
  /** @param {string} icon @param {number} next @param {boolean} off @param {string} label */
  const button = (icon, next, off, label) => (
    <Pressable
      onPress={() => onChange(next)}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        width: 36,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: off ? 0.3 : 1,
      }}
    >
      <Ionicons name={/** @type {any} */ (icon)} size={22} color={color.accent} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }} testID={testID}>
      {button('remove-circle-outline', value - step, value <= min, 'Less')}
      <Text style={[mono, { fontSize: 14, color: color.ink, minWidth: 52, textAlign: 'center' }]}>
        {`${value} ${unit}`}
      </Text>
      {button('add-circle-outline', value + step, value >= max, 'More')}
    </View>
  );
}
