import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";

const REMOTE_TIMEOUT_MS = 8000;
const REMOTE_IMAGE_BYTES = 2 * 1024 * 1024;
const REMOTE_TOTAL_BYTES = 8 * 1024 * 1024;
const REMOTE_IMAGE_COUNT = 16;
const nonPublic = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3]
]) {
  nonPublic.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20]
]) {
  nonPublic.addSubnet(network, prefix, "ipv6");
}
const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address) {
  const family = isIP(address);
  return family === 4
    ? !nonPublic.check(address, "ipv4")
    : family === 6 &&
        globalIPv6.check(address, "ipv6") &&
        !nonPublic.check(address, "ipv6");
}

function publicLookup(host, options, callback) {
  // Use the vetted addresses for the connection itself. The URL still supplies the TLS hostname.
  lookup(host, { all: true }).then((addresses) => {
    if (
      !addresses.length ||
      addresses.some(({ address }) => !isPublicAddress(address))
    ) {
      callback(new Error("Image host has a non-public address"));
      return;
    }
    if (options.all) {
      callback(null, addresses);
      return;
    }
    const { address, family } = addresses[0];
    callback(null, address, family);
  }, callback);
}

function downloadImage(url, signal, limit) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.username || url.password || (isIP(host) && !isPublicAddress(host))) {
    throw new Error("Image host is blocked");
  }

  return new Promise((resolve, reject) => {
    const request = get(
      url,
      {
        signal,
        agent: false,
        autoSelectFamily: true,
        lookup: publicLookup
      },
      async (response) => {
        try {
          if (
            response.statusCode !== 200 ||
            Number(response.headers["content-length"]) > limit
          ) {
            throw new Error("Image response was refused");
          }
          const chunks = [];
          let size = 0;
          for await (const chunk of response) {
            size += chunk.length;
            if (size > limit) throw new Error("Image is too large");
            chunks.push(chunk);
          }
          resolve(Buffer.concat(chunks, size));
        } catch (error) {
          response.destroy();
          reject(error);
        }
      }
    );
    request.once("error", reject);
  });
}

export async function loadImages(sources, allowRemote) {
  const images = [];
  const warnings = new Map();
  const warn = (reason) =>
    warnings.set(reason, (warnings.get(reason) ?? 0) + 1);
  let remaining = REMOTE_TOTAL_BYTES;
  let attempts = 0;
  let remoteSignal;
  for (const src of sources) {
    if (/^data:/i.test(src)) {
      try {
        const response = await fetch(src);
        images.push([src, new Uint8Array(await response.arrayBuffer())]);
      } catch {
        warn("invalid data URI");
      }
      continue;
    }

    const url = URL.parse(src);
    if (!url) {
      warn("relative URL requires a Salesforce session");
    } else if (url.protocol !== "https:") {
      warn("only HTTPS remote images are supported");
    } else if (!allowRemote) {
      warn("remote images are disabled");
    } else if (
      attempts >= REMOTE_IMAGE_COUNT ||
      !remaining ||
      remoteSignal?.aborted
    ) {
      warn("remote image budget exceeded");
    } else {
      attempts++;
      remoteSignal ??= AbortSignal.timeout(REMOTE_TIMEOUT_MS);
      try {
        const bytes = await downloadImage(
          url,
          remoteSignal,
          Math.min(remaining, REMOTE_IMAGE_BYTES)
        );
        remaining -= bytes.length;
        images.push([src, bytes]);
      } catch {
        warn("remote image could not be loaded");
      }
    }
  }
  return {
    images,
    warnings: [...warnings].map(
      ([reason, count]) => `${count} image(s) skipped (${reason})`
    )
  };
}
