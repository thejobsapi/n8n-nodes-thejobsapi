import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class TheJobsApi implements ICredentialType {
	name = 'theJobsApi';

	displayName = 'The Jobs API';

	icon: Icon = {
		light: 'file:../icons/thejobsapi.svg',
		dark: 'file:../icons/thejobsapi.dark.svg',
	};

	documentationUrl = 'https://thejobsapi.com/docs/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Create a key on the <a href="https://thejobsapi.com/dashboard/keys" target="_blank">API keys</a> page. The Jobs API is a paid service with a <a href="https://thejobsapi.com/sign-up" target="_blank">14-day free trial</a>.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// GET /v1/stats checks the key with one request and returns no job records,
	// so testing a credential does not use up the plan's job allowance.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.thejobsapi.com',
			url: '/v1/stats',
			method: 'GET',
		},
	};
}
