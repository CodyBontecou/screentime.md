// Local notifications only: drop the push entitlement expo-notifications adds, so the App ID
// does not need the Push Notifications capability.
const { withEntitlementsPlist } = require('expo/config-plugins');

/** @param {import('expo/config').ExpoConfig} config */
module.exports = function withoutPush(config) {
  return withEntitlementsPlist(config, (mod) => {
    delete mod.modResults['aps-environment'];
    return mod;
  });
};
