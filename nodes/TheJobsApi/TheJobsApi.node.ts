import { cityMethods } from './cities';
import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';
import { accessFields, jobGetFields, jobOperations, jobSearchFields } from './descriptions';
import { getJob, searchJobs } from './operations';

export class TheJobsApi implements INodeType {
	methods = cityMethods;
	description: INodeTypeDescription = {
		displayName: 'The Jobs API',
		name: 'theJobsApi',
		icon: {
			light: 'file:../../icons/thejobsapi.svg',
			dark: 'file:../../icons/thejobsapi.dark.svg',
		},
		group: ['input'],
		version: 1,
		subtitle:
			'={{$parameter["access"] === "sample" ? "Sample US jobs" : $parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Search job postings in the United States, Canada, the United Kingdom, Australia and Germany',
		defaults: {
			name: 'The Jobs API',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'theJobsApi',
				required: true,
				displayOptions: { hide: { access: ['sample'] } },
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Job',
						value: 'job',
					},
				],
				default: 'job',
			},
			...accessFields,
			...jobOperations,
			...jobSearchFields,
			...jobGetFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const sample = this.getNodeParameter('access', i, 'account') === 'sample';
				const operation = sample ? 'search' : (this.getNodeParameter('operation', i) as string);

				if (resource !== 'job') {
					throw new NodeOperationError(this.getNode(), `Unknown resource "${resource}"`, {
						itemIndex: i,
					});
				}

				if (operation === 'search') {
					const jobs = await searchJobs.call(this, i, sample);
					for (const job of jobs) {
						returnData.push({ json: job, pairedItem: { item: i } });
					}
				} else if (operation === 'get') {
					const job = await getJob.call(this, i);
					returnData.push({ json: job, pairedItem: { item: i } });
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${operation}"`, {
						itemIndex: i,
					});
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				// Both constructors return an error of their own class unchanged.
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
