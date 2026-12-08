// The Actor's work, without the Apify SDK, so it can be tested with a fake fetch:
// free quote → submit with your ceiling → wait → push every answer to the dataset.
// main.js passes in the real fetch, the dataset and the key-value store.
import { randomUUID } from "node:crypto";

export const API = "https://api.askcrawl.com";
// Public demo key: returns one finished job of saved real answers (one per open platform), collects nothing and charges nothing.
// Used when no key is given, so the Actor can be tried, and tested by Apify, without signing up.
export const DEMO_KEY = "ac_DEMO-public-samples-no-charge";
// The API can hold its reply up to 50 seconds (wait). Fast platforms finish within it; the rest are polled.
const HOLD_SECONDS = 30;
const MAX_RETRIES = 4;

/** An error from the AskCrawl API. Errors are never charged, except settlement_unknown. */
export class AskCrawlError extends Error {
  constructor(status, payload) {
    super(`${payload.code}: ${payload.message ?? `HTTP ${status}`}${payload.docs_url ? ` (${payload.docs_url})` : ""}`);
    this.name = "AskCrawlError";
    this.status = status;
    this.code = payload.code;
    this.retry = payload.retry;
    this.retryAfterSeconds = payload.retry_after_seconds ?? null;
  }
}

/** Dollars as integer millionths, read digit by digit (no floating point). null if it isn't an amount. */
export function micros(amount) {
  const match = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(String(amount ?? "").trim());
  return match ? Number(match[1]) * 1_000_000 + Number((match[2] ?? "").padEnd(6, "0")) : null;
}

/** Checks the input and turns it into the request body. Throws an Error whose message is meant for the user. */
export function requestOf(input) {
  const problems = [];
  const prompts = [...new Set((input.prompts ?? []).map((each) => String(each).trim()).filter(Boolean))];
  if (prompts.length === 0) problems.push("Add at least one prompt.");
  const engines = [...new Set(input.engines ?? [])];
  if (engines.length === 0) problems.push("Choose at least one AI platform.");
  if (micros(input.maxPrice) === null) problems.push('"Most you will pay" must be an amount in US dollars, such as 0.50.');
  if (problems.length) throw new Error(problems.join(" "));
  const body = { prompts, engines, samples: input.samples ?? 1 };
  if (input.country) body.country = input.country;
  if (input.tier && input.tier !== "basic") body.tier = input.tier;
  if (input.screenshot) body.screenshot = true;
  if (input.thinking) body.thinking = true;
  if (Array.isArray(input.brands) && input.brands.length) body.brands = input.brands;
  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  return { apiKey: apiKey || DEMO_KEY, demo: !apiKey, body, maxPrice: String(input.maxPrice).trim(), maxWaitMinutes: input.maxWaitMinutes ?? 60 };
}

/**
 * A small API client. Only requests that are safe to repeat are retried: reads, the free quote, and the submission,
 * which always carries the same Idempotency-Key, so it is charged at most once.
 */
