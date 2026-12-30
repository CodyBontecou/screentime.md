import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { automationStates, entitlement, history, settings, subscribe } from '../../client/store.js';
import { loadDays } from '../../client/data.js';
import { NoAccessError } from '../../client/usage.js';
import { canDemo, demoOn, loadDemoDays } from '../../client/demo.js';
import { loadCombined } from '../../client/combined.js';
import { prefs } from '../../client/prefs.js';
import { syncState } from '../../client/sync-state.js';
import { aliases } from '../../client/names.js';
import { addDays } from '../../client/data.js';
import { dateKey } from '../../core/days.js';
import { proActive } from '../../core/plans.js';
import { loadPlaces, placeSettings } from '../../client/places.js';
import { milestones } from '../../client/milestones.js';

let version = 0;
subscribe(() => {
  version++;
});
const getVersion = () => version;
/** Re-render when any stored state changes. */
function useStore() {
  return useSyncExternalStore(subscribe, getVersion);
}
export function useSettings() {
  useStore();
  return settings();
}
export function useEntitlement() {
  useStore();
  return entitlement();
}
/** Pro is active now (expiry and the offline grace period included). */
export function usePro() {
  useStore();
  return proActive(entitlement(), Date.now());
}
export function useHistory() {
  useStore();
  return history();
}
/** Every automation's run state, by id. */
export function useAutomationStates() {
  useStore();
  return automationStates();
}
export function usePrefs() {
  useStore();
  return prefs();
}
export function useSyncState() {
  useStore();
  return syncState();
}
export function usePlaceSettings() {
  useStore();
  return placeSettings();
}
/** Demo data is showing (client/demo.js). */
export function useDemo() {
  useStore();
  return demoOn();
}
/** Anonymous setup counts: whether sharing is on and what onboarding's first screen shows. */
export function useMilestoneSharing() {
  return useSyncExternalStore(milestones.subscribe, milestones.view);
}
/** This phone can't provide data, so demo may be offered. False until checked, and never while
 * real data is available. Checked again when the app returns to the foreground. */
export function useCanDemo() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () =>
      void canDemo()
        .then((v) => alive && setCan(v))
        .catch(() => {});
    check();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return can;
}
export function useAliases() {
  useStore();
  return aliases();
}

const liveMs = 60000;

/** Reload when the app returns to the foreground, and every minute while it is in front and
 * the range ends today or later (past days rarely change). Returns a cleanup function.
 * @param {() => unknown} reload @param {string} last */
function liveReload(reload, last) {
  /** @type {ReturnType<typeof setInterval>|null} */
  let timer = null;
  const start = () => {
    if (timer === null && last >= dateKey(new Date()))
      timer = setInterval(() => void reload(), liveMs);
  };
  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  if (AppState.currentState === 'active') start();
  const sub = AppState.addEventListener('change', (next) => {
    if (next === 'active') {
      void reload();
      start();
    } else stop();
  });
  return () => {
    stop();
    sub.remove();
  };
}

/** Load days from Screen Time; reloads on foreground and each minute for today. @param {string} last @param {number} count */
export function useDays(last, count) {
  const s = useSettings();
  // Which iPhone this is decides the "This iPhone" series; reload when it is chosen.
  const own = usePrefs().ownDeviceName;
  // Demo shows fictional days from client/demo.js; real days are never mixed with them.
  const demo = useDemo();
  const nameKey = JSON.stringify(useAliases());
  const [state, setState] = useState(
    /** @type {{status:'loading'|'ready'|'error',data:import('../../client/data.js').Loaded|null,error:string,access:string,demo:boolean}} */ ({
      status: 'loading',
      data: null,
      error: '',
      access: '',
      demo,
    }),
  );
  const alive = useRef(true);
  const load = useCallback(
    async (force = false) => {
      // Days read while demo was on (or off) are not shown after it flips.
      setState((p) =>
        p.demo === demo
          ? { ...p, status: p.data ? p.status : 'loading' }
          : { status: 'loading', data: null, error: '', access: '', demo },
      );
      try {
        const data = demo ? loadDemoDays(last, count) : await loadDays(last, count, force);
        if (alive.current) setState({ status: 'ready', data, error: '', access: '', demo });
      } catch (error) {
        if (alive.current)
          setState((p) => ({
            status: 'error',
            demo,
            data: p.demo === demo ? p.data : null,
            error: error instanceof Error ? error.message : 'Screen time could not be read.',
            // The OS status when access is what's missing, otherwise empty.
            access: error instanceof NoAccessError ? error.access : '',
          }));
      }
    },
    [last, count, demo],
  );
  useEffect(() => {
    alive.current = true;
    void load();
    const stop = liveReload(() => load(true), last);
    return () => {
      alive.current = false;
      stop();
    };
  }, [load, s.devices, nameKey, own]);
  return {
    status: state.demo === demo ? state.status : 'loading',
    data: state.demo === demo ? state.data : null,
    error: state.demo === demo ? state.error : '',
    access: state.demo === demo ? state.access : '',
    reload: () => load(true),
  };
}

