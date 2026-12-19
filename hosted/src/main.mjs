import { once } from "node:events";
import { readBuildInfo } from "./build-info.mjs";
import { readConfig } from "./config.mjs";
import { createService } from "./server.mjs";

const config = readConfig();
const service = createService(config, readBuildInfo());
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
