// After the user turned "Start at login" on in setup: the setting is saved (the login item itself
// is registered only once setup is done, and only in the packaged app).
process.env.LOGIN_EXPECT = 'on';
await import('./desktop-onboarding-login-check.mjs');
