# n8n-nodes-thejobsapi

Use The [Jobs API](https://thejobsapi.com) in n8n to search active job postings, retrieve a job by ID or start a workflow when a new job appears.

The node covers the United States, Canada, the United Kingdom, Australia and Germany. Each result includes a link to the original posting on the employer's career site or hiring system, along with location, job type and salary when available.

Choose **Try with Free Sample Jobs** under **Access** to get three US jobs without a key or account. The [shared sample](https://thejobsapi.com/docs#us-preview) of 500 US jobs refreshes at midnight UTC. Filter by title, city, state code or remote status. Raise Sample Limit to request more results within the sample. This mode never uses saved credentials or your plan.

Choose **Connect Your Account** for full search and lookup by ID. Existing workflows keep this setting. The full API has a [free 14-day trial](https://thejobsapi.com/sign-up) without a card, then requires a [subscription](https://thejobsapi.com/pricing). This node is built and maintained by The Jobs API.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation)  
[Operations](#operations)  
[Credentials](#credentials)  
[Compatibility](#compatibility)  
[Usage](#usage)  
[Example workflow](#example-workflow)  
[Resources](#resources)  
[Development](#development)  
[Version history](#version-history)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. The package name is `@thejobsapi/n8n-nodes-thejobsapi`.

## Operations

**Job**

- **Search**: find active jobs in one country, newest first. Filter by search words, title, city, state, province or region, source system, employment type, remote, stated salary and how recently the job was first seen. Choose a limit or turn on **Return All**.
- **Get**: get one job by its ID, with its full description.

Each job is returned as its own n8n item, in the shape described in the [job search reference](https://thejobsapi.com/docs/jobs).

## The Jobs API Trigger

Set **Poll Times** to the interval you want. Test a poll manually to preview one batch without advancing the saved position.

- **New Job** watches a search. Type a city for suggestions and optionally enter a title. With an account, the first scheduled poll records the newest matching ID. Subsequent polls return newer matches. A busy search continues one page per poll until it reaches the previous boundary. Changing country or filters starts a fresh watch. Only currently active matches appear.
- **Try with Free Sample Jobs** returns up to Batch Size jobs from the daily US sample on the first poll and skips IDs in the previous sample on later polls. The sample can change at midnight UTC. Sample items carry `job_source: sample`.
- **Job Change** reads one country’s [changes feed](https://thejobsapi.com/docs/changes) using your account. Enter the `next_since` saved by your importer for that country. Entering 0 replays all retained history. Every event counts against your plan. Each job includes `change_seq`, `change_kind` and `change_at`. The trigger keeps the next position between polls. A new country or starting cursor resets the position.

Each poll reads one page of up to 100 items. Choose a schedule and batch size that keep pace with incoming jobs. Use job IDs for repeatable writes. If a destination fails, retry that execution in n8n.

## Credentials

Only **Connect Your Account** needs a credential.

1. [Start a free 14-day trial](https://thejobsapi.com/sign-up) or sign in to The Jobs API.
2. Create a key on the [API keys](https://thejobsapi.com/dashboard/keys) page. The full key is shown once.
3. In n8n, create a **The Jobs API** credential and paste the key into **API Key**.

n8n sends the key in the `Authorization: Bearer` header, as described in the [authentication guide](https://thejobsapi.com/docs/authentication). When you save the credential, n8n tests it with one request to `GET /v1/stats`, which returns no job records.

### n8n Cloud permission

The Jobs API expressly permits customers to let n8n Cloud store their API key as a secret credential in their workspace and use it on their behalf to run this node. This is a specific exception to the own-server and key-sharing restrictions in sections 3 and 9 of [The Jobs API terms](https://thejobsapi.com/terms). All other terms still apply.

Use a dedicated key for n8n. To stop access, [revoke the key](https://thejobsapi.com/dashboard/keys) and remove the credential from n8n.

## Compatibility

Tested on self-hosted n8n 2.50.19 with live credential validation, Search and Get. Developed against `n8n-workflow` 3.7.3 with `@n8n/node-cli` 1.7.4. The package has no run-time dependencies.

## Usage

### What a search costs

On the free trial and the monthly allowance plans, every request counts once and every job record returned counts once. The node is built to use no more than it needs:

- **Limit** is 50 unless you change it, and the node asks the API only for the jobs still needed.
- **Return All** is off unless you turn it on. When it is on, the node reads pages of 1,000 jobs.
- **Options → Max Requests** bounds one search (50 requests unless you change it). If a search stops there while more results remain, the node returns what it has and shows a note on the output.
- Descriptions are left out unless you add **Options → Description**.

See [errors, limits and usage](https://thejobsapi.com/docs/errors) for how usage is counted.

### Search syntax

**Search** looks in the title, employer and description. **Filters → Title** looks in the title only. Both accept the same syntax:

| You write             | It finds                        |
| --------------------- | ------------------------------- |
| `software engineer`   | jobs with both words            |
| `"software engineer"` | the exact phrase                |
| `nurse OR midwife`    | either word                     |
| `engineer -senior`    | "engineer" without "senior"     |
| `develop*`            | words that start with "develop" |

### Countries and places

Each search reads one country: the United States, Canada, the United Kingdom, Australia or Germany. **Filters → States, Provinces or Regions** takes codes or names separated by commas, for the country you chose: `NY,TX` in the United States, `ON,BC` in Canada, `ENG,SCT` in the United Kingdom, `NSW,VIC` in Australia, `BY,NW` in Germany. **Filters → City** works best with its region, such as `Toronto, ON`.

### Salary

`salary` is present only when the employer stated it, with its `currency` and its `period` (`HOUR`, `DAY`, `WEEK`, `MONTH` or `YEAR`). Check the period before you compare or convert figures.

### Errors

The node turns each API error into a message that says what to do:

| Status                    | Meaning                                  | What the node does                                                            |
| ------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------- |
| 400                       | A parameter is invalid                   | Fails with the API's own message, which names the parameter                   |
| 401                       | The key is missing, malformed or revoked | Fails and points to the API keys page                                         |
| 402                       | The trial ended and no plan is active    | Fails and points to pricing                                                   |
| 403                       | The country is not in your plan          | Fails and points to your plan                                                 |
| 404                       | No job has this ID                       | Fails and names the ID                                                        |
| 429 with `quota_exceeded` | The plan's allowance is used up          | Fails at once, without trying again                                           |
| 429                       | Rate limit                               | Waits for `Retry-After` (up to 60 seconds) and tries again, up to three times |
| 502, 503, 504             | Temporary failure                        | Tries again up to twice, then fails                                           |

Turn on **Settings → On Error → Continue** to receive the error as an item instead of stopping the workflow.

### Use as an AI tool

The node is marked as usable as a tool, so an n8n AI Agent can search jobs or look one up by ID. Depending on your n8n version, a self-hosted instance may need community nodes allowed as tools first: see the [n8n community nodes documentation](https://docs.n8n.io/integrations/community-nodes/).

## Example workflow

Import [Try free US sample jobs](https://github.com/thejobsapi/n8n-nodes-thejobsapi/blob/main/examples/try-sample-jobs.json) and run it with the manual trigger. The workflow needs no credentials.

[`examples/search-new-jobs.json`](https://github.com/thejobsapi/n8n-nodes-thejobsapi/blob/main/examples/search-new-jobs.json) searches for remote software engineering jobs in Canada first seen in the last 24 hours. Import it in n8n (**Workflows → Import from File**), choose your credential on the node and run it.

### Sync a PostgreSQL job board

1. Import [job-board-sync.json](https://github.com/thejobsapi/n8n-nodes-thejobsapi/blob/main/examples/job-board-sync.json). Run the CREATE TABLE statement in the workflow note once in your PostgreSQL database.
2. Select a Postgres credential on **Sync board rows**. Run the sample twice. The same three IDs should still occupy only three rows.
3. For a live board, choose **Connect Your Account**, **Job Change**, your country and your starting cursor. Adjust Batch Size and Poll Times before publishing. Show rows where `source = 'account' AND visible`. The JSON in `job` contains the posting and application link.
4. The workflow saves edits and hides expired and excluded jobs. It ignores older events on replay. Choose **New Job** instead for an alerts workflow that only needs additions.

More ideas, including a scheduled feed of new jobs into a sheet or database, are on [The Jobs API n8n page](https://thejobsapi.com/integrations/n8n).

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [The Jobs API documentation](https://thejobsapi.com/docs)
- [Job search reference](https://thejobsapi.com/docs/jobs)
- [Errors, limits and usage](https://thejobsapi.com/docs/errors)
- [The Jobs API and n8n](https://thejobsapi.com/integrations/n8n)
- [Pricing and free trial](https://thejobsapi.com/pricing)

## Development

```bash
npm install
npm run lint
npm test
```

`npm test` builds the package and runs the tests in `test/`. The tests are offline: the n8n request helper is replaced by a stub, no API key is needed and no request leaves your machine. `npm run dev` starts n8n with the node loaded (it needs Docker or Podman).

## Version history

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE.md)
