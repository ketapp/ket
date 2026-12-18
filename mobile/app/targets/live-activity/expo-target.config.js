// The Live Activity's widget extension, made into an Xcode target by
// @bacons/apple-targets at prebuild: it draws the activity that follows each
// paired Mac on the Lock Screen, in the Dynamic Island, in CarPlay and on
// the Watch — see LiveActivity.swift.

/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'LiveActivity',
  bundleIdentifier: '.LiveActivity',
  // CryptoKit's HPKE, which opens what a Mac pushes.
  deploymentTarget: '17.0',
  // The app's own Keychain group, where it keeps the push key and each
  // Mac's name.
  entitlements: {
    'keychain-access-groups': config.ios.entitlements['keychain-access-groups'],
  },
});
