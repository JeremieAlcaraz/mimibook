import { Hono } from "hono";

export function createApp(): Hono {
  const app = new Hono();

  app.get("/__workspace-health", (context) =>
    context.json({
      status: "ok",
      workspace: "pdf-review-chat",
      phase: "scaffold",
    }),
  );

  return app;
}
