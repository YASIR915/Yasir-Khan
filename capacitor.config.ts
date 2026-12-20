// Standalone Offline Android APK configuration for Capacitor.
// Note: Capacitor packages are installed only when building the Android APK
// (locally or via .github/workflows/build-offline-apk.yml) so the web server stays lean.
const config = {
  appId: 'com.alharram.erp',
  appName: 'Al-Harram ERP',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
