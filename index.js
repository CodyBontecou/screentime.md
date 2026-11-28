// The background export task must be defined at load, before the router mounts, so a headless
// OS launch can run it.
import './client/background.js';
import 'expo-router/entry';
