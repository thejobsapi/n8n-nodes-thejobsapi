'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { inspect } = require('node:util');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');
const { FAKE_KEY, jobs, page, problem, run } = require('./helpers');

function networkError(code) {
	const error = new Error(`connect ${code}`);
	error.code = code;
	// What an HTTP client error can carry: the request, with its headers.
	error.config = { headers: { Authorization: `Bearer ${FAKE_KEY}` } };
	error.request = { _header: `GET /v1/jobs HTTP/1.1\r\nAuthorization: Bearer ${FAKE_KEY}\r\n` };
	return error;
}

function everythingIn(error) {
	return [
		error.message,
		error.description,
		JSON.stringify(error),
		inspect(error, { depth: 10 }),
		String(error.stack),
	].join('\n');
}

describe('API errors', () => {
	it('explains a rejected parameter with the message from the API', async () => {
		const detail = 'Unknown region in "Austin, XX". Use "City, Region".';
		const result = await run({ items: [{}], responses: [problem(400, { detail })] });

		assert.ok(result.error instanceof NodeApiError);
		assert.equal(result.error.httpCode, '400');
		assert.equal(result.error.message, `The Jobs API did not accept a parameter: ${detail}`);
		assert.match(result.error.description, /https:\/\/thejobsapi\.com\/docs\/jobs/);
		assert.equal(result.requests.length, 1);
	});

	it('explains a bad key and points to the keys page', async () => {
		const result = await run({ items: [{}], responses: [problem(401)] });

		assert.ok(result.error instanceof NodeApiError);
		assert.equal(result.error.httpCode, '401');
		assert.match(result.error.message, /key is missing, malformed or revoked/);
		assert.match(result.error.description, /https:\/\/thejobsapi\.com\/dashboard\/keys/);
	});

	it('explains an ended trial and points to pricing', async () => {
		const result = await run({ items: [{}], responses: [problem(402)] });

		assert.equal(result.error.httpCode, '402');
		assert.match(result.error.message, /free trial has ended/);
		assert.match(result.error.description, /https:\/\/thejobsapi\.com\/pricing/);
	});

	it('explains a country outside the plan', async () => {
		const result = await run({
			items: [{ country: 'DE' }],
			responses: [problem(403, { detail: 'Germany is not in your plan.' })],
		});

		assert.equal(result.error.httpCode, '403');
		assert.match(
			result.error.message,
			/plan does not allow this request: Germany is not in your plan\./,
		);
		assert.match(result.error.description, /https:\/\/thejobsapi\.com\/dashboard\/billing/);
	});

	it('does not retry when an allowance is used up', async () => {
		for (const kind of ['job', 'request']) {
			const result = await run({
				items: [{}],
				responses: [problem(429, { quota_exceeded: kind }, { 'retry-after': '1' })],
			});
			assert.ok(result.error instanceof NodeApiError, kind);
			assert.equal(result.error.httpCode, '429');
			assert.equal(
				result.error.message,
				`The Jobs API ${kind} allowance for this period is used up`,
			);
			assert.match(result.error.description, /will not help/);
			assert.equal(result.requests.length, 1, 'one request only');
			assert.deepEqual(result.waits, []);
		}
	});

	it('waits for Retry-After on a rate limit, then carries on', async () => {
		const result = await run({
			items: [{ limit: 4 }],
			responses: [
				page(jobs(1, 2), 'c1'),
				problem(429, {}, { 'Retry-After': '7' }),
				problem(429, {}, { 'retry-after': 2 }),
				page(jobs(3, 2)),
			],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.output.length, 4);
		assert.deepEqual(result.waits, [7000, 2000]);
		assert.equal(result.requests[3].options.qs.cursor, 'c1', 'the same page is asked for again');
	});

	it('gives up on a rate limit after three more tries', async () => {
		const limited = () => problem(429, {}, { 'retry-after': '3' });
		const result = await run({
			items: [{}],
			responses: [limited(), limited(), limited(), limited(), page(jobs(1, 1))],
		});

		assert.ok(result.error instanceof NodeApiError);
		assert.equal(result.error.message, 'The Jobs API rate limit was reached');
		assert.match(result.error.description, /Try again in 3 seconds/);
		assert.equal(result.requests.length, 4);
		assert.deepEqual(result.waits, [3000, 3000, 3000]);
	});

	it('does not hold the execution for a long Retry-After', async () => {
		const result = await run({
			items: [{}],
			responses: [problem(429, {}, { 'retry-after': '3600' })],
		});

		assert.ok(result.error instanceof NodeApiError);
		assert.match(result.error.description, /Try again in 3600 seconds/);
		assert.equal(result.requests.length, 1);
		assert.deepEqual(result.waits, []);
	});

	it('waits one second on a rate limit without a usable Retry-After', async () => {
		const result = await run({
			items: [{}],
			responses: [problem(429, {}, { 'retry-after': 'Wed, 23 Dec 2026 10:00:00 GMT' }), page([])],
		});

		assert.equal(result.error, undefined);
		assert.deepEqual(result.waits, [1000]);
	});

	it('retries a transient failure and then succeeds', async () => {
		const result = await run({
			items: [{}],
			responses: [problem(502), problem(503, {}, { 'retry-after': '5' }), page(jobs(1, 1))],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.output.length, 1);
		assert.deepEqual(result.waits, [1000, 5000]);
	});

	it('gives up on a transient failure after two more tries', async () => {
		const unavailable = await run({
			items: [{}],
			responses: [problem(503), problem(503), problem(503), page([])],
		});
		assert.ok(unavailable.error instanceof NodeApiError);
		assert.equal(unavailable.error.httpCode, '503');
		assert.equal(unavailable.error.message, 'The Jobs API is temporarily unavailable');
		assert.equal(unavailable.requests.length, 3);
		assert.deepEqual(unavailable.waits, [1000, 2000]);

		const timedOut = await run({
			items: [{}],
			responses: [problem(504), problem(504), problem(504)],
		});
		assert.equal(timedOut.error.httpCode, '504');
		assert.match(timedOut.error.message, /ran past its time limit/);
		assert.match(timedOut.error.description, /Narrow the filters/);
	});

	it('retries a dropped connection, then reports it without the request', async () => {
		const recovered = await run({
			items: [{}],
			responses: [networkError('ECONNRESET'), page(jobs(1, 1))],
		});
		assert.equal(recovered.error, undefined);
		assert.deepEqual(recovered.waits, [1000]);

		const failed = await run({
			items: [{}],
			responses: [networkError('ETIMEDOUT'), networkError('ETIMEDOUT'), networkError('ETIMEDOUT')],
		});
		assert.ok(failed.error instanceof NodeApiError);
		assert.equal(failed.error.message, 'The Jobs API could not be reached');
		assert.match(failed.error.description, /ETIMEDOUT/);
		assert.equal(failed.requests.length, 3);
		assert.equal(everythingIn(failed.error).includes(FAKE_KEY), false);
	});

	it('does not retry a failure that is not a network failure', async () => {
		const unknown = new Error('Node does not have any credentials set');
		unknown.config = { headers: { Authorization: `Bearer ${FAKE_KEY}` } };
		const result = await run({ items: [{}], responses: [unknown, page([])] });

		assert.ok(result.error instanceof NodeOperationError);
		assert.equal(result.error.message, 'Node does not have any credentials set');
		assert.equal(result.requests.length, 1);
		assert.equal(everythingIn(result.error).includes(FAKE_KEY), false);
	});

	it('reports a failure that is not an Error object', async () => {
		for (const thrown of [null, 'boom', { message: '' }]) {
			const result = await run({
				items: [{}],
				responses: [
					() => {
						throw thrown;
					},
				],
			});
			assert.ok(result.error instanceof NodeOperationError, String(thrown));
			assert.equal(result.error.message, 'The request to The Jobs API failed');
			assert.equal(result.requests.length, 1);
		}
	});

	it('keeps an error n8n already prepared', async () => {
		const prepared = new NodeApiError(
			{
				id: '1',
				name: 'The Jobs API',
				type: 't',
				typeVersion: 1,
				position: [0, 0],
				parameters: {},
			},
			{ message: 'prepared' },
			{ message: 'Prepared by n8n', httpCode: '418' },
		);
		const result = await run({ items: [{}], responses: [prepared] });

		assert.equal(result.error, prepared);
		assert.equal(result.requests.length, 1);
	});

	it('reads a problem document that arrives as text, and survives one that is not JSON', async () => {
		const asText = problem(400, { detail: 'Bad window.' });
		asText.body = JSON.stringify(asText.body);
		const parsed = await run({ items: [{}], responses: [asText] });
		assert.match(parsed.error.message, /Bad window\./);

		const html = { statusCode: 500, headers: {}, body: '<html>Internal Server Error</html>' };
		const unparsed = await run({ items: [{}], responses: [html] });
		assert.ok(unparsed.error instanceof NodeApiError);
		assert.equal(unparsed.error.httpCode, '500');
		assert.equal(unparsed.error.message, 'The Jobs API answered with status 500');
	});

	it('fails clearly when the answer has no status', async () => {
		const result = await run({ items: [{}], responses: [{ jobs: [] }] });

		assert.ok(result.error instanceof NodeOperationError);
		assert.match(result.error.message, /unreadable answer/);
	});

	it('shortens a very long message from the API', async () => {
		const result = await run({
			items: [{}],
			responses: [problem(400, { detail: 'x'.repeat(5000) })],
		});

		assert.ok(result.error.message.length < 600);
	});

	it('names the failing item', async () => {
		const result = await run({
			items: [{}, {}],
			responses: [page(jobs(1, 1)), problem(401)],
		});

		assert.equal(result.error.context.itemIndex, 1);
	});

	it('returns the error as an item when Continue On Fail is on', async () => {
		const result = await run({
			continueOnFail: true,
			items: [{ query: 'a' }, { country: 'FR' }, { query: 'c' }],
			responses: [problem(401), page(jobs(1, 1))],
		});

		assert.equal(result.error, undefined);
		assert.equal(result.output.length, 3);
		assert.match(result.output[0].json.error, /key is missing, malformed or revoked/);
		assert.deepEqual(result.output[0].pairedItem, { item: 0 });
		assert.match(result.output[1].json.error, /does not cover the country "FR"/);
		assert.deepEqual(result.output[1].pairedItem, { item: 1 });
		assert.equal(result.output[2].json.id, 1);
		assert.deepEqual(result.output[2].pairedItem, { item: 2 });
	});
});
