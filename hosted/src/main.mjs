import { once } from "node:events";
import { readFileSync } from "node:fs";
import { readConfig } from "./config.mjs";
import { createService } from "./server.mjs";

const config = readConfig();
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
);
const commit = readFileSync(
  new URL("../engine/version.txt", import.meta.url),
  "utf8"
).trim();
const service = createService(config, { version, engine: `docify ${commit}` });
service.server.listen(config.port, config.host);
try {
  await once(service.server, "listening");
} catch {
  await service.close();
  throw new Error("The render service could not bind its HTTP listener");
}

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await service.close();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
