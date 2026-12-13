import { readConfig } from "./config.mjs";

try {
  const { port, keys } = readConfig();
  const response = await fetch(`http://127.0.0.1:${port}/v1/health`, {
    headers: { Authorization: `Bearer ${keys[0]}` },
    signal: AbortSignal.timeout(2500)
  });
  if (!response.ok || !(await response.json()).ok) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