/** All devices for `count` days ending on `last` (this phone live, others from the sync folder).
 * Does nothing when `enabled` is false. @param {string} last @param {number} count @param {boolean} enabled */
export function useCombined(last, count, enabled) {
  const p = usePrefs();
  const names = useAliases();
  const [state, setState] = useState(
    /** @type {{status:'idle'|'loading'|'ready'|'error',data:import('../../client/combined.js').CombinedLoad|null,error:string}} */ ({
      status: enabled ? 'loading' : 'idle',
      data: null,
      error: '',
    }),
  );
  const alive = useRef(true);
  const nameKey = JSON.stringify(names);
  const load = useCallback(
    async (force = false) => {
      if (!enabled) return;
      setState((x) => ({ ...x, status: x.data ? x.status : 'loading' }));
      try {
        const dates = Array.from({ length: count }, (_, i) => addDays(last, -(count - 1 - i)));
        const data = await loadCombined(dates, force);
        if (alive.current) setState({ status: 'ready', data, error: '' });
      } catch (error) {
        if (alive.current)
          setState((x) => ({
            status: 'error',
            data: x.data,
            error: error instanceof Error ? error.message : 'Devices could not be read.',
          }));
      }
    },
    // Names, the duplicate rule and which iPhone this is are read inside loadCombined; reload
    // when they change.
    [last, count, enabled, p.duplicates, nameKey, p.ownDeviceName],
  );
  useEffect(() => {
    alive.current = true;
    void load();
    const stop = liveReload(() => load(true), last);
    return () => {
      alive.current = false;
      stop();
    };
  }, [load, last]);
  return { ...state, reload: () => load(true) };
}

/** Place labels from Whereday for `count` days ending on `last` (client/places.js). Idle when
 * Whereday isn't connected. @param {string} last @param {number} count */
export function usePlaces(last, count) {
  const ps = usePlaceSettings();
  const [state, setState] = useState(
    /** @type {{status:'idle'|'loading'|'ready',data:import('../../client/places.js').LoadedPlaces|null}} */ ({
      status: ps.folderId ? 'loading' : 'idle',
      data: null,
    }),
  );
  const alive = useRef(true);
  const rules = JSON.stringify(ps.rules);
  const load = useCallback(
    async (force = false) => {
      if (!ps.folderId) {
        if (alive.current) setState({ status: 'idle', data: null });
        return;
      }
      const dates = Array.from({ length: count }, (_, i) => addDays(last, -(count - 1 - i)));
      const data = await loadPlaces(dates, force).catch((error) => ({
        connected: true,
        hours: {},
        days: [],
        newestExport: null,
        pending: 0,
        error: error instanceof Error ? error.message : 'Whereday files could not be read.',
      }));
      if (alive.current) setState({ status: 'ready', data });
    },
    // The rules change the labels; reload when they or the folder change.
    [last, count, ps.folderId, rules],
  );
  useEffect(() => {
    alive.current = true;
    void load();
    const stop = liveReload(() => load(true), last);
    return () => {
      alive.current = false;
      stop();
    };
  }, [load, last]);
  return { ...state, reload: () => load(true) };
}
