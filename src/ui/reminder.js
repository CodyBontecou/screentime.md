import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { color } from './kit.js';
import { scheduleTrialReminder } from '../../client/notify.js';

/** The trial reminder's state, for the screens that mention it: 'ask' (notifications not asked for
 * yet), 'scheduled', 'off' (notifications are off) or 'late' (the trial ends too soon); null while
 * loading or without a trial. Notifications are asked for only by `remindMe`.
 * @param {number|null} trialEndsAt null when no trial is running */
export function useTrialReminder(trialEndsAt) {
  const [reminder, setReminder] = useState(
    /** @type {'scheduled'|'ask'|'off'|'late'|null} */ (null),
  );
  // Compared by minute: onboarding estimates the end from the current time until the store says.
  const minute = trialEndsAt === null ? null : Math.floor(trialEndsAt / 60000);
  const check = useCallback(
    async (/** @type {boolean} */ ask) => {
      if (minute === null) return;
      setReminder(
        await scheduleTrialReminder(minute * 60000, ask).catch(() => /** @type {const} */ ('off')),
      );
    },
    [minute],
  );
  useEffect(() => {
    void check(false);
  }, [check]);
  return { reminder, remindMe: () => void check(true) };
}

/** A small button at the end of a row.
 * @param {{label:string,onPress:()=>void,testID:string}} props */
export function RowButton({ label, onPress, testID }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      testID={testID}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: 10,
        backgroundColor: color.accentSoft,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontSize: 14, fontWeight: '600', color: color.accentInk }}>{label}</Text>
    </Pressable>
  );
}

/** @param {{onPress:()=>void,testID:string}} props */
export function RemindMeButton(props) {
  return <RowButton label="Remind me" {...props} />;
}
