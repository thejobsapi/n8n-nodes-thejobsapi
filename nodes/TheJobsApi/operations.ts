import { cityValue } from './cities';
import { NodeOperationError, type IDataObject, type IExecuteFunctions } from 'n8n-workflow';
import { isRecord, theJobsApiRequest } from './transport';

/** The API returns at most this many jobs in one page. */
export const MAX_PAGE_SIZE = 1000;
export const DEFAULT_MAX_REQUESTS = 50;

const COUNTRIES = ['US', 'CA', 'GB', 'AU', 'DE'];

/** The API has one region parameter per country. */
const REGION_PARAMETER: Record<string, string> = {
	US: 'state',
	CA: 'province',
	GB: 'region',
	AU: 'region',
	DE: 'region',
};

function fail(
	context: IExecuteFunctions,
	itemIndex: number,
	message: string,
	description?: string,
): never {
	throw new NodeOperationError(context.getNode(), message, { itemIndex, description });
}

function readCountry(context: IExecuteFunctions, itemIndex: number): string {
	const raw = context.getNodeParameter('country', itemIndex, 'US');
	const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
	const country = value === 'UK' ? 'GB' : value;
	if (!COUNTRIES.includes(country)) {
		fail(
			context,
			itemIndex,
			`The Jobs API does not cover the country "${String(raw).slice(0, 40)}"`,
			'Use US, CA, GB, AU or DE. Each search reads one country. Reference: https://thejobsapi.com/docs/jobs',
		);
	}
	return country;
}

function readPositiveInteger(
	context: IExecuteFunctions,
	itemIndex: number,
	label: string,
	raw: unknown,
): number {
	const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
		fail(context, itemIndex, `${label} must be a whole number of 1 or more`);
	}
	return value;
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

/** Turns "ON, BC" or ['ON', 'BC'] into "ON,BC". */
function list(value: unknown): string {
	const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
	return parts
		.map((part) => text(part))
		.filter((part) => part !== '')
		.join(',');
}

function buildSearchQuery(context: IExecuteFunctions, itemIndex: number): IDataObject {
	const country = readCountry(context, itemIndex);
	const filters = context.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	const options = context.getNodeParameter('options', itemIndex, {}) as IDataObject;
	const qs: IDataObject = { country };

	const query = text(context.getNodeParameter('query', itemIndex, ''));
	if (query !== '') qs.q = query;

	const title = text(filters.title);
	if (title !== '') qs.title = title;

	const city = cityValue(filters.city);
	if (city !== '') qs.city = city;

	const regions = list(filters.regions);
	if (regions !== '') qs[REGION_PARAMETER[country]] = regions;

	const sources = list(filters.sources);
	if (sources !== '') qs.source = sources;

	const employmentTypes = list(filters.employmentTypes);
	if (employmentTypes !== '') qs.employment_type = employmentTypes;

	if (typeof filters.remote === 'boolean') qs.remote = filters.remote;
	if (typeof filters.hasSalary === 'boolean') qs.has_salary = filters.hasSalary;

	const window = text(filters.window);
	if (window !== '') qs.window = window;

	const description = text(options.description);
	if (description !== '' && description !== 'none') qs.description = description;

	if (options.includeOrganization === true) qs.include_organization = true;
	if (options.sourceFields === true) qs.source_fields = true;

	return qs;
}

function sampleQuery(context: IExecuteFunctions, itemIndex: number): IDataObject {
	const filters = context.getNodeParameter('sampleFilters', itemIndex, {}) as IDataObject;
	const title = text(filters.title);
	const state = text(filters.state).toUpperCase();
	if (title.length > 100)
		fail(context, itemIndex, 'Use at most 100 characters for the sample title');
	if (state && !/^[A-Z]{2}$/.test(state))
		fail(context, itemIndex, 'Use a two-letter US state code');
	const query: IDataObject = {};
	if (title) query.title = title;
	const city = cityValue(filters.city);
	if (city) query.city = city;
	if (state) query.state = state;
	if (typeof filters.remote === 'boolean') query.remote = filters.remote;
	return query;
}

function addHint(context: IExecuteFunctions, message: string): void {
	// Older n8n versions have no execution hints: the node still works there.
	if (typeof context.addExecutionHints === 'function') {
		context.addExecutionHints({ message, location: 'outputPane' });
	}
}

