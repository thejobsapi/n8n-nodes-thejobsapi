'use strict';

const assert = require('node:assert/strict');
const { it } = require('node:test');
const { TheJobsApi } = require('../dist/nodes/TheJobsApi/TheJobsApi.node.js');
const { createContext, job, jobs, ok } = require('./helpers');
const workflow = require('../examples/try-sample-jobs.json');

function sample(parameters, ...responses) {
	const { context } = createContext({ items: [parameters] });
	const calls = [];
	context.helpers.httpRequestWithAuthentication = () => assert.fail('Sample accessed account');
	context.helpers.httpRequest = async (options) => {
		assert.equal(options.url, 'https://api.thejobsapi.com/v1/demo/jobs');
		assert.deepEqual(options.headers, { Accept: 'application/json' });
		assert.equal(options.auth, undefined);
		calls.push(options.qs);
		return responses.shift();
	};
	return { calls, context };
}

it('runs the sample workflow without credentials and reports the actual snapshot size', async () => {
	const node = new TheJobsApi();
	const { credentials, properties } = node.description;
	assert.equal(properties.find((p) => p.name === 'access').default, 'account');
	assert.deepEqual(credentials[0].displayOptions.hide.access, ['sample']);
	const { calls, context } = sample(
		workflow.nodes[1].parameters,
		ok({ jobs: jobs(1, 3), sample: { size: 123 } }),
	);
	const hints = [];
	context.addExecutionHints = (hint) => hints.push(hint);
	const [rows] = await node.execute.call(context);
	assert.equal(rows.length, 3);
	assert.deepEqual(calls, [{ limit: 3 }]);
	assert.match(hints[0].message, /123 US jobs/);
});

it('paginates with sample-only filters even when account settings persist', async () => {
	const { context, calls } = sample(
		{
			access: 'sample',
			sampleLimit: 101,
			sampleFilters: { state: ' tx ', remote: false, title: ' Nurse ' },
			country: 'GB',
			operation: 'get',
			jobId: 32,
			query: 'private',
			filters: { city: 'London' },
			options: { includeOrganization: true },
		},
		ok({ jobs: jobs(1, 100), next_cursor: 'page2' }),
		ok({ jobs: [job(101)], next_cursor: null }),
	);
	const [rows] = await new TheJobsApi().execute.call(context);
	const filters = { state: 'TX', title: 'Nurse', remote: false };
	assert.deepEqual(calls, [
		{ ...filters, limit: 100 },
		{ ...filters, limit: 1, cursor: 'page2' },
	]);
	assert.equal(rows.length, 101);
});
it('rejects unsupported sample filter values before sending a request', async () => {
	for (const sampleFilters of [{ state: 'Texas' }, { title: 'A'.repeat(101) }]) {
		const { context, calls } = sample({ access: 'sample', sampleFilters });
		await assert.rejects(new TheJobsApi().execute.call(context), /two-letter|100 characters/);
		assert.equal(calls.length, 0);
	}
});
it('stays on the demo endpoint on an expired cursor and surfaces the retry advice', async () => {
	const { context, calls } = sample({ access: 'sample' }, ok({ jobs: [], next_cursor: 'old' }), {
		statusCode: 400,
		headers: {},
		body: { error: 'Start again without a cursor.' },
	});
	await assert.rejects(new TheJobsApi().execute.call(context), /Start again/);
	assert.equal(calls.length, 2);
});
