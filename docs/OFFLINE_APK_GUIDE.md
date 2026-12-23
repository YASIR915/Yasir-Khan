# Offline Android APK Guide — Al-Harram ERP (Capacitor)

Ye project ab **Standalone Offline Android APK** build ke liye ready hai. Complete HTML/JS/CSS (`dist/`) files **APK ke andar phone par bundle** hoti hain, aur offline caching/outbox (`IndexedDB`) pehle se enabled hai.

---

## Zaroori Tayyari (Ready Done)

- `capacitor.config.json` — App ID: `com.alharram.erp`, Name: `Al-Harram ERP`, `webDir: 'dist'`, HTTPS scheme.
- `.github/workflows/build-offline-apk.yml` — **Bina Android Studio install kiye** GitHub par direct `.apk` build karne ka workflow.
- `src/lib/serverAuthClient.ts` & `src/lib/ccvService.ts` — `resolveApiUrl()` added, jo `VITE_API_BASE_URL` set hone par `/api/*` calls ko live server par bhejta hai (aur web par relative `/api/*` pehle ki tarah hi rehta hai).
- `src/main.tsx` — Native Capacitor APK ke andar PWA Service Worker auto-skip hota hai taake double caching na ho.
- `server.ts` — Capacitor origins (`https://localhost`, `http://localhost`, `capacitor://localhost`) ke liye `/api/*` CORS allowed hai.

---

## Tareeqa 1: GitHub Actions se Direct `.apk` Download (Sabse Asaan — Bina Android Studio)

1. Is project ke changes apne GitHub repo **`alharramenterprises-ai/Yasir-Khan`** par **push/sync** karein.
2. GitHub repo kholein → upar **Actions** tab par click karein.
3. Left side se **"Build Offline Android APK (Capacitor)"** select karein.
4. **"Run workflow"** button dabayein:
   - `api_base_url`: Apna **Published public live ERP HTTPS URL** daalein (`Publish` panel se jo public `.run.app` link milta hai). **ais-pre / ais-dev preview links use na karein** — woh APK requests ko HTTP 403 par block karte hain.
   - `google_maps_api_key`: Optional (Field Tracking map ke liye).
5. Build complete hone par (~5–8 minutes), usi run ke neeche **Artifacts** section se **`AlHarram-ERP-offline-apk`** download aur unzip karein.
6. Andar **`AlHarram-ERP-offline-debug.apk`** file milegi — phone par copy karke install karein (*Install unknown apps* allow karein).

---

## Tareeqa 2: Apne PC par Android Studio + Capacitor se Build (Debug / Signed Release APK)

Requirements: **Node.js 22**, **Java 21**, **Android Studio**.

```bash
# 1. Dependencies install karein
npm install --legacy-peer-deps

# 2. Build-time Capacitor packages install karein
npm install --no-save --legacy-peer-deps @capacitor/core@7 @capacitor/cli@7 @capacitor/android@7

# 3. Offline bundle build karein (Published public live server URL ke saath)
# PowerShell (Windows):
$env:VITE_API_BASE_URL="https://<YOUR-PUBLISHED-APP-URL>.run.app"
npm run build

# macOS / Linux:
# VITE_API_BASE_URL="https://<YOUR-PUBLISHED-APP-URL>.run.app" npm run build

# 4. Android project add aur sync karein
npx cap add android
npx cap sync android

# 5. Direct Debug APK build (ya Android Studio mein open karein: npx cap open android)
cd android
./gradlew assembleDebug
```

Debug APK yahan banegi:
`android/app/build/outputs/apk/debug/app-debug.apk`

Signed Release APK ke liye Android Studio mein `Build → Generate Signed Bundle / APK → APK` use karein.

---

## Offline Usage & Login Notes

1. **First-Time Setup:** Published app mein Admin (Google Sign-In) se login karke **Team & Access** mein staff Username/Password accounts banayein. Phir APK install karne ke baad **pehli dafa internet ke saath** usi username/password se login karein taake staff verifier / dataset offline `IndexedDB` cache mein save ho jaye. Uske baad **bina internet** app open, login, order booking, aur local queue save hoti rahegi.
2. **Staff Username/Password Login:** `VITE_API_BASE_URL` **Published** public server URL par set hona zaroori hai (`ais-pre-...` / `ais-dev-...` preview URLs HTTP 403 return karte hain). Offline mein pehle se phone par cached staff login kaam karta hai.
3. **Google Sign-In Note:** Android WebView ke andar standard `signInWithPopup` Google ki `disallowed_useragent` policy ki wajah se block ho sakta hai. Field staff/bookers ke liye **Username/Password login** best hai; agar APK ke andar native Google Sign-In chahiye ho to `@capacitor-firebase/authentication` native plugin add karna hoga.
4. **Firebase Authorized Domain:** `localhost` Firebase Auth mein by default authorized hota hai; agar custom domain use karein to usay `curious-apricot-2c43l` ke **Authorized domains** mein add rakhein.
5. **Auto Sync:** Internet wapas aane par offline outbox automatically live Firestore / server ke saath sync hota hai.
