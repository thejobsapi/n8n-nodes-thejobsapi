'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');
const { job, ok, problem, run } = require('./helpers');

describe('Job: Get', () => {
	it('gets one job by its ID', async () => {
		const full = job(1834, { description_text: 'Pick and pack orders.' });
		const result = await run({
			items: [{ operation: 'get', jobId: ' 1834 ' }],
			responses: [ok(full)],
		});

		assert.equal(result.error, undefined);
		assert.deepEqual(result.output, [{ json: full, pairedItem: { item: 0 } }]);
		const [request] = result.requests;
		assert.equal(request.credentialType, 'theJobsApi');
		assert.equal(request.options.url, 'https://api.thejobsapi.com/v1/jobs/1834');
		assert.deepEqual(request.options.qs, {});
	});

	it('accepts a numeric ID and adds the organization when asked', async () => {
		const result = await run({
			items: [{ operation: 'get', jobId: 7, options: { includeOrganization: true } }],
			responses: [ok(job(7))],
		});

		assert.equal(result.requests[0].options.url, 'https://api.thejobsapi.com/v1/jobs/7');
		assert.deepEqual(result.requests[0].options.qs, { include_organization: true });
	});

	it('refuses an ID that is not a number, without making a request', async () => {
		for (const jobId of ['', 'abc', '12/../stats', '1 2', '-4', '1.5', '?x=1', null]) {
			const result = await run({ items: [{ operation: 'get', jobId }], responses: [] });
			assert.ok(result.error instanceof NodeOperationError, String(jobId));
			assert.equal(result.error.message, 'Job ID must be a number');
			assert.equal(result.requests.length, 0);
		}
	});

	it('says which job was not found', async () => {
		const result = await run({
			items: [{ operation: 'get', jobId: '99' }],
			responses: [problem(404, { detail: 'No such job.' })],
		});

		assert.ok(result.error instanceof NodeApiError);
		assert.equal(result.error.httpCode, '404');
		assert.equal(result.error.message, 'The Jobs API has no job with ID 99');
	});

	it('fails clearly when the answer is not a job', async () => {
		const result = await run({ items: [{ operation: 'get', jobId: '5' }], responses: [ok([])] });

		assert.ok(result.error instanceof NodeOperationError);
		assert.match(result.error.message, /not a job/);
	});

	it('refuses an unknown resource or operation', async () => {
		const operation = await run({ items: [{ operation: 'delete' }], responses: [] });
		assert.match(operation.error.message, /Unknown operation "delete"/);

		const resource = await run({ items: [{ resource: 'company' }], responses: [] });
		assert.match(resource.error.message, /Unknown resource "company"/);
	});
});
