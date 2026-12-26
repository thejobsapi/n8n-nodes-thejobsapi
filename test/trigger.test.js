'use strict';
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { TheJobsApiTrigger } = require('../dist/nodes/TheJobsApi/TheJobsApiTrigger.node.js');
const { createContext, job, page, problem, ok } = require('./helpers');
const trigger = new TheJobsApiTrigger();
function setup(params, ...responses) {
	const { context, state } = createContext({ responses });
	const saved = {};
	context.getNodeParameter = (key, fallback) => params[key] ?? fallback;
	context.getWorkflow = () => ({ id: 'workflow' });
	context.getWorkflowStaticData = () => saved;
	context.getMode = () => (params.manual ? 'manual' : 'trigger');
	context.helpers.httpRequest = (options) =>
		context.helpers.httpRequestWithAuthentication(null, options);
	return {
		saved,
		requests: state.requests,
		poll: async () => (await trigger.poll.call(context))?.[0].map((i) => i.json) ?? [],
	};
}
it('starts at newest match, drains short and empty pages and skips overlapping IDs', async () => {
	const p = {
		access: 'account',
		country: 'CA',
		filters: { city: { value: 'Toronto, ON' }, title: ' nurse ' },
	};
	const { poll, requests, saved } = setup(
		p,
		page([job(4)], '4'),
		page([job(8), job(7), job(7)], '7'),
		page([], '6'),
		page([job(7), job(5), job(4)], '4'),
		page([job(9), job(8)]),
		page([job(9)]),
	);
	assert.deepEqual(await poll(), []);
	assert.deepEqual(requests[0].options.qs, {
		country: 'CA',
		city: 'Toronto, ON',
		title: 'nurse',
		limit: 1,
		description: 'text',
	});
	assert.deepEqual(
		(await poll()).map((j) => j.id),
		[8, 7],
	);
	assert.equal(saved.floor, 4);
	assert.deepEqual(await poll(), []);
	assert.deepEqual(
		(await poll()).map((j) => j.id),
		[5],
	);
	assert.equal(saved.floor, 8);
	assert.deepEqual(
		(await poll()).map((j) => j.id),
		[9],
	);
	assert.deepEqual(await poll(), []);
	assert.deepEqual(
		requests.map((r) => r.options.qs.cursor),
		[undefined, undefined, '7', '6', undefined, undefined],
	);
});
it('does not move the checkpoint after a failed page, invalid IDs or stalled cursor', async () => {
	const { poll, saved } = setup(
		{ access: 'account' },
		page([]),
		page([job(8)], '7'),
		problem(401),
		page([{}]),
		page([], '7'),
		page([job(6)]),
	);
	await poll();
	await poll();
	const before = structuredClone(saved);
	for (let i = 0; i < 3; i++) {
		await assert.rejects(poll());
		assert.deepEqual(saved, before);
	}
	assert.deepEqual(
		(await poll()).map((j) => j.id),
		[6],
	);
});
it('starts a new search when filters change and manual previews leave the saved position alone', async () => {
	const params = { access: 'account' };
	const { poll, saved } = setup(
		params,
		page([job(10)]),
		page([job(20)]),
		page([job(3)]),
		page([job(4)]),
	);
	await poll();
	params.manual = true;
	assert.equal((await poll())[0].id, 20);
	assert.equal(saved.floor, 10);
	params.manual = false;
	params.filters = { title: 'different' };
	assert.deepEqual(await poll(), []);
	assert.equal((await poll())[0].id, 4);
});
it('runs the sample without credentials and only emits new IDs across daily samples', async () => {
	const { poll, requests } = setup(
		{ access: 'sample', event: 'changes' },
		page([job(8), job(8)]),
		page([job(8)]),
		page([job(3), job(8)]),
	);
	assert.equal((await poll()).length, 1);
	assert.deepEqual(await poll(), []);
	assert.equal((await poll())[0].id, 3);
	assert.ok(
		requests.every((r) => r.credentialType === null && r.options.url.endsWith('/demo/jobs')),
	);
});
it('serializes scheduled polls on the same workflow node', async () => {
	let release;
	const { poll, requests } = setup(
		{},
		() =>
			new Promise((r) => {
				release = r;
			}),
	);
	const first = poll();
	assert.deepEqual(await poll(), []);
	release(page([job(1)]));
	await first;
	assert.equal(requests.length, 1);
});
it('follows change positions without dropping distinct events for one job', async () => {
	const changes = ['created', 'updated', 'expired', 'excluded'].map((kind, i) => ({
		kind,
		seq: String(i + 3),
		job: job(1),
		at: '2026-12-18T00:00:00Z',
	}));
	const { poll, saved, requests } = setup(
		{ access: 'account', event: 'changes', since: '2' },
		ok({ changes, next_since: '6', more: true }),
		ok({ changes: [], next_since: '6' }),
		ok({ changes, next_since: '6' }),
	);
	assert.deepEqual(
		(await poll()).map((j) => j.change_kind),
		changes.map((c) => c.kind),
	);
	assert.equal(saved.since, '6');
	assert.deepEqual(await poll(), []);
	assert.equal(requests[1].options.qs.since, '6');
	await assert.rejects(poll());
	assert.equal(saved.since, '6');
});
it('does not replay history when the starting cursor is missing', async () => {
	const { poll, requests } = setup({ access: 'account', event: 'changes' });
	await assert.rejects(poll());
	assert.equal(requests.length, 0);
});
it('suggests cities in the selected country without sending credentials or typed text', async () => {
	const ctx = {
		getCurrentNodeParameter: (key) => (key === 'country' ? 'CA' : 'account'),
		helpers: {
			httpRequest: async ({ url }) => {
				assert.equal(url, 'https://thejobsapi.com/integration-cities/CA.json');
				return { places: ['Montréal, QC', 'Toronto, ON'] };
			},
		},
	};
	const result = await trigger.methods.listSearch.findCities.call(ctx, 'Montre');
	assert.deepEqual(result.results, [{ name: 'Montréal, QC', value: 'Montréal, QC' }]);
});

it('imports the board template in sample mode with an unconfigured, parameterized destination', async () => {
	const w = require('../examples/job-board-sync.json');
	const [watch, write] = w.nodes;
	assert.equal(w.active, false);
	assert.equal(watch.type, require('../package.json').name + '.' + trigger.description.name);
	assert.equal(w.connections[watch.name].main[0][0].node, write.name);
	assert.equal(write.credentials, undefined);
	assert.equal(write.parameters.options.queryBatching, 'transaction');
	assert.match(write.parameters.query, /\$1::jsonb/);
	assert.doesNotMatch(write.parameters.query, /\{\{/);
	const { poll, requests } = setup(watch.parameters, page([job(1)]));
	assert.equal((await poll())[0].job_source, 'sample');
	assert.equal(requests[0].options.qs.limit, 3);
});
