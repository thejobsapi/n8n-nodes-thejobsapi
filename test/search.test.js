'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { NodeOperationError } = require('n8n-workflow');
const { job, jobs, ok, page, queryOf, run } = require('./helpers');

describe('Job: Search, request', () => {
	it('sends a minimal search to GET /v1/jobs through the credential', async () => {
		const result = await run({ items: [{}], responses: [page(jobs(1, 3))] });

		assert.equal(result.error, undefined);
		assert.equal(result.requests.length, 1);
		const [request] = result.requests;
		assert.equal(request.credentialType, 'theJobsApi');
		assert.equal(request.options.method, 'GET');
		assert.equal(request.options.url, 'https://api.thejobsapi.com/v1/jobs');
		assert.deepEqual(queryOf(request), { country: 'US', limit: 50 });
		assert.equal(request.options.timeout, 30000);
		// The key is added by n8n from the credential, never by the node.
		assert.deepEqual(Object.keys(request.options.headers), ['Accept']);
	});

	it('maps every filter and option to its API parameter', async () => {
		const result = await run({
			items: [
				{
					country: 'CA',
					query: '  "software engineer" -senior ',
					limit: 20,
					filters: {
						title: 'engineer',
						city: 'Toronto, ON',
						regions: ' ON, BC ,',
						sources: 'workday, greenhouse',
						employmentTypes: ['FULL_TIME', 'CONTRACTOR'],
						remote: false,
						hasSalary: true,
						window: '7d',
					},
					options: { description: 'text', includeOrganization: true, sourceFields: true },
				},
			],
			responses: [page([])],
		});

		assert.equal(result.error, undefined);
		assert.deepEqual(queryOf(result.requests[0]), {
			country: 'CA',
			q: '"software engineer" -senior',
			title: 'engineer',
			city: 'Toronto, ON',
			province: 'ON,BC',
			source: 'workday,greenhouse',
			employment_type: 'FULL_TIME,CONTRACTOR',
			remote: false,
			has_salary: true,
			window: '7d',
			description: 'text',
			include_organization: true,
			source_fields: true,
			limit: 20,
		});
	});

	it('uses the region parameter that belongs to the country', async () => {
		const expected = { US: 'state', CA: 'province', GB: 'region', AU: 'region', DE: 'region' };
		for (const [country, parameter] of Object.entries(expected)) {
			const result = await run({
				items: [{ country, filters: { regions: 'A,B' } }],
				responses: [page([])],
			});
			const qs = queryOf(result.requests[0]);
			assert.equal(qs[parameter], 'A,B', country);
			for (const other of ['state', 'province', 'region']) {
				if (other !== parameter) assert.equal(other in qs, false, `${country} sent ${other}`);
			}
		}
	});

	it('leaves out empty values, "none" descriptions and options switched off', async () => {
		const result = await run({
			items: [
				{
					query: '   ',
					filters: { title: '', city: ' ', regions: ' , ', sources: '', employmentTypes: [] },
					options: { description: 'none', includeOrganization: false, sourceFields: false },
				},
			],
			responses: [page([])],
		});

		assert.deepEqual(queryOf(result.requests[0]), { country: 'US', limit: 50 });
	});

	it('accepts UK and lower case for the country', async () => {
		const result = await run({
			items: [{ country: 'uk' }, { country: ' de ' }],
			responses: [page([]), page([])],
		});

		assert.equal(queryOf(result.requests[0]).country, 'GB');
		assert.equal(queryOf(result.requests[1]).country, 'DE');
	});

	it('refuses a country the API does not cover, without making a request', async () => {
		for (const country of ['FR', '', 42, null]) {
			const result = await run({ items: [{ country }], responses: [] });
			assert.ok(result.error instanceof NodeOperationError, String(country));
			assert.match(result.error.message, /does not cover the country/);
			assert.match(result.error.description, /https:\/\/thejobsapi\.com\/docs\/jobs/);
			assert.equal(result.requests.length, 0);
		}
	});

	it('refuses a limit or request bound that is not a whole number of 1 or more', async () => {
		for (const limit of [0, -5, 1.5, 'abc', null]) {
			const result = await run({ items: [{ limit }], responses: [] });
			assert.ok(result.error instanceof NodeOperationError, String(limit));
			assert.match(result.error.message, /^Limit must be a whole number/);
			assert.equal(result.requests.length, 0);
		}
		const result = await run({ items: [{ options: { maxRequests: 0 } }], responses: [] });
		assert.match(result.error.message, /^Max Requests must be a whole number/);
		assert.equal(result.requests.length, 0);
	});
});

