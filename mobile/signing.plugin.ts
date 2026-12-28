/**
 * Signs the release with the programme's own key.
 *
 * The starter project signs with a test key that everybody has. Anybody could
 * then make an update that Android accepts over the real app and that reads its
 * records. The demonstration may use the test key. The pilot build may not.
 */
import { withAppBuildGradle, type ConfigPlugin } from "expo/config-plugins";

const RELEASE = /(release \{[\s\S]*?signingConfig )signingConfigs\.debug/;

const withSigning: ConfigPlugin<{ required: boolean }> = (config, { required }) => {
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
export default withSigning;
