# The Android app

The app is for mentor mothers. It records home visits with or without a network.
The code is in `mobile/`. It is React Native with Expo, as the proposal says.

## What the phone keeps

| Data | On the phone |
|---|---|
| Codes of families and children, appointments, tasks | Encrypted |
| A visit that is not sent, with notes and position | Encrypted, until the server has it |
| A visit that is sent | Encrypted for 60 days, with no notes and no position |
| Names, telephone numbers, addresses | Never. The app asks the server each time, and the server records each look |
| Sign-in tokens and the encryption key | In the protected key storage of Android |

- The records use SQLCipher. The app does not start if the build has no encryption.
- Four numbers open the app. After five wrong tries she must wait. After ten she
  must sign in again. Her unsent visits stay on the phone.
- The app locks after one minute in the background.
- The pilot app blocks screenshots. The demonstration permits them. A build with
  no signing key and no pilot settings can only be the demonstration.
- Android makes no backup of the app.

## How a visit reaches the server

1. The phone gives the visit an identifier and saves it.
2. The app sends it when she saves, opens the app, or gets a network. Android also
   starts the app in the background. Android selects the time.
3. The server replies for each visit. A visit that arrives two times is stored
   one time.
4. If the server refuses a visit, the app tells her why and lets her correct it.

The server decides if the position matches the house. The phone cannot.

## Differences from the proposal

- The proposal names WatermelonDB. The app uses SQLCipher with a small table. The
  phone holds some hundred records, and WatermelonDB does not encrypt them.
- The app is in English only. Hausa, Igbo and Yoruba need a translator who knows
  the programme.

## Build

GitHub builds the app. Google's build tools are not necessary on your computer.

- **Demonstration.** Each change of `mobile/` starts the workflow "Android". It
  makes `mmdsa-demo.apk`, installs the app on Android 9, 14 and 16, and uses
  it as a mentor mother does. The script is `mobile/e2e/drive.py`.
- **Pilot.** Open Actions, select "Android", select "Run workflow", and select
  "pilot". The build stops if a setting or the signing key is missing.

### Settings for the pilot build

| Kind | Name | Value |
|---|---|---|
| Variable | `PILOT_API_URL` | Address of the pilot server, with `https://` |
| Variable | `COGNITO_USER_POOL_ID` | From the AWS launch |
| Variable | `COGNITO_MOBILE_CLIENT_ID` | From the AWS launch |
| Secret | `ANDROID_KEYSTORE_BASE64` | The signing key, as base64 text |
| Secret | `ANDROID_KEYSTORE_PASSWORD` | Its password |
| Secret | `ANDROID_KEY_ALIAS` | `mmdsa` |

Make the signing key one time, on a computer of the programme:

```bash
keytool -genkeypair -v -keystore mmdsa.jks -alias mmdsa -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 mmdsa.jks
```

Keep the file and the password in two safe places. If you lose the key, no phone
can get an update. Do not put the key in the code: the repository is public.

## Give the app to mentor mothers

| Way | Use it for | Notes |
|---|---|---|
| Install the APK file | Tests, and a small pilot | Android asks for permission to install from this source |
| Managed Google Play, private app | The pilot | Only phones of the programme see it. Updates are automatic |
| Public Google Play | Not recommended | Everybody can see who made the app and what it is for |

**Google checks the maker of each app.** From January 2027 Google starts to
require, country by country, that a registered developer made each app on a phone,
also when the app comes from an APK file. The date for Nigeria is not known. A
private app in managed Google Play does not need this. Use that way for the pilot,
or register the programme as a developer before the pilot starts.

The name and the picture of the app say nothing about health. Do not change that.

## What the emulator test proves

On each Android version the script does these steps against the demonstration:

1. It records a visit with no network, stops the app, and opens it again. The
   visit is still there.
2. It reads the files of the app, as a thief can on an open phone. No family
   code, name, visit, sign-in or four numbers are readable.
3. The network returns. The visit goes without a tap, and arrives one time.
4. It closes the app with a visit that waits. Android sends the visit. The test
   moves the clock forward, because Android usually waits 30 minutes.
5. It leaves the app for a minute. The app locks, and the name is gone.
6. It checks the permissions, the log of the phone, and that nothing crashed.

## Test on a real phone before the pilot

An emulator cannot show these. Test them on the cheapest phone that the pilot uses.

1. The location, outside and beside a house.
2. One full day in a place with no network.
3. The battery at the end of that day.
4. If Android sends visits while the app is closed. Some makers stop this.
5. Sign-in with a real account and a real code by text message.
