import {
	NodeApiError,
	NodeOperationError,
	sleep,
	type IDataObject,
	type IExecuteFunctions,
	type IPollFunctions,
	type IHttpRequestOptions,
	type JsonObject,
} from 'n8n-workflow';

export const BASE_URL = 'https://api.thejobsapi.com';

const CREDENTIAL_TYPE = 'theJobsApi';
const REQUEST_TIMEOUT_MS = 30_000;

/** How many times a rate-limited request (429 without `quota_exceeded`) is tried again. */
const MAX_RATE_LIMIT_RETRIES = 3;
/** How many times a transient failure (502, 503, 504 or a dropped connection) is tried again. */
const MAX_TRANSIENT_RETRIES = 2;
/** A `Retry-After` longer than this fails the node instead of holding the execution. */
const MAX_RETRY_AFTER_SECONDS = 60;

const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const TRANSIENT_NETWORK_CODES = new Set([
	'ECONNABORTED',
	'ECONNREFUSED',
	'ECONNRESET',
	'EAI_AGAIN',
	'EPIPE',
	'ERR_NETWORK',
	'ETIMEDOUT',
]);

const LINKS = {
	billing: 'https://thejobsapi.com/dashboard/billing',
	errors: 'https://thejobsapi.com/docs/errors',
	jobs: 'https://thejobsapi.com/docs/jobs',
	keys: 'https://thejobsapi.com/dashboard/keys',
	pricing: 'https://thejobsapi.com/pricing',
};

/** Tests replace `wait` so that retries do not really pause. */
export const timing = {
	wait: async (ms: number): Promise<void> => await sleep(ms),
};

interface FullResponse {
	statusCode: number;
	headers: IDataObject;
	body: unknown;
}

/** The fields of an RFC 7807 problem document that the node reads. */
interface Problem {
	detail?: string;
	quotaExceeded?: string;
}

