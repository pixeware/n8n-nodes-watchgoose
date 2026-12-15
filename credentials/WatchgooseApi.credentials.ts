import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class WatchgooseApi implements ICredentialType {
	name = 'watchgooseApi';

	displayName = 'Watchgoose API';

	icon: Icon = {
		light: 'file:../icons/watchgoose.svg',
		dark: 'file:../icons/watchgoose.dark.svg',
	};

	documentationUrl = 'https://watchgoose.com/docs/api/';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: {
				password: true,
			},
			required: true,
			default: '',
			placeholder: 'e.g. hcw_yourProjectApiKey',
			description:
				'Project API key from Watchgoose Project Settings → API Access (use hcw_... for read-write or hcr_... for read-only)',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			required: true,
			default: 'https://watchgoose.com',
			placeholder: 'e.g. https://watchgoose.com',
			description: 'Base URL of the Watchgoose server without a trailing slash',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-Api-Key': '={{$credentials.apiKey}}',
				Accept: 'application/json',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
			url: '/api/v3/checks/',
			method: 'GET',
		},
	};
}
