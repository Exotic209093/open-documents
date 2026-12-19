import { Worker } from "node:worker_threads";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class RenderPool {
  #slots;
  #queue = [];
  #closing = false;

  constructor(
    { workers, maxQueue, renderTimeout, allowRemoteImages, budget },
    workerUrl = new URL("./render-worker.mjs", import.meta.url)
  ) {
    this.maxQueue = maxQueue;
    this.timeout = renderTimeout;
    this.workerUrl = workerUrl;
    this.allowRemoteImages = allowRemoteImages;
    this.budget = budget;
    this.#slots = Array.from({ length: workers }, () => ({
      worker: null,
      ready: false,
      job: null,
      restart: null
    }));
    this.#slots.forEach((slot) => this.#spawn(slot));
  }

  get ready() {
    return this.#slots.some((slot) => slot.ready);
  }

  #spawn(slot) {
    const worker = new Worker(this.workerUrl, {
      workerData: {
        allowRemoteImages: this.allowRemoteImages,
        budget: this.budget
      },
      env: {}
    });
    slot.worker = worker;
    worker.on("message", (message) => {
      if (message === "ready") {
        slot.ready = true;
      } else if (slot.job) {
        this.#finish(slot.job, null, message);
      }
      this.#dispatch();
    });
    // The exit handler owns rejection and replacement for worker errors as well as normal exits.
    worker.on("error", () => {});
    worker.once("exit", () => {
      const wasReady = slot.ready;
      slot.ready = false;
      slot.worker = null;
      if (slot.job)
        this.#finish(slot.job, new HttpError(503, "Render worker exited"));
      if (!this.#closing) {
        slot.restart = setTimeout(() => this.#spawn(slot), wasReady ? 0 : 250);
      }
    });
  }

  #finish(job, error, result) {
    clearTimeout(job.timer);
    job.signal?.removeEventListener("abort", job.abort);
    if (job.slot) {
      job.slot.job = null;
    } else {
      const index = this.#queue.indexOf(job);
      if (index !== -1) this.#queue.splice(index, 1);
    }
    if (error) job.reject(error);
    else job.resolve(result);
  }

  #dispatch() {
    if (this.#closing || !this.#queue.length) return;
    for (const slot of this.#slots) {
      if (!this.#queue.length) break;
      if (slot.ready && !slot.job) {
        const job = this.#queue.shift();
        slot.job = job;
        job.slot = slot;
        slot.worker.postMessage(job.request);
        job.request = null;
      }
    }
  }

  submit(request, signal) {
    if (this.#closing || signal?.aborted) {
      return Promise.reject(new HttpError(503, "Render request cancelled"));
    }
    const hasIdleWorker = this.#slots.some((slot) => slot.ready && !slot.job);
    if (!hasIdleWorker && this.#queue.length >= this.maxQueue) {
      return Promise.reject(new HttpError(503, "Render queue is full"));
    }

    return new Promise((resolve, reject) => {
      const job = { request, signal, resolve, reject, slot: null };
      job.abort = () => {
        if (!job.slot)
          this.#finish(job, new HttpError(503, "Render request cancelled"));
      };
      job.timer = setTimeout(() => {
        const slot = job.slot;
        if (slot) {
          slot.ready = false;
          void slot.worker.terminate();
        }
        this.#finish(job, new HttpError(504, "Render timed out"));
      }, this.timeout);
      signal?.addEventListener("abort", job.abort, { once: true });
      this.#queue.push(job);
      this.#dispatch();
    });
  }

  async close() {
    this.#closing = true;
    const error = new HttpError(503, "Render service is shutting down");
    for (const job of [...this.#queue]) this.#finish(job, error);
    await Promise.all(
      this.#slots.map((slot) => {
        clearTimeout(slot.restart);
        if (slot.job) this.#finish(slot.job, error);
        return slot.worker?.terminate();
      })
    );
  }
}
