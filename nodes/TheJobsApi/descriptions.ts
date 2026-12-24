import type { INodeProperties } from 'n8n-workflow';

const showForSearch = {
	hide: { access: ['sample'] },
	show: { resource: ['job'], operation: ['search'] },
};
const showForGet = {
	hide: { access: ['sample'] },
	show: { resource: ['job'], operation: ['get'] },
};

const showForSample = { show: { access: ['sample'] } };
export const accessFields: INodeProperties[] = [
	{
		displayName: 'Access',
		name: 'access',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Try with Free Sample Jobs',
				value: 'sample',
				description: 'Use the shared US sample without credentials or account usage',
			},
			{
				name: 'Connect Your Account',
				value: 'account',
				description: 'Use your API key for full search and lookup by ID',
			},
		],
		default: 'account',
	},
	{
		displayName:
			'Sample jobs are shared US postings refreshed daily at midnight UTC. No API key is sent and no account usage is charged.',
		name: 'sampleNotice',
		type: 'notice',
		default: '',
		displayOptions: showForSample,
	},
	{
		displayName: 'Sample Limit',
		name: 'sampleLimit',
		type: 'number',
		default: 3,
		typeOptions: { minValue: 1 },
		displayOptions: showForSample,
		description: 'Max number of sample results to return',
	},
	{
		displayName: 'Sample Filters',
		name: 'sampleFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: showForSample,
		options: [
			{
				displayName: 'Remote',
				name: 'remote',
				type: 'boolean',
				default: true,
				description: 'Whether to include only remote jobs or only non-remote jobs',
			},
			{
				displayName: 'State',
				name: 'state',
				type: 'string',
				default: '',
				placeholder: 'e.g. TX',
				description: 'Two-letter US state code',
			},
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				default: '',
				placeholder: 'e.g. nurse',
				description: 'Text to match anywhere in the job title',
			},
		],
	},
];

export const jobOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { hide: { access: ['sample'] }, show: { resource: ['job'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Get one job by its ID, with its full description',
				action: 'Get a job',
			},
			{
				name: 'Search',
				value: 'search',
				description: 'Search active jobs in one country, newest first',
				action: 'Search jobs',
			},
		],
		default: 'search',
	},
];

