import { registerRootComponent } from "expo";

import { App } from "./src/App";
import { syncNow } from "./src/core";
import { defineBackground } from "./src/native";

defineBackground(syncNow);
registerRootComponent(App);
