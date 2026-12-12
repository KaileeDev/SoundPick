const { withAndroidManifest } = require('@expo/config-plugins');

// Android otherwise rejects HTTP. Sync still validates public endpoints as
// HTTPS, while the LX custom-source protocol also permits public HTTP APIs.
module.exports = config => withAndroidManifest(config, config => {
  config.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
  return config;
});