describe('Job: Search, pagination', () => {
	it('returns each job as its own item, paired with the input item', async () => {
		const result = await run({ items: [{}], responses: [page(jobs(1, 2))] });

		assert.equal(result.output.length, 2);
		assert.deepEqual(result.output[0], { json: job(1), pairedItem: { item: 0 } });
		assert.equal(result.output[1].json.organization, 'Larkspur Robotics');
	});

	it('follows the cursor and asks only for the jobs still needed', async () => {
		const result = await run({
			items: [{ limit: 5 }],
			responses: [page(jobs(1, 3), 'c1'), page(jobs(4, 2), 'c2')],
		});

		assert.equal(result.error, undefined);
		assert.deepEqual(
			result.output.map((item) => item.json.id),
			[1, 2, 3, 4, 5],
		);
		assert.equal(result.requests.length, 2, 'stops at the limit although a cursor remains');
		assert.equal(queryOf(result.requests[0]).limit, 5);
		assert.equal('cursor' in queryOf(result.requests[0]), false);
		assert.equal(queryOf(result.requests[1]).limit, 2);
		assert.equal(queryOf(result.requests[1]).cursor, 'c1');
		assert.deepEqual(result.hints, []);
	});

	it('never returns more than the limit when a page is too long', async () => {
		const result = await run({ items: [{ limit: 2 }], responses: [page(jobs(1, 5), 'c1')] });

		assert.equal(result.output.length, 2);
		assert.equal(result.requests.length, 1);
	});

	it('keeps paging through short and empty pages until the cursor is null', async () => {
		const result = await run({
			items: [{ limit: 10 }],
			responses: [page([], 'c1'), page(jobs(1, 1), 'c2'), page([], 'c3'), page(jobs(2, 2), null)],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.requests.length, 4);
		assert.deepEqual(
			result.requests.map((request) => queryOf(request).cursor),
			[undefined, 'c1', 'c2', 'c3'],
		);
		assert.equal(result.output.length, 3);
	});

	it('returns all results in pages of 1,000 when Return All is on', async () => {
		const result = await run({
			items: [{ returnAll: true, limit: 3 }],
			responses: [page(jobs(1, 1000), 'c1'), page(jobs(1001, 1000), 'c2'), page(jobs(2001, 7))],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.output.length, 2007);
		assert.deepEqual(
			result.requests.map((request) => queryOf(request).limit),
			[1000, 1000, 1000],
		);
	});

	it('caps one page at 1,000 jobs for a larger limit', async () => {
		const result = await run({
			items: [{ limit: 2500 }],
			responses: [
				page(jobs(1, 1000), 'c1'),
				page(jobs(1001, 1000), 'c2'),
				page(jobs(2001, 500), 'c3'),
			],
		});

		assert.equal(result.output.length, 2500);
		assert.deepEqual(
			result.requests.map((request) => queryOf(request).limit),
			[1000, 1000, 500],
		);
	});

	it('stops at Max Requests, keeps what it has and says more results remain', async () => {
		const result = await run({
			items: [{ returnAll: true, options: { maxRequests: 2 } }],
			responses: [page(jobs(1, 2), 'c1'), page([], 'c2'), page(jobs(3, 2))],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.requests.length, 2);
		assert.equal(result.output.length, 2);
		assert.equal(result.hints.length, 1);
		assert.match(result.hints[0].message, /Stopped after 2 requests with 2 jobs/);
		assert.match(result.hints[0].message, /Max Requests/);
	});

	it('bounds a search by 50 requests when no bound is set', async () => {
		const endless = Array.from({ length: 60 }, (_, index) => page([], `c${index + 1}`));
		const result = await run({ items: [{ returnAll: true }], responses: endless });

		assert.equal(result.error, undefined);
		assert.equal(result.requests.length, 50);
		assert.equal(result.hints.length, 1);
	});

	it('gives no hint when the search ends exactly at the request bound', async () => {
		const result = await run({
			items: [{ returnAll: true, options: { maxRequests: 2 } }],
			responses: [page(jobs(1, 2), 'c1'), page(jobs(3, 1), null)],
		});

		assert.equal(result.output.length, 3);
		assert.deepEqual(result.hints, []);
	});

	it('works on n8n versions without execution hints', async () => {
		const result = await run({
			hints: false,
			items: [{ returnAll: true, options: { maxRequests: 1 } }],
			responses: [page(jobs(1, 2), 'c1')],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.output.length, 2);
	});

	it('drops a job that comes back twice', async () => {
		const result = await run({
			items: [{ limit: 10 }],
			responses: [page([job(1), job(2), job(2)], 'c1'), page([job(2), job(3)])],
		});

		assert.deepEqual(
			result.output.map((item) => item.json.id),
			[1, 2, 3],
		);
	});

	it('skips a broken record without losing the rest of the page', async () => {
		const result = await run({
			items: [{ limit: 10 }],
			responses: [page([job(1), null, 'broken', ['x'], 7, job(2), { title: 'No ID' }])],
		});

		assert.equal(result.error, undefined);
		assert.deepEqual(
			result.output.map((item) => item.json.title),
			['Warehouse Associate 1', 'Warehouse Associate 2', 'No ID'],
		);
		assert.equal(result.hints.length, 1);
		assert.match(result.hints[0].message, /Left out 4 records/);
	});

	it('fails clearly when the answer has no list of jobs', async () => {
		for (const body of [{ next_cursor: null }, { jobs: 'none' }, [], 'plain text', null]) {
			const result = await run({ items: [{}], responses: [ok(body)] });
			assert.ok(result.error instanceof NodeOperationError, JSON.stringify(body));
			assert.match(result.error.message, /without a list of jobs/);
		}
	});

	it('reads a JSON answer that arrives as text', async () => {
		const result = await run({
			items: [{}],
			responses: [ok(JSON.stringify({ jobs: jobs(1, 2), next_cursor: null }))],
		});

		assert.equal(result.output.length, 2);
	});

	it('accepts a numeric cursor and stops when the same cursor repeats', async () => {
		const numeric = await run({
			items: [{ limit: 10 }],
			responses: [page(jobs(1, 1), 1834), page(jobs(2, 1))],
		});
		assert.equal(queryOf(numeric.requests[1]).cursor, '1834');

		const stuck = await run({
			items: [{ limit: 10 }],
			responses: [page([], 'same'), page([], 'same'), page([], 'same')],
		});
		assert.ok(stuck.error instanceof NodeOperationError);
		assert.match(stuck.error.message, /same cursor twice/);
		assert.equal(stuck.requests.length, 2);
	});

	it('runs one search per input item and pairs each job with its item', async () => {
		const result = await run({
			items: [{ query: 'nurse' }, { query: 'welder', country: 'AU' }],
			responses: [page(jobs(1, 2)), page(jobs(10, 1))],
		});

		assert.deepEqual(
			result.output.map((item) => item.pairedItem.item),
			[0, 0, 1],
		);
		assert.equal(queryOf(result.requests[1]).q, 'welder');
		assert.equal(queryOf(result.requests[1]).country, 'AU');
	});
});
