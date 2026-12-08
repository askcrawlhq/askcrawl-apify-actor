// Offline tests: a fake fetch stands in for the AskCrawl API, so nothing is charged. Run with `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEMO_KEY, micros, requestOf, run } from "../src/run.js";

const INPUT = { apiKey: "ac_test", prompts: ["best crm", " best crm ", ""], engines: ["perplexity.api", "chatgpt.web"], samples: 2, maxPrice: "0.05" };
const job = (pending, extra = {}) => ({ id: "job_1", status: pending ? "running" : "completed", total: 4, max_charge: "0.0104", charged: pending ? "0" : "0.0084", counts: { answered: 4 - pending, no_answer: 0, refused: 0, failed: 0, pending }, retry_after_seconds: pending ? 7 : null, ...extra });
const answer = (id, status = "answered") => ({ id, job_id: "job_1", engine: "perplexity.api", prompt: "best crm", status, text: status === "answered" ? "HubSpot" : null, citations: [] });

// routes: "METHOD /path" → list of [status, payload]; the last one repeats.
function fakeApi(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    const key = `${init.method} ${url.pathname}`;
    calls.push({ key, url, headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const replies = routes[key];
    if (!replies) throw new Error(`unexpected ${key}`);
    const [status, payload] = replies.length > 1 ? replies.shift() : replies[0];
    return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, calls };
}

function harness(routes, extra = {}) {
  const api = fakeApi(routes);
  const pushed = [];
  const stored = {};
  const slept = [];
  const logs = [];
  const log = { info: (text) => logs.push(text), warning: (text) => logs.push(`WARN ${text}`) };
  const go = () =>
    run({ input: INPUT, fetch: api.fetch, sleep: async (seconds) => slept.push(seconds), log, pushData: async (item) => pushed.push(item), setValue: async (key, value) => (stored[key] = value), runId: "RUN1", ...extra });
  return { api, pushed, stored, slept, logs, go };
}

test("quote, submit with the ceiling, wait, then push every finished answer", async () => {
  const t = harness({
    "POST /v1/answers/quote": [[200, { code: "ok", data: { item: { answers: 4, max_charge: "0.0104", currency: "USD", engines: [] } } }]],
    "POST /v1/answers": [[202, { code: "ok", data: { item: job(4) } }]],
    "GET /v1/jobs/job_1": [[200, { code: "ok", data: { item: job(2) } }], [200, { code: "ok", data: { item: job(0) } }]],
    "GET /v1/answers": [
      [200, { code: "ok", data: { items: [answer("a1"), answer("a2", "failed")] }, page: { next_cursor: "c2" } }],
      [200, { code: "ok", data: { items: [answer("a3"), answer("a4", "no_answer")] }, page: { next_cursor: null } }],
    ],
  });
  await t.go();
  const submit = t.api.calls.find((each) => each.key === "POST /v1/answers");
  assert.deepEqual(submit.body, { prompts: ["best crm"], engines: ["perplexity.api", "chatgpt.web"], samples: 2, wait: 30 });
  assert.equal(submit.headers["Idempotency-Key"], "apify-RUN1");
  assert.equal(submit.headers["X-Max-Price"], "0.05");
  assert.equal(submit.headers["X-Source"], "apify");
  assert.equal(submit.headers.Authorization, "Bearer ac_test");
  assert.deepEqual(t.api.calls.find((each) => each.key === "POST /v1/answers/quote").body, { prompts: ["best crm"], engines: ["perplexity.api", "chatgpt.web"], samples: 2 });
  assert.deepEqual(t.slept, [7]);
  // Failed answers are records too: they go into the dataset, marked failed.
  assert.deepEqual(t.pushed.map((each) => [each.id, each.status]), [["a1", "answered"], ["a2", "failed"], ["a3", "answered"], ["a4", "no_answer"]]);
  assert.equal(t.api.calls.filter((each) => each.key === "GET /v1/answers")[1].url.searchParams.get("cursor"), "c2");
  assert.deepEqual(t.stored.OUTPUT, { job_id: "job_1", status: "completed", counts: job(0).counts, charged: "0.0084", answers_in_dataset: 4, demo: false });
  assert.match(t.logs[0], /Quote \(free\): 4 answers, at most \$0\.0104/);
});

test("a quote above the ceiling submits nothing", async () => {
  const t = harness({ "POST /v1/answers/quote": [[200, { code: "ok", data: { item: { answers: 400, max_charge: "1.25", currency: "USD", engines: [] } } }]] });
  await assert.rejects(t.go(), /could cost up to \$1\.25, more than "Most you will pay" \(\$0\.05\)\. Nothing was submitted or charged/);
  assert.deepEqual(t.api.calls.map((each) => each.key), ["POST /v1/answers/quote"]);
});

test("after a restart the same job continues and answers already pushed are skipped", async () => {
  const state = { jobId: "job_1", pushed: ["a1"] };
  const t = harness(
    {
      "GET /v1/jobs/job_1": [[200, { code: "ok", data: { item: job(0) } }]],
      "GET /v1/answers": [[200, { code: "ok", data: { items: [answer("a1"), answer("a2")] }, page: { next_cursor: null } }]],
    },
    { state },
  );
  await t.go();
  assert.ok(!t.api.calls.some((each) => each.key.startsWith("POST")));
  assert.deepEqual(t.pushed.map((each) => each.id), ["a2"]);
  assert.deepEqual(state.pushed, ["a1", "a2"]);
});

test("stops waiting at the limit and pushes what is finished", async () => {
  let clock = 0;
  const t = harness(
    {
      "GET /v1/jobs/job_1": [[200, { code: "ok", data: { item: job(1, { retry_after_seconds: 40 }) } }]],
      "GET /v1/answers": [[200, { code: "ok", data: { items: [answer("a1"), answer("a2", "pending")] }, page: { next_cursor: null } }]],
    },
    { state: { jobId: "job_1" }, now: () => clock, sleep: async (seconds) => (clock += seconds * 1000), input: { ...INPUT, maxWaitMinutes: 1 } },
  );
  await t.go();
  assert.equal(clock, 40_000);
  assert.deepEqual(t.pushed.map((each) => each.id), ["a1"]);
  assert.ok(t.logs.some((line) => /^WARN Stopped waiting after 1 min with 1 answer\(s\) pending/.test(line)), t.logs.join("\n"));
  assert.equal(t.stored.OUTPUT.counts.pending, 1);
});

test("retries only what is safe: reads, and the submission with its fixed key", async () => {
  const t = harness({
    "POST /v1/answers/quote": [[200, { code: "ok", data: { item: { answers: 4, max_charge: "0.0104", currency: "USD", engines: [] } } }]],
    "POST /v1/answers": [[500, { code: "settlement_unknown", message: "send again with the same key", retry: "same_key", charged: null }], [202, { code: "ok", data: { item: job(0) } }]],
    "GET /v1/jobs/job_1": [[503, { code: "overloaded", retry: "yes", retry_after_seconds: 3 }], [200, { code: "ok", data: { item: job(0) } }]],
    "GET /v1/answers": [[200, { code: "ok", data: { items: [] }, page: { next_cursor: null } }]],
  });
  await t.go();
  const submits = t.api.calls.filter((each) => each.key === "POST /v1/answers");
  assert.equal(submits.length, 2);
  assert.equal(submits[0].headers["Idempotency-Key"], submits[1].headers["Idempotency-Key"]);
  assert.ok(t.slept.includes(3));
});

test("API errors reach the user with their code; nothing is retried that could charge twice", async () => {
  const t = harness({
    "POST /v1/answers/quote": [[200, { code: "ok", data: { item: { answers: 4, max_charge: "0.0104", currency: "USD", engines: [] } } }]],
    "POST /v1/answers": [[402, { code: "insufficient_balance", message: "Top up at https://www.askcrawl.com/console/billing/", retry: "no", charged: false }]],
  });
  await assert.rejects(t.go(), /insufficient_balance: Top up/);
  assert.equal(t.api.calls.filter((each) => each.key === "POST /v1/answers").length, 1);
});

test("input problems are explained before any request", () => {
  assert.throws(() => requestOf({}), /at least one prompt.*at least one AI platform.*Most you will pay/);
  assert.throws(() => requestOf({ ...INPUT, maxPrice: "1,5" }), /Most you will pay/);
  const { body } = requestOf({ ...INPUT, country: "GB", tier: "full", screenshot: true, thinking: false, brands: [{ brand: "HubSpot" }] });
  assert.deepEqual(body, { prompts: ["best crm"], engines: ["perplexity.api", "chatgpt.web"], samples: 2, country: "GB", tier: "full", screenshot: true, brands: [{ brand: "HubSpot" }] });
});

test("amounts are compared exactly", () => {
  assert.equal(micros("0.0104"), 10_400);
  assert.equal(micros("1"), 1_000_000);
  assert.equal(micros("0.1234567"), null);
  assert.equal(micros("0.30"), micros("0.3"));
});

test("without a key the public demo key is used; with one, it is used as given", () => {
  assert.deepEqual([requestOf({ ...INPUT, apiKey: undefined }).apiKey, requestOf({ ...INPUT, apiKey: "  " }).demo], [DEMO_KEY, true]);
  assert.deepEqual([requestOf(INPUT).apiKey, requestOf(INPUT).demo], ["ac_test", false]);
});

test("a demo run says so and records that nothing was charged", async () => {
  const t = harness({
    "POST /v1/answers/quote": [[200, { code: "ok", data: { item: { answers: 1, max_charge: "0", currency: "USD", engines: [] } } }]],
    "POST /v1/answers": [[202, { code: "ok", data: { item: job(0, { charged: "0" }) } }]],
    "GET /v1/jobs/job_1": [[200, { code: "ok", data: { item: job(0, { charged: "0" }) } }]],
    "GET /v1/answers": [[200, { code: "ok", data: { items: [answer("a1")] }, page: { next_cursor: null } }]],
  }, { input: { ...INPUT, apiKey: "" } });
  await t.go();
  assert.equal(t.api.calls[0].headers.Authorization, `Bearer ${DEMO_KEY}`);
  assert.match(t.logs[0], /public demo key/);
  assert.equal(t.stored.OUTPUT.demo, true);
});

test("the input form asks for a secret key, prompts, platforms and a ceiling", () => {
  const schema = JSON.parse(readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"));
  assert.equal(schema.properties.apiKey.isSecret, true);
  assert.deepEqual(schema.required, ["prompts", "engines", "maxPrice"]);
  const engines = schema.properties.engines.items;
  assert.equal(engines.enum.length, engines.enumTitles.length);
  assert.ok(engines.enum.includes("chatgpt.web"));
  assert.ok(new RegExp(schema.properties.maxPrice.pattern).test("0.50"));
  const actor = JSON.parse(readFileSync(new URL("../.actor/actor.json", import.meta.url), "utf8"));
  assert.equal(actor.actorSpecification, 1);
  assert.match(actor.version, /^\d+\.\d+$/);
});
