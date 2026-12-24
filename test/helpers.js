'use strict';

// The n8n request helper is stubbed, so the tests never open a connection.

const { TheJobsApi } = require('../dist/nodes/TheJobsApi/TheJobsApi.node.js');
const transport = require('../dist/nodes/TheJobsApi/transport.js');

const FAKE_KEY = 'not-a-real-key-0000';

const EMPLOYERS = ['Maple Harbour Logistics', 'Northwind Dental Group', 'Larkspur Robotics'];

function job(id, overrides = {}) {
	return {
		id,
		title: `Warehouse Associate ${id}`,
		organization: EMPLOYERS[id % EMPLOYERS.length],
		url: `https://careers.example.com/jobs/${id}`,
		apply_url: null,
		source: 'greenhouse',
		source_type: 'ats',
		status: 'active',
		posted_at: '2026-12-01T09:00:00.000Z',
		first_seen_at: '2026-12-01T10:00:00.000Z',
		locations: [{ label: 'Halifax, NS', city: 'Halifax', province: 'NS', country: 'CA' }],
		remote: false,
		employment_types: ['FULL_TIME'],
		salary: { min: 21, max: 24, currency: 'CAD', period: 'HOUR', source: 'employer' },
		...overrides,
	};
}

function jobs(from, count) {
	return Array.from({ length: count }, (_, index) => job(from + index));
}

function ok(body, headers = {}) {
	return { statusCode: 200, headers: { 'content-type': 'application/json', ...headers }, body };
}

function page(jobList, nextCursor = null) {
	return ok({ jobs: jobList, next_cursor: nextCursor });
}

function problem(status, extra = {}, headers = {}) {
	return {
		statusCode: status,
		headers: { 'content-type': 'application/problem+json', ...headers },
		body: {
			type: `https://httpproblems.com/http-status/${status}`,
			title: 'Problem',
			status,
			instance: '/v1/jobs',
			...extra,
		},
	};
}

/**
 * Builds a stand-in for n8n's execute context.
 *
 * `items` holds the parameters of each input item. `responses` are replayed in
 * order: a function is called with the request options, an Error is thrown,
 * anything else is returned as the answer.
 */
function createContext({
	items = [{}],
	responses = [],
	continueOnFail = false,
	hints = true,
} = {}) {
	const queue = [...responses];
	const state = { requests: [], hints: [], waits: [] };

	const context = {
		getInputData: () => items.map(() => ({ json: {} })),
		getNodeParameter: (name, itemIndex, fallback) => {
			const parameters = { resource: 'job', operation: 'search', ...items[itemIndex] };
			return name in parameters ? parameters[name] : fallback;
		},
		getNode: () => ({
			id: '1',
			name: 'The Jobs API',
			type: '@thejobsapi/n8n-nodes-thejobsapi.theJobsApi',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => continueOnFail,
		helpers: {
			async httpRequestWithAuthentication(credentialType, options) {
				state.requests.push({ credentialType, options: structuredClone(options) });
				if (queue.length === 0) throw new Error('Test made a request with no answer prepared');
				const next = queue.shift();
				if (next instanceof Error) throw next;
				return typeof next === 'function' ? next(options) : next;
			},
		},
	};
	if (hints) {
		context.addExecutionHints = (...added) => state.hints.push(...added);
	}

	return { context, state };
}

/** Runs the node and records how long it asked to wait between tries. */
async function run(setup) {
	const { context, state } = createContext(setup);
	const realWait = transport.timing.wait;
	transport.timing.wait = async (ms) => {
		state.waits.push(ms);
	};
	try {
		const output = await new TheJobsApi().execute.call(context);
		return { output: output[0], ...state };
	} catch (error) {
		return { error, ...state };
	} finally {
		transport.timing.wait = realWait;
	}
}

function queryOf(request) {
	return request.options.qs;
}

module.exports = { FAKE_KEY, createContext, job, jobs, ok, page, problem, queryOf, run };
