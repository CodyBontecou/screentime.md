import { useState } from 'react';
import { router } from 'expo-router';
import { Banner } from './kit.js';
import { ExportOptions } from './export-options.js';
import { useEntitlement, usePrefs, useSettings } from './hooks.js';
import { updatePrefs } from '../../client/prefs.js';
import { updateSettings } from '../../client/store.js';

/** The Export tab's own choices (an export by hand, outside the automations).
 * @param {{show:'destination'|'content'}} props */
export function ExportOnceOptions({ show }) {
  const settings = useSettings();
  const p = usePrefs();
  const ent = useEntitlement();
  const [error, setError] = useState('');
  return (
    <>
      <ExportOptions
        show={show}
        value={{ ...settings, scope: p.exportScope }}
        onChange={({ scope, ...patch }) => {
          setError('');
          if (scope) updatePrefs({ exportScope: scope });
          if (Object.keys(patch).length) updateSettings((x) => ({ ...x, ...patch }));
        }}
        locked={!ent.pro}
        onPaywall={() => router.push('/paywall?from=export')}
        onError={setError}
        profile={{ id: 'once', name: 'Export once', schedule: 'By hand' }}
      />
      {!!error && <Banner tone="warn">{error}</Banner>}
    </>
  );
}
