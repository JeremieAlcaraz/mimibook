import { serve } from "@hono/node-server";

import { createApp } from "./app.js";

const host = process.env.HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.PORT ?? "8766", 10);

if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) {
  throw new Error(`Invalid PORT: ${process.env.PORT ?? "8766"}`);
}

const server = serve(
  {
    fetch: createApp().fetch,
    hostname: host,
    port,
  },
  ({ port: boundPort }) => {
    console.log(`PDF Review chat workspace listening on http://${host}:${boundPort}`);
  },
);

function shutdown(signal: string): void {
  server.close((error) => {
    if (error) {
      console.error(`Failed to stop after ${signal}:`, error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
