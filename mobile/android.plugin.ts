/**
 * Two changes of the Android project that Expo makes.
 *
 * 1. Signs the release with the programme's own key.
 *
 * The starter project signs with a test key that everybody has. Anybody could
 * then make an update that Android accepts over the real app and that reads its
 * records. The demonstration may use the test key. The pilot build may not.
 *
 * 2. Blocks screenshots in the pilot app, and hides it in the list of open apps.
 * Android has one line for this. The Expo library for it also watches for
 * screenshots, which needs a permission that this app must not ask for.
 */
import { withAppBuildGradle, withMainActivity, type ConfigPlugin } from "expo/config-plugins";

const RELEASE = /(release \{[\s\S]*?signingConfig )signingConfigs\.debug/;

export const withSigning: ConfigPlugin<{ required: boolean }> = (config, { required }) => {
  const file = process.env.ANDROID_KEYSTORE;
  if (!file) {
    if (required) throw new Error("The pilot build needs ANDROID_KEYSTORE. See docs/MOBILE.md.");
    return config;
  }
  return withAppBuildGradle(config, (gradle) => {
    let text = gradle.modResults.contents;
    if (!RELEASE.test(text)) throw new Error("The Android project has changed. Signing was not set.");
    // The passwords are read when Gradle runs. They are never written to a file.
    text = text.replace(RELEASE, "$1signingConfigs.programme").replace(
      "signingConfigs {",
      `signingConfigs {
        programme {
            storeFile file(System.getenv("ANDROID_KEYSTORE"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
        }`,
    );
    gradle.modResults.contents = text;
    return gradle;
  });
};

const CREATE = /super\.onCreate\([^)]*\)/;

export const withHiddenScreen: ConfigPlugin = (config) =>
  withMainActivity(config, (activity) => {
    const text = activity.modResults.contents;
    if (activity.modResults.language !== "kt" || !CREATE.test(text)) {
      throw new Error("The Android project has changed. Screenshots were not blocked.");
    }
    activity.modResults.contents = text.replace(
      CREATE,
      "window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)\n    $&",
    );
    return activity;
  });