export const jobSearchFields: INodeProperties[] = [
	{
		displayName:
			'Every job returned and every request counts toward your plan. See <a href="https://thejobsapi.com/pricing" target="_blank">plans and the free trial</a>.',
		name: 'usageNotice',
		type: 'notice',
		default: '',
		displayOptions: showForSearch,
	},
	{
		displayName: 'Country',
		name: 'country',
		type: 'options',
		displayOptions: showForSearch,
		options: [
			{ name: 'Australia', value: 'AU' },
			{ name: 'Canada', value: 'CA' },
			{ name: 'Germany', value: 'DE' },
			{ name: 'United Kingdom', value: 'GB' },
			{ name: 'United States', value: 'US' },
		],
		default: 'US',
		description: 'The country to search. Each search reads one country.',
	},
	{
		displayName: 'Search',
		name: 'query',
		type: 'string',
		displayOptions: showForSearch,
		default: '',
		placeholder: 'e.g. "software engineer" -senior',
		description:
			'Words to find in the title, employer and description. All words must match unless you use OR. You can also use "an exact phrase", -exclude and prefix*. See the <a href="https://thejobsapi.com/docs/jobs" target="_blank">search reference</a>.',
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		displayOptions: showForSearch,
		default: false,
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		displayOptions: { ...showForSearch, show: { ...showForSearch.show, returnAll: [false] } },
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		displayOptions: showForSearch,
		default: {},
		options: [
			{
				displayName: 'City',
				name: 'city',
				type: 'string',
				default: '',
				placeholder: 'e.g. Toronto, ON',
				description:
					'A city in the chosen country, ideally with its state, province or region: "Houston, TX", "Glasgow, Scotland", "München"',
			},
			{
				displayName: 'Employment Types',
				name: 'employmentTypes',
				type: 'multiOptions',
				options: [
					{ name: 'Contractor', value: 'CONTRACTOR' },
					{ name: 'Full Time', value: 'FULL_TIME' },
					{ name: 'Intern', value: 'INTERN' },
					{ name: 'Part Time', value: 'PART_TIME' },
					{ name: 'Per Diem', value: 'PER_DIEM' },
					{ name: 'Temporary', value: 'TEMPORARY' },
					{ name: 'Volunteer', value: 'VOLUNTEER' },
				],
				default: [],
				description: 'Only jobs of any of these types',
			},
			{
				displayName: 'First Seen Within',
				name: 'window',
				type: 'options',
				options: [
					{ name: 'Last 24 Hours', value: '24h' },
					{ name: 'Last 30 Days', value: '30d' },
					{ name: 'Last 6 Months', value: '6m' },
					{ name: 'Last 7 Days', value: '7d' },
					{ name: 'Last Hour', value: '1h' },
				],
				default: '24h',
				description: 'Only jobs The Jobs API first collected within this time',
			},
			{
				displayName: 'Has Salary',
				name: 'hasSalary',
				type: 'boolean',
				default: true,
				description:
					'Whether to return only jobs with a salary stated by the employer (on) or only jobs without one (off)',
			},
			{
				displayName: 'Remote',
				name: 'remote',
				type: 'boolean',
				default: true,
				description: 'Whether to return only remote jobs (on) or to leave remote jobs out (off)',
			},
			{
				displayName: 'Sources',
				name: 'sources',
				type: 'string',
				default: '',
				placeholder: 'e.g. workday,greenhouse',
				description: 'Only jobs from these source systems, comma-separated (up to 100)',
			},
			{
				displayName: 'States, Provinces or Regions',
				name: 'regions',
				type: 'string',
				default: '',
				placeholder: 'e.g. NY,TX',
				description:
					'Codes or names, comma-separated: US states (NY,TX), Canadian provinces (ON,BC), UK nations (ENG,SCT), Australian states (NSW,VIC) or German Länder (BY,NW)',
			},
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				default: '',
				placeholder: 'e.g. engineer -senior',
				description:
					'Words to find in the job title only. Uses the same syntax as Search: OR, "an exact phrase", -exclude and prefix*.',
			},
		],
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: showForSearch,
		default: {},
		options: [
			{
				displayName: 'Description',
				name: 'description',
				type: 'options',
				options: [
					{ name: 'Both', value: 'both', description: 'Add description_text and description_html' },
					{ name: 'HTML', value: 'html', description: 'Add description_html' },
					{ name: 'None', value: 'none', description: 'Leave the description out' },
					{ name: 'Text', value: 'text', description: 'Add description_text' },
				],
				default: 'text',
				description: 'Which job description fields to add to each job',
			},
			{
				displayName: 'Include Organization',
				name: 'includeOrganization',
				type: 'boolean',
				default: true,
				description: 'Whether to add organization_id and a short employer profile to each job',
			},
			{
				displayName: 'Include Source Fields',
				name: 'sourceFields',
				type: 'boolean',
				default: true,
				description:
					'Whether to add the extra fields the employer published, such as department or qualifications',
			},
			{
				displayName: 'Max Requests',
				name: 'maxRequests',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description:
					'The most requests one search may make. A page holds up to 1,000 jobs, and can be short or empty while more results remain, so this bounds a search that would otherwise keep paging.',
			},
		],
	},
];

export const jobGetFields: INodeProperties[] = [
	{
		displayName: 'Job ID',
		name: 'jobId',
		type: 'string',
		required: true,
		displayOptions: showForGet,
		default: '',
		placeholder: 'e.g. 1834',
		description: 'The number that identifies the job, taken from a search result',
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: showForGet,
		default: {},
		options: [
			{
				displayName: 'Include Organization',
				name: 'includeOrganization',
				type: 'boolean',
				default: true,
				description: 'Whether to add organization_id and a short employer profile to the job',
			},
		],
	},
];