export function isRecord(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBody(body: unknown): unknown {
	if (typeof body !== 'string') return body;
	try {
		return JSON.parse(body) as unknown;
	} catch {
		return body;
	}
}

function readProblem(body: unknown): Problem {
	if (!isRecord(body)) return {};
	const problem: Problem = {};
	if (typeof body.detail === 'string' && body.detail.trim() !== '') {
		problem.detail = body.detail.trim().slice(0, 500);
	}
	if (typeof body.quota_exceeded === 'string' && body.quota_exceeded !== '') {
		problem.quotaExceeded = body.quota_exceeded.slice(0, 40);
	}
	return problem;
}

/** Reads `Retry-After` given in whole seconds. Returns undefined when absent or not a number. */
function readRetryAfterSeconds(headers: IDataObject): number | undefined {
	if (!isRecord(headers)) return undefined;
	const name = Object.keys(headers).find((key) => key.toLowerCase() === 'retry-after');
	if (name === undefined) return undefined;
	const raw = headers[name];
	const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
	if (!/^\d+$/.test(text)) return undefined;
	return Number(text);
}

function withDetail(message: string, detail: string | undefined): string {
	return detail === undefined ? message : `${message}: ${detail}`;
}

function buildApiError(
	context: IExecuteFunctions | IPollFunctions,
	itemIndex: number,
	status: number,
	problem: Problem,
	retryAfterSeconds: number | undefined,
	notFoundMessage: string | undefined,
): NodeApiError {
	let message: string;
	let description: string;

	if (status === 400) {
		message = withDetail('The Jobs API did not accept a parameter', problem.detail);
		description = `Check the values set on this node. Parameter reference: ${LINKS.jobs}`;
	} else if (status === 401) {
		message = 'The Jobs API key is missing, malformed or revoked';
		description = `Check the key saved in this node's credential, or create a new one at ${LINKS.keys}`;
	} else if (status === 402) {
		message = 'The Jobs API free trial has ended and no plan is active';
		description = `Choose a plan to continue: ${LINKS.pricing}`;
	} else if (status === 403) {
		message = withDetail('The Jobs API plan does not allow this request', problem.detail);
		description = `The country may not be part of your plan, or access is suspended. See your plan at ${LINKS.billing}`;
	} else if (status === 404) {
		message = notFoundMessage ?? withDetail('The Jobs API did not find this', problem.detail);
		description = `Job IDs come from the "id" field of a search. Reference: ${LINKS.jobs}`;
	} else if (status === 429 && problem.quotaExceeded !== undefined) {
		message = `The Jobs API ${problem.quotaExceeded} allowance for this period is used up`;
		description = `Trying again will not help until the period resets or the plan changes. See usage and plans at ${LINKS.billing}`;
	} else if (status === 429) {
		message = 'The Jobs API rate limit was reached';
		description =
			retryAfterSeconds === undefined
				? `Wait before trying again. Limits per plan: ${LINKS.errors}`
				: `Try again in ${retryAfterSeconds} seconds. Limits per plan: ${LINKS.errors}`;
	} else if (TRANSIENT_STATUSES.has(status)) {
		message =
			status === 504
				? 'The Jobs API search ran past its time limit'
				: 'The Jobs API is temporarily unavailable';
		description =
			status === 504
				? `Narrow the filters or the time window, then try again. Reference: ${LINKS.errors}`
				: `Try again shortly. These failed requests are not counted toward your plan. Reference: ${LINKS.errors}`;
	} else {
		message = withDetail(`The Jobs API answered with status ${status}`, problem.detail);
		description = `Error reference: ${LINKS.errors}`;
	}

	// Only the status and the server's own message are handed over: never the
	// request, so the API key cannot end up in an error, a log or the output.
	const errorResponse: JsonObject = { status };
	if (problem.detail !== undefined) errorResponse.detail = problem.detail;
	if (problem.quotaExceeded !== undefined) errorResponse.quota_exceeded = problem.quotaExceeded;

	return new NodeApiError(context.getNode(), errorResponse, {
		message,
		description,
		httpCode: String(status),
		itemIndex,
	});
}

function networkErrorCode(error: unknown): string | undefined {
	if (!isRecord(error)) return undefined;
	if (typeof error.code === 'string') return error.code;
	const cause = error.cause;
	if (isRecord(cause) && typeof cause.code === 'string') return cause.code;
	return undefined;
}

/**
 * Sends one GET request to The Jobs API and returns the parsed body.
 *
 * Rate limits and transient failures are tried again a bounded number of
 * times. Every other failure becomes a NodeApiError that says what to do next.
 */
export async function theJobsApiRequest(
	this: IExecuteFunctions | IPollFunctions,
	itemIndex: number,
	path: string,
	qs: IDataObject,
	notFoundMessage?: string,
): Promise<unknown> {
	const options: IHttpRequestOptions = {
		method: 'GET',
		url: `${BASE_URL}${path}`,
		qs,
		headers: { Accept: 'application/json' },
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		timeout: REQUEST_TIMEOUT_MS,
	};

	let rateLimitRetries = 0;
	let transientRetries = 0;

	for (;;) {
		let response: FullResponse;
		try {
			response = (
				path === '/v1/demo/jobs'
					? await this.helpers.httpRequest(options)
					: await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL_TYPE, options)
			) as FullResponse;
		} catch (error) {
			if (error instanceof NodeApiError) {
				throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex });
			}
			if (error instanceof NodeOperationError) {
				throw new NodeOperationError(this.getNode(), error, { itemIndex });
			}
			const code = networkErrorCode(error);
			if (code !== undefined && TRANSIENT_NETWORK_CODES.has(code)) {
				if (transientRetries < MAX_TRANSIENT_RETRIES) {
					transientRetries++;
					await timing.wait(1000 * 2 ** (transientRetries - 1));
					continue;
				}
				throw new NodeApiError(
					this.getNode(),
					// Not under the key "code": n8n would swap the message below for
					// its own generic wording.
					{ network_error: code },
					{
						message: 'The Jobs API could not be reached',
						description: `The connection failed or timed out (${code}). Try again shortly.`,
						itemIndex,
					},
				);
			}
			// Anything else, such as a missing credential: pass on the message only.
			const reason =
				isRecord(error) && typeof error.message === 'string' && error.message !== ''
					? error.message
					: 'The request to The Jobs API failed';
			throw new NodeOperationError(this.getNode(), reason, { itemIndex });
		}

		if (!isRecord(response) || typeof response.statusCode !== 'number') {
			throw new NodeOperationError(this.getNode(), 'The Jobs API gave an unreadable answer', {
				itemIndex,
			});
		}

		const status = response.statusCode;
		const body = parseBody(response.body);
		if (status >= 200 && status < 300) return body;

		const problem = readProblem(body);
		const retryAfterSeconds = readRetryAfterSeconds(response.headers);

		if (status === 429 && problem.quotaExceeded === undefined) {
			const waitSeconds = retryAfterSeconds ?? 1;
			if (rateLimitRetries < MAX_RATE_LIMIT_RETRIES && waitSeconds <= MAX_RETRY_AFTER_SECONDS) {
				rateLimitRetries++;
				await timing.wait(waitSeconds * 1000);
				continue;
			}
		} else if (TRANSIENT_STATUSES.has(status)) {
			const waitSeconds = retryAfterSeconds ?? 2 ** transientRetries;
			if (transientRetries < MAX_TRANSIENT_RETRIES && waitSeconds <= MAX_RETRY_AFTER_SECONDS) {
				transientRetries++;
				await timing.wait(waitSeconds * 1000);
				continue;
			}
		}

		if (path === '/v1/demo/jobs') {
			const message =
				isRecord(body) && typeof body.error === 'string'
					? body.error
					: 'Could not load the free US sample';
			throw new NodeApiError(
				this.getNode(),
				{ status },
				{
					message,
					httpCode: String(status),
					itemIndex,
					description:
						retryAfterSeconds === undefined
							? 'See https://thejobsapi.com/docs#us-preview'
							: `Retry after ${retryAfterSeconds} seconds.`,
				},
			);
		}
		throw buildApiError(this, itemIndex, status, problem, retryAfterSeconds, notFoundMessage);
	}
}
