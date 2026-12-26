import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type INodeType,
	type INodeTypeDescription,
	type INodeExecutionData,
	type IPollFunctions,
} from 'n8n-workflow';
import { cityField, cityMethods, cityValue } from './cities';
import { isRecord, theJobsApiRequest } from './transport';
import { jobSearchFields } from './descriptions';

const activePolls = new Set<string>();
const country = jobSearchFields.find((field) => field.name === 'country')!;
const forAccount = { show: { access: ['account'] } };
const forSearch = { hide: { event: ['changes'] } };
function invalid(ctx: IPollFunctions, message: string): never {
	throw new NodeOperationError(ctx.getNode(), message);
}
function jobId(ctx: IPollFunctions, job: unknown): number {
	const id = isRecord(job) ? Number(job.id) : 0;
	if (!Number.isSafeInteger(id) || id < 1)
		invalid(ctx, 'Missing or invalid job ID. The saved position has not changed.');
	return id;
}
function position(ctx: IPollFunctions, value: unknown): number {
	if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)))
		invalid(ctx, 'Enter a valid changes cursor from next_since');
	return Number(value);
}

async function readChanges(
	ctx: IPollFunctions,
	state: IDataObject,
	manual: boolean,
	market: string,
	limit: number,
): Promise<IDataObject[]> {
	const start = position(ctx, ctx.getNodeParameter('since', ''));
	const scope = JSON.stringify(['changes', market, start]);
	const since = state.scope === scope && !manual ? position(ctx, state.since) : start;
	const page = await theJobsApiRequest.call(ctx, 0, '/v1/changes', {
		country: market,
		since: String(since),
		limit,
		description: 'text',
		source_fields: false,
	});
	if (!isRecord(page) || !Array.isArray(page.changes))
		invalid(ctx, 'Expected a page of job changes');
	const rows: IDataObject[] = [];
	let last = since;
	for (const change of page.changes) {
		if (
			!isRecord(change) ||
			!isRecord(change.job) ||
			!['created', 'updated', 'expired', 'excluded'].includes(String(change.kind))
		)
			invalid(ctx, 'Invalid job change');
		const seq = position(ctx, change.seq);
		if (seq <= last) invalid(ctx, 'Expected changes in ascending sequence order');
		jobId(ctx, change.job);
		rows.push({
			...change.job,
			change_kind: change.kind,
			change_seq: String(seq),
			change_at: change.at,
		});
		last = seq;
	}
	if (position(ctx, page.next_since) !== last || (page.more === true && last === since))
		invalid(ctx, 'Invalid changes cursor');
	if (!manual) {
		state.scope = scope;
		state.since = String(last);
	}
	return rows;
}

async function readNew(
	ctx: IPollFunctions,
	state: IDataObject,
	manual: boolean,
	sample: boolean,
	market: string,
	limit: number,
): Promise<IDataObject[]> {
	const filter = ctx.getNodeParameter('filters', {}) as IDataObject;
	const title = String(filter.title ?? '').trim();
	const city = cityValue(filter.city);
	const filters: IDataObject = {};
	if (title) filters.title = title;
	if (city) filters.city = city;
	const scope = JSON.stringify([sample ? 'sample' : 'new', market, filters, sample ? limit : null]);
	const resume = !manual && state.scope === scope;
	const floor = resume ? Number(state.floor) : 0;
	const cursor = resume && typeof state.cursor === 'string' ? state.cursor : undefined;
	const params: IDataObject = { ...filters, limit };
	if (!sample) {
		params.country = market;
		params.description = 'text';
		if (!resume && !manual) params.limit = 1;
		if (cursor) params.cursor = cursor;
	}
	const page = await theJobsApiRequest.call(ctx, 0, sample ? '/v1/demo/jobs' : '/v1/jobs', params);
	if (!isRecord(page) || !Array.isArray(page.jobs)) invalid(ctx, 'Expected a page of jobs');
	const unique = new Map<number, IDataObject>();
	for (const job of page.jobs) {
		if (!isRecord(job)) invalid(ctx, 'Invalid job record');
		unique.set(jobId(ctx, job), job);
	}
	if (manual) return [...unique.values()];
	if (sample) {
		const seen = new Set(resume && Array.isArray(state.sampleIds) ? state.sampleIds : []);
		state.sampleIds = [...unique.keys()];
		state.scope = scope;
		return [...unique].filter(([id]) => !seen.has(id)).map(([, job]) => job);
	}
	// /jobs is ordered by descending catalogue ID. Keep the old boundary until
	// every page above it has been read, even when an intermediate page is empty.
	const next = page.next_cursor;
	if (next !== null && (typeof next !== 'string' || !next || next === cursor))
		invalid(ctx, 'Invalid or repeated search cursor');
	const top = Math.max(floor, resume ? Number(state.top) : 0, ...unique.keys());
	const initializing = !resume || state.initializing === true;
	const done =
		next === null ||
		(initializing && unique.size > 0) ||
		[...unique.keys()].some((id) => id <= floor);
	const ceiling = cursor ? Number(state.ceiling) : Infinity;
	const output = initializing
		? []
		: [...unique].filter(([id]) => id > floor && id < ceiling).map(([, job]) => job);
	state.scope = scope;
	state.floor = done ? top : floor;
	state.top = top;
	state.initializing = initializing && !done;
	state.cursor = done ? null : next;
	state.ceiling = done ? null : Math.min(ceiling, ...unique.keys(), Number.MAX_SAFE_INTEGER);
	return output;
}

