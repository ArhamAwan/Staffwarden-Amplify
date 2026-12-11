# Staffwarden for phones

One app for iOS and Android (Expo SDK 58, React Native 0.88). It is **a place to look**: an employee sees
their own day, week, attendance, screenshots and tasks; a manager or owner sees their team. Nothing is
tracked by the phone and nothing is approved or edited there. The timer stays in the desktop app.

## Run it

```bash
cd mobile
npm install
npx expo start            # then press i (iOS simulator), a (Android emulator), or scan the code with Expo Go
```

By default it asks `https://staffwarden.com` which company an email belongs to. To point it somewhere else
(a test server), set `EXPO_PUBLIC_SERVER` before starting, for example
`EXPO_PUBLIC_SERVER=https://staging.example.com npx expo start`.

Checks: `npx tsc --noEmit` (types) and `npx expo-doctor` (versions and config).

## Build for the stores

```bash
npm install -g eas-cli
eas login
eas init                                   # creates the project and writes its id into app.json
eas build --profile preview --platform all # an installable build for testers
eas build --profile production --platform all
eas submit --platform ios                  # and: --platform android
```

Before the first store build, decide the app id (`com.staffwarden.app` in `app.json`, for both iOS
`bundleIdentifier` and Android `package`). It cannot be changed after the first upload.

## Alerts (push)

- They need a real phone and a build made with EAS (not Expo Go on Android). `eas init` must have been run,
  and EAS asks for the Apple push key and the Firebase file the first time it builds.
- The company's server must be on web316 or newer (`POST /api/push/app`).
- What leaves the server is the headline only. Anything about pay or a person's own record goes out as
  "Something about you was updated". The full text is read from the server once the app is open.
- Optional: if "enhanced security" is turned on for the Expo project, put its access token in the server's
  environment as `EXPO_ACCESS_TOKEN`.

## Where things are

- `src/app/` screens as routes (Expo Router): `signin`, `choose` (one-time password), `intro`, `locked`,
  `(tabs)/…`, `leaderboard`, `alerts`, `me`, `person/[id]`, `shots/[id]`, `shot/[id]`.
- `src/screens/` what each screen shows. `src/ui/kit.tsx` every shared part (cards, rows, figures, the
  shift bar, switches). `src/lib/` the session, the server calls, times and dates, the kept cache, push.
- `assets/fonts/` fixed cuts of Archivo and the dot-matrix digits (same sources as the website).

## What is kept on the phone

- The session, in the phone's keychain. It ends after 30 days, after 14 days without use, or when the
  password changes; the app then asks for the password again.
- The last numbers shown (not alerts, not screenshots), for a day, so the app opens at once and still shows
  something with no connection. Signing out wipes it.
- Screenshots are held in memory only while they are on screen.
