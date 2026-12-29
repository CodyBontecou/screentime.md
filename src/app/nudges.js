import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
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
import { usePrefs } from '../ui/hooks.js';
import { updatePrefs } from '../../client/prefs.js';
import { allowNotifications } from '../../client/notify.js';
import { syncBackgroundTask } from '../../client/background.js';
import { runNudges } from '../../client/nudges.js';
import { categories } from '../../core/categories.js';
import { copy } from '../../client/platform.js';
import { formatMinutes } from '../../core/summary.js';

const step = 15;

/** Weekly summary and gentle daily goals. Local notifications only; nothing leaves the phone. */
export default function NudgesScreen() {
  const p = usePrefs();
  const [note, setNote] = useState('');
  const after = async () => {
    const granted = await allowNotifications().catch(() => false);
    const warning = await syncBackgroundTask().catch(() => '');
    setNote(
      !granted
        ? 'Notifications are off for screentime.md. Turn them on in Settings to get these.'
        : warning,
    );
    void runNudges().catch(() => {});
  };
  /** @param {number|null} current @param {number} delta */
  const nextLimit = (current, delta) => {
    const v = (current ?? 60) + (current === null ? 0 : delta);
    return v < step ? null : Math.min(16 * 60, v);
  };
  /** @param {number} delta */
  const setDaily = (delta) => {
    updatePrefs({ goals: { ...p.goals, dailyMinutes: nextLimit(p.goals.dailyMinutes, delta) } });
    void after();
  };
  /** @param {string} name @param {number} delta */
  const setCategory = (name, delta) => {
    const next = nextLimit(p.goals.categories[name] ?? null, delta);
    const cats = { ...p.goals.categories };
    if (next === null) delete cats[name];
    else cats[name] = next;
    updatePrefs({ goals: { ...p.goals, categories: cats } });
    void after();
  };
  return (
    <Screen testID="screen-nudges" edges={['top', 'bottom']}>
      <Title kicker="Today">Goals & weekly summary</Title>
      <Card padded={false}>
        <Row
          first
          title="Weekly summary"
          hint="Monday morning: your daily average, the change from last week, top category and app."
          right={
            <Toggle
              value={p.weekly}
              label="Weekly summary"
              testID="nudges-weekly"
              onChange={(v) => {
                updatePrefs({ weekly: v });
                if (v) void after();
              }}
            />
          }
        />
      </Card>

      <Label>Daily goals</Label>
      <Card padded={false}>
        <Limit
          first
          title="All screen time"
          value={p.goals.dailyMinutes}
          testID="goal-total"
          onChange={setDaily}
        />
        {categories
          .filter((c) => c !== 'Other')
          .map((c) => (
            <Limit
              key={c}
              title={c}
              value={p.goals.categories[c] ?? null}
              testID={`goal-${c.replace(/[^a-z]+/gi, '-').toLowerCase()}`}
              onChange={(d) => setCategory(c, d)}
            />
          ))}
      </Card>
      {!!note && <Banner tone="warn">{note}</Banner>}
      <Text style={[s.small, { color: color.muted }]}>
        A gentle alert at 80% of a goal and once when you pass it, counted on all devices when
        another device syncs, otherwise this {copy.deviceNoun}. Alerts are checked when you open the
        app and when {copy.backgroundOS} gives the app background time, which {copy.backgroundOS}{' '}
        decides, so they can arrive late.
      </Text>
      <Button label="Done" kind="outline" testID="nudges-done" onPress={() => router.back()} />
    </Screen>
  );
}

/** @param {{title:string,value:number|null,onChange:(delta:number)=>void,first?:boolean,testID:string}} props */
function Limit({ title, value, onChange, first, testID }) {
  return (
    <Row
      first={first ?? false}
      title={title}
      testID={testID}
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {value !== null && (
            <Step
              icon="remove"
              label={`Lower the ${title} goal`}
              testID={`${testID}-remove`}
              onPress={() => onChange(-step)}
            />
          )}
          <Text
            style={[mono, { minWidth: 56, textAlign: 'center', color: color.ink }]}
            testID={`${testID}-value`}
          >
            {value === null ? 'Off' : formatMinutes(value)}
          </Text>
          <Step
            icon="add"
            label={value === null ? `Set a goal for ${title}` : `Raise the ${title} goal`}
            testID={`${testID}-add`}
            onPress={() => onChange(step)}
          />
        </View>
      }
    />
  );
}

/** @param {{icon:string,label:string,onPress:()=>void,testID?:string}} props */
function Step({ icon, label, onPress, testID }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      {...(testID ? { testID } : {})}
      style={{
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: color.faint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={/** @type {any} */ (icon)} size={16} color={color.ink} />
    </Pressable>
  );
}
