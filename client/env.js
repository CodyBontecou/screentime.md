/** Fictional data for simulators and QA. Set at bundle time with EXPO_PUBLIC_SAMPLE_DATA=1. */
export const sampleMode = process.env.EXPO_PUBLIC_SAMPLE_DATA === '1';
/** Sample data with a second fictional iPhone on the account (QA for "Which iPhone is this?"). */
export const sampleTwoPhones = sampleMode && process.env.EXPO_PUBLIC_SAMPLE_TWO_IPHONES === '1';
