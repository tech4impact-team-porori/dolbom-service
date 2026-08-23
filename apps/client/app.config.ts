import type { ExpoConfig } from "expo/config";
import { config as loadEnvironmentFile } from "dotenv";

loadEnvironmentFile({
  path: new URL("../../.env", import.meta.url),
  quiet: true,
});

const config: ExpoConfig = {
  name: "다로리",
  slug: "darori",
  version: "0.1.0",
  orientation: "portrait",
  scheme: "darori",
  userInterfaceStyle: "automatic",
  web: {
    bundler: "metro",
    output: "static",
  },
  ios: {
    // TODO_PM_CONFIRM: Confirm the organization domain before store submission.
    bundleIdentifier: "kr.co.darori.app",
  },
  android: {
    // TODO_PM_CONFIRM: Confirm the organization domain before store submission.
    package: "kr.co.darori.app",
  },
  plugins: ["expo-router", "expo-secure-store"],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