/**
 * Searches jobs for one input item, following `next_cursor` until it is null,
 * the limit is reached or the request bound is used up.
 */
export async function searchJobs(
	this: IExecuteFunctions,
	itemIndex: number,
	sample = false,
): Promise<IDataObject[]> {
	const baseQuery = sample ? sampleQuery(this, itemIndex) : buildSearchQuery(this, itemIndex);
	const options = sample ? {} : (this.getNodeParameter('options', itemIndex, {}) as IDataObject);
	const returnAll = !sample && this.getNodeParameter('returnAll', itemIndex, false) === true;
	const limit = returnAll
		? Number.POSITIVE_INFINITY
		: readPositiveInteger(
				this,
				itemIndex,
				'Limit',
				sample
					? this.getNodeParameter('sampleLimit', itemIndex, 3)
					: this.getNodeParameter('limit', itemIndex, 50),
			);
	const maxRequests = readPositiveInteger(
		this,
		itemIndex,
		'Max Requests',
		options.maxRequests ?? DEFAULT_MAX_REQUESTS,
	);

	const jobs: IDataObject[] = [];
	const seenIds = new Set<string>();
	let cursor: string | undefined;
	let requests = 0;
	let skipped = 0;
	let moreRemain = false;

	while (jobs.length < limit) {
		if (requests >= maxRequests) {
			moreRemain = true;
			break;
		}

		const qs: IDataObject = {
			...baseQuery,
			limit: Math.min(sample ? 100 : MAX_PAGE_SIZE, limit - jobs.length),
		};
		if (cursor !== undefined) qs.cursor = cursor;

		const page = await theJobsApiRequest.call(
			this,
			itemIndex,
			sample ? '/v1/demo/jobs' : '/v1/jobs',
			qs,
		);
		requests++;

		if (!isRecord(page) || !Array.isArray(page.jobs)) {
			fail(
				this,
				itemIndex,
				'The Jobs API gave an answer without a list of jobs',
				'Expected an object with a "jobs" array. Reference: https://thejobsapi.com/docs/jobs',
			);
		}

		if (sample && requests === 1 && isRecord(page.sample) && typeof page.sample.size === 'number') {
			addHint(
				this,
				`Searching a shared sample of ${page.sample.size} US jobs. It refreshes daily at midnight UTC.`,
			);
		}
		for (const job of page.jobs as unknown[]) {
			// One broken record must not lose the rest of the page.
			if (!isRecord(job)) {
				skipped++;
				continue;
			}
			const id = job.id;
			if (typeof id === 'string' || typeof id === 'number') {
				const key = String(id);
				if (seenIds.has(key)) continue;
				seenIds.add(key);
			}
			if (jobs.length < limit) jobs.push(job);
		}

		// A page can be short or empty while more results remain: only a null
		// cursor ends the search.
		const next = page.next_cursor;
		const nextCursor =
			typeof next === 'string' && next !== ''
				? next
				: typeof next === 'number'
					? String(next)
					: undefined;
		if (nextCursor === undefined) break;
		if (nextCursor === cursor) {
			fail(this, itemIndex, 'The Jobs API returned the same cursor twice, so paging was stopped');
		}
		cursor = nextCursor;
	}

	if (moreRemain) {
		addHint(
			this,
			`Stopped after ${requests} requests with ${jobs.length} jobs, and more results remain. Raise "Max Requests" under Options or narrow the search.`,
		);
	}
	if (skipped > 0) {
		addHint(this, `Left out ${skipped} records that were not job objects.`);
	}

	return jobs;
}

/** Gets one job by its numeric ID. */
export async function getJob(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const raw = this.getNodeParameter('jobId', itemIndex, '');
	const jobId = typeof raw === 'number' ? String(raw) : text(raw);
	if (!/^\d{1,19}$/.test(jobId)) {
		fail(
			this,
			itemIndex,
			'Job ID must be a number',
			'Use the "id" field of a job returned by a search.',
		);
	}

	const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;
	const qs: IDataObject = {};
	if (options.includeOrganization === true) qs.include_organization = true;

	const job = await theJobsApiRequest.call(
		this,
		itemIndex,
		`/v1/jobs/${jobId}`,
		qs,
		`The Jobs API has no job with ID ${jobId}`,
	);
	if (!isRecord(job)) {
		fail(this, itemIndex, 'The Jobs API gave an answer that is not a job');
	}
	return job;
}
