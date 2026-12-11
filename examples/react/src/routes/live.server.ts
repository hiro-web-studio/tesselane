import { defineLoader } from "tesselane/server";

export const render = "server";

export const load = defineLoader(async ({
  url,
  signal,
  response,
}) => {
  await Promise.resolve();

  response.headers.set(
    "x-tesselane-loader",
    "live"
  );

  return {
    message:
      url.searchParams.get("message") ??
      "Loaded once on the server and reused for Hydration.",
    availableSlots: ["10:00", "11:00", "14:00"],
    aborted: signal.aborted,
  };
});
