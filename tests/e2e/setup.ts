import { build } from "vite";

/** Built once here so that parallel tests do not build the screen at the same time. */
export default async function setup() {
  await build({ configFile: "vite.config.ts", logLevel: "warn" });
}