export function client({ apiKey, fetch, sleep, baseUrl = API }) {
  return async function request(method, path, { body, headers = {}, query, timeoutMs = 60_000 } = {}) {
    const url = new URL(baseUrl + path);
    for (const [name, value] of Object.entries(query ?? {})) if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
    const sent = { Authorization: `Bearer ${apiKey}`, Accept: "application/json", "X-Source": "apify", ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers };
    for (let attempt = 1; ; attempt += 1) {
      let response;
      try {
        response = await fetch(url, { method, headers: sent, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        if (attempt > MAX_RETRIES) throw error;
        await sleep(2 ** attempt);
        continue;
      }
      const text = await response.text();
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { code: "http_error", message: `HTTP ${response.status}`, retry: response.status >= 500 ? "yes" : "no" };
      }
      if (response.ok) return payload;
      const failure = new AskCrawlError(response.status, payload);
      const again = failure.retry === "yes" || (failure.retry === "same_key" && "Idempotency-Key" in sent);
      if (!again || attempt > MAX_RETRIES) throw failure;
      await sleep(failure.retryAfterSeconds ?? 2 ** attempt);
    }
  };
}

/**
 * Runs one job. state ({ jobId, pushed }) is kept by the platform: after a restart the job isn't submitted again and
 * answers already in the dataset aren't pushed twice. The Idempotency-Key comes from the run ID for the same reason.
 */
export async function run({ input, fetch, sleep, log, pushData, setValue, setStatus = async () => {}, state = {}, runId, baseUrl, now = Date.now }) {
  const { apiKey, demo, body, maxPrice, maxWaitMinutes } = requestOf(input ?? {});
  const request = client({ apiKey, fetch, sleep, baseUrl });
  if (demo) log.info("No API key given, so this run uses the public demo key: it returns saved sample answers (one per platform, whatever you asked) and charges nothing. Add your own key from https://www.askcrawl.com/console/keys/ to ask your own prompts.");
  state.pushed ??= [];
  let job;

  if (!state.jobId) {
    const quote = (await request("POST", "/v1/answers/quote", { body })).data.item;
    log.info(`Quote (free): ${quote.answers} answers, at most $${quote.max_charge}.`);
    // A demo run charges nothing, so the ceiling does not apply.
    if (!demo && micros(quote.max_charge) > micros(maxPrice)) {
      throw new Error(`This run could cost up to $${quote.max_charge}, more than "Most you will pay" ($${maxPrice}). Nothing was submitted or charged. Raise the limit or ask fewer questions.`);
    }
    job = (
      await request("POST", "/v1/answers", {
        body: { ...body, wait: HOLD_SECONDS },
        headers: { "Idempotency-Key": `apify-${runId ?? randomUUID()}`, "X-Max-Price": maxPrice },
        timeoutMs: (HOLD_SECONDS + 30) * 1000,
      })
    ).data.item;
    state.jobId = job.id;
    log.info(`Submitted job ${job.id}: ${job.total} answers, up to $${job.max_charge} held. Failed answers are not charged.`);
  } else {
    log.info(`Continuing job ${state.jobId} after a restart.`);
  }

  const deadline = now() + maxWaitMinutes * 60_000;
  for (;;) {
    job = (await request("GET", `/v1/jobs/${encodeURIComponent(state.jobId)}`)).data.item;
    await setStatus(`${job.total - job.counts.pending} of ${job.total} answers ready`, false);
    if (job.counts.pending === 0) break;
    const pause = Math.max(1, job.retry_after_seconds ?? 15);
    if (now() + pause * 1000 > deadline) {
      log.warning(`Stopped waiting after ${maxWaitMinutes} min with ${job.counts.pending} answer(s) pending. Read them later with job ID ${job.id}.`);
      break;
    }
    await sleep(pause);
  }

  const seen = new Set(state.pushed);
  let cursor;
  do {
    const page = await request("GET", "/v1/answers", { query: { job_id: state.jobId, cursor } });
    for (const answer of page.data.items) {
      if (answer.status === "pending" || seen.has(answer.id)) continue;
      await pushData(answer);
      seen.add(answer.id);
      state.pushed.push(answer.id);
    }
    cursor = page.page?.next_cursor ?? undefined;
  } while (cursor);

  await setValue("OUTPUT", { job_id: job.id, status: job.status, counts: job.counts, charged: job.charged, answers_in_dataset: state.pushed.length, demo });
  const message = demo
    ? `Demo: ${state.pushed.length} saved sample answers in the dataset, nothing charged. Add your AskCrawl API key to ask your own prompts.`
    : `Done: ${state.pushed.length} answers in the dataset, $${job.charged} charged by AskCrawl.${job.counts.pending ? ` ${job.counts.pending} still pending.` : ""}`;
  await setStatus(message, true);
  log.info(message);
  return job;
}
