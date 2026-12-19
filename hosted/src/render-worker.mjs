import { parentPort, workerData } from "node:worker_threads";
import { budgetError, createRenderer } from "./renderer.mjs";

const render = createRenderer(workerData.allowRemoteImages, workerData.budget);
parentPort.on("message", async (request) => {
  try {
    const result = await render(request);
    parentPort.postMessage(result, result.bytes ? [result.bytes.buffer] : []);
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    // Engine/parser errors can include document content; a budget error holds only numbers.
    parentPort.postMessage({
      status: 422,
      error: budgetError(error) ?? "The document could not be rendered"
    });
  }
});
parentPort.postMessage("ready");
