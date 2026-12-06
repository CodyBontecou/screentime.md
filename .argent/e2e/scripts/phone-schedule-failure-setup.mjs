// Phone failure path: seed a due custom schedule (phone-schedule-seed.mjs) with a folder where
// yesterday's note goes, so that one day fails while the day before and today export. Automatic
// retry is off, so only tapping the failure notification can retry the failed day.
import { seed } from './phone-schedule-seed.mjs';

seed({ blockYesterday: true, retryFailed: false });
