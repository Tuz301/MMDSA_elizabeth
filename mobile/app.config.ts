/**
 * Two applications from one source.
 *
 * demo:  made-up data, one tap to enter, installs beside the pilot app.
 * pilot: real accounts. The addresses come from the build environment, and the
 *        build stops when one is missing.
 *
 * The name and the picture say nothing about health. Other people see her phone.
 */
import type { ExpoConfig } from "expo/config";

import withSigning from "./signing.plugin.ts";

const pilot = process.env.APP_VARIANT === "pilot";

function needed(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`The pilot build needs ${name}.`);
  return value;
}

const config: ExpoConfig = {
  name: pilot ? "MMDSA" : "MMDSA Demo",
  slug: "mmdsa",
  description: "MMDSA",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  android: {
    package: pilot ? "ng.mmdsa.app" : "ng.mmdsa.demo",
    // Google Play refuses a second upload with the same number.
    versionCode: Number(process.env.VERSION_CODE ?? 1),
    adaptiveIcon: {
      foregroundImage: "./assets/icon-foreground.png",
      monochromeImage: "./assets/icon-foreground.png",
      backgroundColor: "#00608a",
    },
    // No copy of the records in a Google account.
    allowBackup: false,
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION"],
    blockedPermissions: [
      "android.permission.ACCESS_BACKGROUND_LOCATION",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.VIBRATE",
      "android.permission.USE_BIOMETRIC",
      "android.permission.USE_FINGERPRINT",
      "android.permission.DETECT_SCREEN_CAPTURE",
    ],
  },
  plugins: [
    [withSigning as never, { required: pilot }],
    ["expo-sqlite", { useSQLCipher: true }],
    ["expo-secure-store", { configureAndroidBackup: false }],
    [
      "expo-location",
      {
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    "expo-background-task",
    [
      "expo-build-properties",
      {
        android: {
          usesCleartextTraffic: false,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
        },
      },
    ],
  ],
  extra: pilot
    ? {
        variant: "pilot",
        apiUrl: needed("API_URL"),
        cognitoPoolId: needed("COGNITO_USER_POOL_ID"),
        cognitoClientId: needed("COGNITO_MOBILE_CLIENT_ID"),
      }
    : { variant: "demo", apiUrl: process.env.API_URL ?? "https://mmdsa-demo.vercel.app" },
};

export default config;
