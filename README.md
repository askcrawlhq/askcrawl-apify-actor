# AI Answers: ChatGPT, Perplexity, Gemini, AI Overviews (AskCrawl)

Ask ChatGPT, Perplexity, Gemini, Google AI Overviews and AI Mode, Copilot, DeepSeek, Doubao and other AI platforms your questions, as many times as you need, and get **every answer with its sources as a dataset row**. Use it to see whether AI assistants mention your brand, which sites they cite, and how the answers change between samples, countries and platforms.

This Actor is a thin wrapper around the [AskCrawl API](https://www.askcrawl.com): it runs with **your own AskCrawl API key**, and the answers are charged to your AskCrawl balance at AskCrawl's normal prices. The Actor itself adds no fee.

## What you get

- The answer text (plain and markdown) exactly as the platform gave it
- The sources: URL, domain, title, and, where the platform shows it, whether each source was used in the answer (`cited: true`), only found while searching (`false`), or can't be told apart (`null`)
- Whether the platform searched the web, and the search queries and follow-up questions where available
- The collection conditions: surface (website, app or official API), login state, requested and actual country, and when it was captured
- A status for every answer, including the ones that failed: `answered`, `no_answer`, `refused` or `failed`. Failed answers are kept as records, never filled in with other data

## How to use it

1. Create an API key in the [AskCrawl console](https://www.askcrawl.com/console/keys/) and add balance.
2. Paste the key into **AskCrawl API key**. It is stored as a secret input.
3. Add your **prompts**, choose the **AI platforms**, and set **samples per prompt**. Answers vary from one ask to the next, so repeat the same prompt to see how often something comes up.
4. Set **Most you will pay (USD)**. The Actor first asks for a free quote. If the job could cost more than your limit, nothing is submitted and nothing is charged.
5. Run. Fast platforms answer within seconds; others take a few minutes. Every answer lands in the dataset; the job ID and totals are saved as `OUTPUT` in the key-value store.

Optional: **Brands to track** (free). Give your brand and your competitors, and each answer lists which of them it mentions, in what order, and whether it cites their domains.

## Input

```json
{
  "apiKey": "ac_…",
  "prompts": ["best crm for small business", "is hubspot worth it"],
  "engines": ["chatgpt.web", "perplexity.api", "google.ai_overview"],
  "samples": 3,
  "maxPrice": "0.10",
  "brands": [{ "brand": "HubSpot", "domains": ["hubspot.com"] }, { "brand": "Zoho" }]
}
```

| Field | Required | Notes |
|---|---|---|
| `apiKey` | yes | Your AskCrawl key, kept secret |
| `prompts` | yes | Up to 100 |
| `engines` | yes | The platform list in the form shows the price per answer |
| `samples` | | 1–100 per prompt per platform. Prompts × platforms × samples is at most 500 per run |
| `maxPrice` | yes | A ceiling in US dollars. Nothing runs if the job could cost more |
| `country` | | Two-letter code; only countries every chosen platform supports |
| `tier`, `screenshot`, `thinking` | | Full tier where offered; screenshots and thinking mode are charged extra, and only when captured or used |
| `brands` | | Free. Brands to find in each answer |
| `maxWaitMinutes` | | Default 60. Answers still pending after this are left out of the dataset; the job keeps running |

## Output

One dataset row per answer. A real answer from Perplexity's API (text and sources shortened):

```json
{
  "id": "ans_sample_0",
  "job_id": "job_sample",
  "engine": "perplexity.api",
  "prompt": "What is the best CRM software for small businesses?",
  "sample": {
    "index": 1,
    "of": 1
  },
  "status": "answered",
  "search_triggered": true,
  "text": "**HubSpot CRM is the best default choice for most small businesses** because it is easy to use, offers a capable free plan, and combines contact management, sales pipelines, market…",
  "markdown": "**HubSpot CRM is the best default choice for most small businesses** because it is easy to use, offers a capable free plan, and combines contact management, sales pipelines, market…",
  "model": "sonar",
  "citations": [
    {
      "position": 1,
      "url": "https://www.pcmag.com/picks/the-best-small-business-crm-software",
      "domain": "pcmag.com",
      "title": "The Best Small Business CRM Software We've Tested for 2026",
      "site_name": null,
      "published_at": "2026-11-28",
      "author": null,
      "platform": null,
      "quotes": null,
      "anchors": null,
      "cited": null
    },
    {
      "position": 2,
      "url": "https://zapier.com/blog/best-crms-for-small-business/",
      "domain": "zapier.com",
      "title": "The 11 Best CRMs for Small Business in 2026",
      "site_name": null,
      "published_at": "2026-11-18",
      "author": null,
      "platform": null,
      "quotes": null,
      "anchors": null,
      "cited": null
    }
  ],
  "search_queries": null,
  "search_steps": null,
  "follow_ups": null,
  "products": null,
  "images": null,
  "videos": null,
  "live_rooms": null,
  "ads": null,
  "entities": null,
  "reasoning": null,
  "search_page": null,
  "failure_reason": null,
  "conditions": {
    "surface": "api",
    "interface": "official-api",
    "login": null,
    "thinking": null,
    "requested": {
      "country": "US",
      "region": null
    },
    "actual": {
      "country": null,
      "region": null
    }
  },
  "channel": {
    "id": "sample",
    "tier": "basic",
    "fallback": false
  },
  "evidence": {
    "raw": true,
    "html": false,
    "screenshot": false,
    "share_url": null,
    "captured_at": "2026-11-29T08:05:45Z",
    "expires_at": null
  },
  "ext": {}
}
```

Field reference: [AskCrawl API docs](https://www.askcrawl.com/docs/). `null` means the platform can't provide that field or it wasn't retrieved; an empty array means it can be provided but there was nothing this time.

## Cost

- **The Actor is free.** You pay Apify only for platform usage (compute while it waits, usually small), and AskCrawl for the answers.
- **AskCrawl charges per answer** from your prepaid balance, no subscription. The price of each platform is shown in the input form and at [askcrawl.com/pricing](https://www.askcrawl.com/pricing/).
- The quote is free. The most the job can cost is held when it starts, and each answer is settled on its own: `answered`, `no_answer` and `refused` are charged, **`failed` answers are not charged**. Error responses are never charged; the one exception, `settlement_unknown`, means "send the same request again", which the Actor does with the same idempotency key.
- If a run is restarted by the platform, the same job continues: it is never submitted twice.

## Also from AskCrawl

- [ai-visibility-stats](https://github.com/askcrawlhq/ai-visibility-stats): turn these answers into mention rates, citation rates and competitor share with 95% intervals
- [n8n-nodes-askcrawl](https://github.com/askcrawlhq/n8n-nodes-askcrawl): the same API in n8n workflows
- [Examples](https://github.com/askcrawlhq/examples) in curl, Python and Node.js, and a remote MCP server

## FAQ

**Do I need an AskCrawl account?** Yes. The Actor calls the AskCrawl API with your key; it doesn't resell answers.

**Why do two samples of the same prompt differ?** AI platforms don't give the same answer every time. That is why you can repeat prompts: the share of answers that mention a brand is more useful than any single answer.

**Can I get answers from a specific country?** Set `country`. Only countries tested on every chosen platform are accepted; the list per platform is at [askcrawl.com/engines](https://www.askcrawl.com/engines/).

**Support:** support@askcrawl.com
