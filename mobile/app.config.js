// app.json holds the app's settings. This adds the one thing that depends on a file that may not be there yet:
// Google's settings for Android alerts (google-services.json from the Firebase project). Without it the app builds
// and runs, and says alerts are not set up yet when the switch is tapped. With it, alerts work on Android.
// On Expo's build servers the file can come from a file variable named GOOGLE_SERVICES_JSON instead.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const local = path.join(__dirname, 'google-services.json');
  const file = process.env.GOOGLE_SERVICES_JSON || (fs.existsSync(local) ? './google-services.json' : null);
  return { ...config, android: { ...config.android, ...(file ? { googleServicesFile: file } : {}) } };
};
