import fs from 'node:fs';
import path from 'node:path';

/**
 * Safely adds Android background-location and foreground-service permissions
 * to Capacitor's generated AndroidManifest.xml during APK builds.
 * Idempotent: running multiple times never duplicates permissions.
 */
const manifestPath = path.join(
  process.cwd(),
  'android',
  'app',
  'src',
  'main',
  'AndroidManifest.xml'
);

if (!fs.existsSync(manifestPath)) {
  console.log('[bg-tracking] AndroidManifest.xml not found, skipping.');
  process.exit(0);
}

let xml = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];

const missingTags = requiredPermissions
  .filter((perm) => !xml.includes(`android:name="${perm}"`))
  .map((perm) => `    <uses-permission android:name="${perm}" />`);

if (missingTags.length > 0) {
  const anchor = xml.indexOf('<application');
  if (anchor !== -1) {
    xml =
      xml.slice(0, anchor) +
      missingTags.join('\n') +
      '\n\n    ' +
      xml.slice(anchor).trimStart();
    fs.writeFileSync(manifestPath, xml, 'utf8');
    console.log(
      `[bg-tracking] Added ${missingTags.length} Android location/foreground permissions.`
    );
  } else {
    console.warn('[bg-tracking] <application> anchor not found in AndroidManifest.xml.');
  }
} else {
  console.log('[bg-tracking] All required Android location permissions already present.');
}
