import Constants from "expo-constants";

const extra = Constants.expoConfig?.extra ?? {};

export const DEMO = extra.variant !== "pilot";
export const API_URL = String(extra.apiUrl ?? "");
export const COGNITO = {
  poolId: String(extra.cognitoPoolId ?? ""),
  clientId: String(extra.cognitoClientId ?? ""),
};
export const VERSION = Constants.expoConfig?.version ?? "0";
