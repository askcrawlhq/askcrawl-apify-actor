// Apify entry point. The work itself is in run.js.
import { Actor, log } from "apify";
import { run } from "./run.js";

const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

await Actor.init();
try {
  const input = (await Actor.getInput()) ?? {};
  // Kept across restarts of the same run, so a restart never submits a second job or pushes an answer twice.
  const state = await Actor.useState("ASKCRAWL_STATE", { jobId: null, pushed: [] });
  await run({
    input,
    fetch,
    sleep,
    log,
    state,
    runId: Actor.getEnv().actorRunId,
    pushData: (item) => Actor.pushData(item),
    setValue: (key, value) => Actor.setValue(key, value),
    setStatus: (message, terminal) => Actor.setStatusMessage(message, { isStatusMessageTerminal: terminal }),
  });
  await Actor.exit();
} catch (error) {
  await Actor.fail(error instanceof Error ? error.message : String(error));
}