export class TheJobsApiTrigger implements INodeType {
	methods = cityMethods;
	description: INodeTypeDescription = {
		displayName: 'The Jobs API Trigger',
		name: 'theJobsApiTrigger',
		subtitle:
			'={{$parameter["access"] === "sample" ? "Sample US jobs" : $parameter["event"] === "changes" ? "Job Change" : "New Job"}}',
		icon: {
			light: 'file:../../icons/thejobsapi.svg',
			dark: 'file:../../icons/thejobsapi.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		description: 'Start a workflow for new jobs or changes to a job board',
		defaults: { name: 'The Jobs API Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'theJobsApi', required: true, displayOptions: forAccount }],
		properties: [
			{
				displayName: 'Access',
				name: 'access',
				required: true,
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Try with Free Sample Jobs', value: 'sample' },
					{ name: 'Connect Your Account', value: 'account' },
				],
				default: 'sample',
			},
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'New Job', value: 'new' },
					{ name: 'Job Change', value: 'changes', displayOptions: forAccount },
				],
				default: 'new',
			},
			{
				displayName:
					'The daily US sample uses no key. The first poll returns the selected sample jobs.',
				name: 'sampleNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { access: ['sample'] } },
			},
			{ ...country, displayOptions: forAccount },
			{
				displayName: 'Starting Cursor',
				name: 'since',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. 1202',
				description:
					'Saved next_since value for this country. Enter 0 only to replay retained history. Every event counts toward your plan.',
				displayOptions: { show: { event: ['changes'], access: ['account'] } },
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: forSearch,
				options: [
					cityField,
					{
						displayName: 'Title',
						name: 'title',
						type: 'string',
						default: '',
						placeholder: 'e.g. nurse',
					},
				],
			},
			{
				displayName: 'Batch Size',
				name: 'batchSize',
				required: true,
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 10,
				description:
					'Maximum jobs or changes per poll. Live New Job starts after the newest current match. Manual tests return a preview without advancing the cursor.',
			},
		],
	};
	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const manual = this.getMode() === 'manual';
		const key = JSON.stringify([this.getWorkflow().id, this.getNode().id]);
		if (!manual && activePolls.has(key)) return null;
		if (!manual) activePolls.add(key);
		try {
			const sample = this.getNodeParameter('access', 'sample') === 'sample';
			const market = sample ? 'US' : String(this.getNodeParameter('country', 'US'));
			if (!['CA', 'US', 'GB', 'AU', 'DE'].includes(market))
				invalid(this, 'Choose a supported country');
			const limit = Number(this.getNodeParameter('batchSize', 10));
			if (!Number.isInteger(limit) || limit < 1 || limit > 100)
				invalid(this, 'Batch Size must be between 1 and 100');
			const state = this.getWorkflowStaticData('node');
			this.declareBoundedPoll?.();
			const jobs =
				!sample && this.getNodeParameter('event', 'new') === 'changes'
					? await readChanges(this, state, manual, market, limit)
					: await readNew(this, state, manual, sample, market, limit);
			return jobs.length
				? [jobs.map((job) => ({ json: { ...job, job_source: sample ? 'sample' : 'account' } }))]
				: null;
		} finally {
			if (!manual) activePolls.delete(key);
		}
	}
}
