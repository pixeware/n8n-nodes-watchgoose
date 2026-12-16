import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import type { WatchgooseCheck, WatchgooseFlip } from './GenericFunctions';
import {
	assertValidCheckIdentifier,
	CHECK_ID_REGEX_SOURCE,
	formatCheckOutput,
	getWatchgooseBaseUrl,
	resolveCheckUuid,
	sanitizeIdentifierToUniqueKey,
	sanitizePingOutput,
	searchChecks,
	sendWatchgoosePing,
	watchgooseApiRequest,
	watchgooseApiTextRequest,
} from './GenericFunctions';

const checkResourceLocator: INodeProperties = {
	displayName: 'Check',
	name: 'checkId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	description: 'The Watchgoose check to operate on',
	displayOptions: {
		show: {
			resource: ['check'],
			operation: [
				'delete',
				'get',
				'getFlips',
				'getPingBody',
				'getPings',
				'pause',
				'resume',
				'update',
			],
		},
	},
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a check...',
			typeOptions: {
				searchListMethod: 'searchChecks',
				searchable: true,
			},
		},
		{
			displayName: 'By Key or UUID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 22fcf0cd2cf07841d4214d6a14b2b28c1e15be24',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: CHECK_ID_REGEX_SOURCE,
						errorMessage:
							'Must be a 40-character lowercase hex unique_key or a 36-character UUID',
					},
				},
			],
		},
	],
};

const pingCheckResourceLocator: INodeProperties = {
	displayName: 'Check',
	name: 'pingCheckId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	description: 'The Watchgoose check to send a heartbeat ping to (requires a read-write API key)',
	displayOptions: {
		show: {
			resource: ['ping'],
			operation: ['send'],
			targetMode: ['check'],
		},
	},
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a check...',
			typeOptions: {
				searchListMethod: 'searchChecks',
				searchable: true,
			},
		},
		{
			displayName: 'By Key or UUID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 22fcf0cd2cf07841d4214d6a14b2b28c1e15be24',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: CHECK_ID_REGEX_SOURCE,
						errorMessage:
							'Must be a 40-character lowercase hex unique_key or a 36-character UUID',
					},
				},
			],
		},
	],
};

export class Watchgoose implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Watchgoose',
		name: 'watchgoose',
		icon: { light: 'file:watchgoose.svg', dark: 'file:watchgoose.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Monitor cron jobs, scheduled workflows, AI agents, and backups with Watchgoose heartbeats',
		defaults: {
			name: 'Watchgoose',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'watchgooseApi',
				required: true,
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
						name: 'Channel',
						value: 'channel',
					},
					{
						name: 'Check',
						value: 'check',
					},
					{
						name: 'Ping',
						value: 'ping',
					},
				],
				default: 'check',
			},

			// ----------------------------------
			//         Check Operations
			// ----------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['check'],
					},
				},
				options: [
					{
						name: 'Create',
						value: 'create',
						description: 'Create a new heartbeat check',
						action: 'Create check',
					},
					{
						name: 'Create or Update',
						value: 'upsert',
						description:
							'Create a new check, or update the current one if it already exists (upsert)',
						action: 'Create or update check',
					},
					{
						name: 'Delete',
						value: 'delete',
						description: 'Permanently delete a check and its history',
						action: 'Delete check',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Retrieve a single check by unique key or UUID',
						action: 'Get check',
					},
					{
						name: 'Get Flips',
						value: 'getFlips',
						description:
							'Retrieve binary status-change records (up=1 became up; up=0 left up to down, paused, or new)',
						action: 'Get flips for check',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Retrieve many checks in the project',
						action: 'Get many checks',
					},
					{
						name: 'Get Ping Body',
						value: 'getPingBody',
						description: 'Retrieve the logged plain-text diagnostic body of a specific ping',
						action: 'Get ping body for check',
					},
					{
						name: 'Get Pings',
						value: 'getPings',
						description:
							'Retrieve recent logged pings for a check (up to plan retention limit, max 1,000 per request)',
						action: 'Get pings for check',
					},
					{
						name: 'Pause',
						value: 'pause',
						description: 'Pause monitoring for a check',
						action: 'Pause check',
					},
					{
						name: 'Resume',
						value: 'resume',
						description: 'Resume monitoring for a paused check',
						action: 'Resume check',
					},
					{
						name: 'Update',
						value: 'update',
						description: 'Update an existing check',
						action: 'Update check',
					},
				],
				default: 'getAll',
			},

			// ----------------------------------
			//         Ping Operations
			// ----------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['ping'],
					},
				},
				options: [
					{
						name: 'Send',
						value: 'send',
						description: 'Send a start, success, fail, exit-status, or log heartbeat signal',
						action: 'Send heartbeat ping',
					},
				],
				default: 'send',
			},

			// ----------------------------------
			//        Channel Operations
			// ----------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['channel'],
					},
				},
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Retrieve configured notification channels in the project',
						action: 'Get many channels',
					},
				],
				default: 'getAll',
			},

			// ----------------------------------
			//         Check Fields
			// ----------------------------------
			checkResourceLocator,

			{
				displayName: 'Ping Number',
				name: 'pingNumber',
				type: 'number',
				required: true,
				default: 1,
				typeOptions: {
					minValue: 1,
				},
				description: 'Sequential ping number (n) from Get Pings whose body to fetch',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getPingBody'],
					},
				},
			},

			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. Nightly Database Backup',
				description: 'Human-readable name for the heartbeat check',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
					},
				},
			},
			{
				displayName: 'Match By',
				name: 'uniqueBy',
				type: 'multiOptions',
				required: true,
				default: ['name'],
				description: 'Fields used to match an existing check before creating a new one',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['upsert'],
					},
				},
				options: [
					{
						name: 'Grace Time',
						value: 'grace',
					},
					{
						name: 'Name',
						value: 'name',
					},
					{
						name: 'Slug',
						value: 'slug',
					},
					{
						name: 'Tags',
						value: 'tags',
					},
					{
						name: 'Timeout',
						value: 'timeout',
					},
				],
			},
			{
				displayName: 'Schedule Type',
				name: 'scheduleType',
				type: 'options',
				required: true,
				default: 'simple',
				description: 'How Watchgoose determines when the check is due',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
					},
				},
				options: [
					{
						name: 'Cron or OnCalendar Expression',
						value: 'cron',
						description: '5-field cron schedule or systemd OnCalendar expression',
					},
					{
						name: 'Simple Interval',
						value: 'simple',
						description: 'Fixed period in seconds between expected pings',
					},
				],
			},
			{
				displayName: 'Timeout (Seconds)',
				name: 'timeout',
				type: 'number',
				required: true,
				default: 86400,
				typeOptions: {
					minValue: 60,
				},
				description: 'Expected period in seconds between pings',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
						scheduleType: ['simple'],
					},
				},
			},
			{
				displayName: 'Schedule Expression',
				name: 'schedule',
				type: 'string',
				required: true,
				default: '0 2 * * *',
				placeholder: 'e.g. 0 2 * * *',
				description: '5-field cron expression or systemd OnCalendar schedule',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
						scheduleType: ['cron'],
					},
				},
			},
			{
				displayName: 'Timezone',
				name: 'tz',
				type: 'string',
				required: true,
				default: 'UTC',
				placeholder: 'e.g. Europe/London',
				description: 'IANA timezone name for evaluating the schedule expression',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
						scheduleType: ['cron'],
					},
				},
			},
			{
				displayName: 'Grace Time (Seconds)',
				name: 'grace',
				type: 'number',
				required: true,
				default: 3600,
				typeOptions: {
					minValue: 60,
				},
				description: 'Seconds a check can run late before Watchgoose sends a Down alert',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
					},
				},
			},

			// Return All / Limit for Check Get Many & Get Flips
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getAll', 'getFlips'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: {
					minValue: 1,
				},
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getAll', 'getFlips'],
						returnAll: [false],
					},
				},
			},

			// Return All / Limit for Check Get Pings (capped at 1,000 by Watchgoose API)
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getPings'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: {
					minValue: 1,
					maxValue: 1000,
				},
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getPings'],
						returnAll: [false],
					},
				},
			},

			// Return All / Limit for Channel Get Many
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: {
					show: {
						resource: ['channel'],
						operation: ['getAll'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: {
					minValue: 1,
				},
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['channel'],
						operation: ['getAll'],
						returnAll: [false],
					},
				},
			},

			// Simplify output toggle on check operations returning >10 fields
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'get', 'getAll', 'pause', 'resume', 'update', 'upsert'],
					},
				},
			},

			// Check Create / Upsert Additional Fields
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['create', 'upsert'],
					},
				},
				options: [
					{
						displayName: 'Channels',
						name: 'channels',
						type: 'string',
						default: '*',
						placeholder: 'e.g. *',
						description:
							'Comma-separated channel UUIDs or exact names to assign, "*" for all channels, or empty for none',
					},
					{
						displayName: 'Description',
						name: 'desc',
						type: 'string',
						typeOptions: {
							rows: 3,
						},
						default: '',
						placeholder: 'e.g. Runs via nightly backup workflow; escalate to on-call',
						description: 'Runbook notes or context included in Down alerts',
					},
					{
						displayName: 'Failure Keywords',
						name: 'failure_kw',
						type: 'string',
						default: '',
						placeholder: 'e.g. ERROR,FATAL',
						description: 'Comma-separated keywords that classify an incoming message as a failure',
					},
					{
						displayName: 'Filter HTTP Body',
						name: 'filter_http_body',
						type: 'boolean',
						default: false,
						description: 'Whether to apply success and failure keyword rules to HTTP POST bodies',
					},
					{
						displayName: 'Manual Resume',
						name: 'manual_resume',
						type: 'boolean',
						default: false,
						description: 'Whether a paused check ignores pings until explicitly resumed',
					},
					{
						displayName: 'POST Only',
						name: 'methods',
						type: 'boolean',
						default: false,
						description: 'Whether to accept only HTTP POST requests on the ping endpoint',
					},
					{
						displayName: 'Slug',
						name: 'slug',
						type: 'string',
						default: '',
						placeholder: 'e.g. nightly-database-backup',
						description:
							'Custom lowercase URL-friendly slug (a-z, 0-9, hyphens, underscores) used with the project ping key',
					},
					{
						displayName: 'Success Keywords',
						name: 'success_kw',
						type: 'string',
						default: '',
						placeholder: 'e.g. OK,SUCCESS',
						description: 'Comma-separated keywords that classify an incoming message as a success',
					},
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						placeholder: 'e.g. prod backup postgres',
						description: 'Space-separated tags for organizing and filtering checks',
					},
				],
			},

			// Check Update Fields
			{
				displayName: 'Update Fields',
				name: 'updateFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['update'],
					},
				},
				options: [
					{
						displayName: 'Channels',
						name: 'channels',
						type: 'string',
						default: '',
						placeholder: 'e.g. *',
						description:
							'Comma-separated channel UUIDs or exact names to assign, "*" for all channels, or empty for none',
					},
					{
						displayName: 'Description',
						name: 'desc',
						type: 'string',
						typeOptions: {
							rows: 3,
						},
						default: '',
						description: 'Updated runbook notes or description for the check',
					},
					{
						displayName: 'Grace Time (Seconds)',
						name: 'grace',
						type: 'number',
						default: 3600,
						typeOptions: {
							minValue: 60,
						},
						description: 'Seconds a check can run late before alerting',
					},
					{
						displayName: 'Manual Resume',
						name: 'manual_resume',
						type: 'boolean',
						default: false,
						description: 'Whether a paused check ignores pings until explicitly resumed',
					},
					{
						displayName: 'Name',
						name: 'name',
						type: 'string',
						default: '',
						placeholder: 'e.g. Nightly Database Backup',
						description: 'Updated name for the check',
					},
					{
						displayName: 'Schedule Expression',
						name: 'schedule',
						type: 'string',
						default: '',
						placeholder: 'e.g. 0 2 * * *',
						description:
							'5-field cron expression or systemd OnCalendar schedule (switches check to cron mode)',
					},
					{
						displayName: 'Slug',
						name: 'slug',
						type: 'string',
						default: '',
						placeholder: 'e.g. nightly-database-backup',
						description: 'Updated lowercase slug for the check (a-z, 0-9, hyphens, underscores)',
					},
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						placeholder: 'e.g. prod backup',
						description: 'Space-separated tags for the check',
					},
					{
						displayName: 'Timeout (Seconds)',
						name: 'timeout',
						type: 'number',
						default: 86400,
						typeOptions: {
							minValue: 60,
						},
						description:
							'Expected period in seconds between pings (switches check to simple interval mode)',
					},
					{
						displayName: 'Timezone',
						name: 'tz',
						type: 'string',
						default: 'UTC',
						placeholder: 'e.g. UTC',
						description: 'IANA timezone name used with Schedule Expression',
					},
				],
			},

			// Check Get Many Filters
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getAll'],
					},
				},
				options: [
					{
						displayName: 'Slug',
						name: 'slug',
						type: 'string',
						default: '',
						placeholder: 'e.g. nightly-backup',
						description: 'Filter checks matching this exact slug',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'options',
						default: 'up',
						description: 'Return only checks currently in this status',
						options: [
							{
								name: 'Down',
								value: 'down',
							},
							{
								name: 'Grace (Late)',
								value: 'grace',
							},
							{
								name: 'New (Unarmed)',
								value: 'new',
							},
							{
								name: 'Paused',
								value: 'paused',
							},
							{
								name: 'Up',
								value: 'up',
							},
						],
					},
					{
						displayName: 'Tag',
						name: 'tag',
						type: 'string',
						default: '',
						placeholder: 'e.g. prod',
						description: 'Filter checks carrying this tag',
					},
				],
			},

			// Check Get Flips Filters
			{
				displayName: 'Filters',
				name: 'flipFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: {
					show: {
						resource: ['check'],
						operation: ['getFlips'],
					},
				},
				options: [
					{
						displayName: 'End Timestamp (Unix Seconds)',
						name: 'end',
						type: 'number',
						default: 0,
						description: 'Return only flips older than this Unix timestamp in seconds',
					},
					{
						displayName: 'Lookback Window (Seconds)',
						name: 'seconds',
						type: 'number',
						default: 86400,
						typeOptions: {
							minValue: 1,
						},
						description: 'Return only flips from the last N seconds',
					},
					{
						displayName: 'Start Timestamp (Unix Seconds)',
						name: 'start',
						type: 'number',
						default: 0,
						description: 'Return only flips newer than this Unix timestamp in seconds',
					},
				],
			},

			// ----------------------------------
			//         Ping Send Fields
			// ----------------------------------
			{
				displayName: 'Target Mode',
				name: 'targetMode',
				type: 'options',
				required: true,
				default: 'check',
				description: 'How to identify the target Watchgoose check',
				displayOptions: {
					show: {
						resource: ['ping'],
						operation: ['send'],
					},
				},
				options: [
					{
						name: 'Check (From Project)',
						value: 'check',
						description: 'Select a check in the connected project using a read-write API key',
					},
					{
						name: 'Ping Key and Slug',
						value: 'slug',
						description: 'Send using a project ping key and check slug',
					},
				],
			},
			pingCheckResourceLocator,
			{
				displayName: 'Project Ping Key',
				name: 'pingKey',
				type: 'string',
				typeOptions: {
					password: true,
				},
				required: true,
				default: '',
				placeholder: 'e.g. yourProjectPingKey',
				description: 'Project ping key from Watchgoose Project Settings → API Access',
				displayOptions: {
					show: {
						resource: ['ping'],
						operation: ['send'],
						targetMode: ['slug'],
					},
				},
			},
			{
				displayName: 'Check Slug',
				name: 'pingSlug',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. nightly-backup',
				description: 'Lowercase URL-friendly slug of the target check (a-z, 0-9, hyphens, underscores)',
				displayOptions: {
					show: {
						resource: ['ping'],
						operation: ['send'],
						targetMode: ['slug'],
					},
				},
			},
			{
				displayName: 'Signal',
				name: 'signal',
				type: 'options',
				required: true,
				default: 'success',
				description: 'Heartbeat signal type to record on the check',
				displayOptions: {
					show: {
						resource: ['ping'],
						operation: ['send'],
					},
				},
				options: [
					{
						name: 'Exit Status',
						value: 'exitStatus',
						description: 'Report a numeric process exit code (0 = success, 1–255 = failure)',
					},
					{
						name: 'Failure',
						value: 'fail',
						description: 'Mark the check as failed immediately (/fail)',
					},
					{
						name: 'Log Only',
						value: 'log',
						description: 'Attach diagnostic log output without changing check status (/log)',
					},
					{
						name: 'Start Timer',
						value: 'start',
						description: 'Record job start time so Watchgoose measures execution duration (/start)',
					},
					{
						name: 'Success',
						value: 'success',
						description: 'Record a successful run completion',
					},
				],
			},
			{
				displayName: 'Exit Code',
				name: 'exitCode',
				type: 'number',
				required: true,
				default: 0,
				typeOptions: {
					minValue: 0,
					maxValue: 255,
				},
				description: 'Numeric exit code from 0 (success) to 255 (failure)',
				displayOptions: {
					show: {
						resource: ['ping'],
						operation: ['send'],
						signal: ['exitStatus'],
					},
				},
			},
			{
				displayName: 'Additional Fields',
				name: 'pingAdditionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: {
						resource: ['ping'],
						operation: ['send'],
					},
				},
				options: [
					{
						displayName: 'Auto-Create Check',
						name: 'autoCreate',
						type: 'boolean',
						default: false,
						description:
							'Whether to automatically create the check if no matching slug exists (Ping Key and Slug mode only)',
					},
					{
						displayName: 'Diagnostic Log Body',
						name: 'body',
						type: 'string',
						typeOptions: {
							rows: 4,
						},
						default: '',
						placeholder: 'e.g. Backed up 42.1 GB in 118s with 0 errors',
						description:
							'Optional plain-text diagnostic summary (up to 10 KB; do not include secrets)',
					},
					{
						displayName: 'Run ID (UUID)',
						name: 'rid',
						type: 'string',
						default: '',
						placeholder: 'e.g. 00000000-0000-4000-8000-000000000000',
						description: 'Optional UUID correlating a /start signal with its completion signal',
					},
				],
			},
		],
	};

	methods = {
		listSearch: {
			searchChecks,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const baseUrl = await getWatchgooseBaseUrl.call(this);

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'check') {
					if (operation === 'create' || operation === 'upsert') {
						const name = this.getNodeParameter('name', i) as string;
						const scheduleType = this.getNodeParameter('scheduleType', i) as string;
						const grace = this.getNodeParameter('grace', i) as number;
						const simplify = this.getNodeParameter('simplify', i) as boolean;
						const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;

						const body: IDataObject = {
							name,
							grace: Math.trunc(grace),
						};

						if (scheduleType === 'cron') {
							body.schedule = (this.getNodeParameter('schedule', i) as string).trim();
							body.tz = (this.getNodeParameter('tz', i) as string).trim() || 'UTC';
						} else {
							body.timeout = Math.trunc(this.getNodeParameter('timeout', i) as number);
						}

						if (additionalFields.channels !== undefined) {
							body.channels = additionalFields.channels;
						}
						if (additionalFields.desc !== undefined && additionalFields.desc !== '') {
							body.desc = additionalFields.desc;
						}
						if (additionalFields.failure_kw !== undefined && additionalFields.failure_kw !== '') {
							body.failure_kw = additionalFields.failure_kw;
						}
						if (additionalFields.filter_http_body !== undefined) {
							body.filter_http_body = additionalFields.filter_http_body;
						}
						if (additionalFields.manual_resume !== undefined) {
							body.manual_resume = additionalFields.manual_resume;
						}
						if (additionalFields.methods !== undefined) {
							body.methods = additionalFields.methods ? 'POST' : '';
						}
						if (additionalFields.slug !== undefined && additionalFields.slug !== '') {
							body.slug = String(additionalFields.slug).trim();
						}
						if (additionalFields.success_kw !== undefined && additionalFields.success_kw !== '') {
							body.success_kw = additionalFields.success_kw;
						}
						if (additionalFields.tags !== undefined && additionalFields.tags !== '') {
							body.tags = additionalFields.tags;
						}

						if (operation === 'upsert') {
							const uniqueBy = this.getNodeParameter('uniqueBy', i) as string[];
							for (const field of uniqueBy) {
								if (body[field] === undefined) {
									throw new NodeOperationError(
										this.getNode(),
										`Match By includes "${field}", so "${field}" must also be set on this check (for example via Additional Fields or Simple Interval mode).`,
										{ itemIndex: i },
									);
								}
							}
							if (uniqueBy.length > 0) {
								body.unique = uniqueBy;
							}
						}

						const created = (await watchgooseApiRequest.call(
							this,
							'POST',
							'/checks/',
							body,
						)) as WatchgooseCheck;

						returnData.push({
							json: formatCheckOutput(created, simplify, baseUrl),
							pairedItem: { item: i },
						});
					} else if (operation === 'get') {
						const rawCheckId = this.getNodeParameter('checkId', i, '', {
							extractValue: true,
						}) as string;
						const checkId = assertValidCheckIdentifier(rawCheckId, this.getNode(), i);
						const simplify = this.getNodeParameter('simplify', i) as boolean;
						const check = (await watchgooseApiRequest.call(
							this,
							'GET',
							`/checks/${encodeURIComponent(checkId)}`,
						)) as WatchgooseCheck;

						returnData.push({
							json: formatCheckOutput(check, simplify, baseUrl),
							pairedItem: { item: i },
						});
					} else if (operation === 'getAll') {
						const returnAll = this.getNodeParameter('returnAll', i) as boolean;
						const simplify = this.getNodeParameter('simplify', i) as boolean;
						const filters = this.getNodeParameter('filters', i, {}) as IDataObject;

						const qs: IDataObject = {};
						if (typeof filters.tag === 'string' && filters.tag.trim()) {
							qs.tag = filters.tag.trim();
						}
						if (typeof filters.slug === 'string' && filters.slug.trim()) {
							qs.slug = filters.slug.trim();
						}

						const res = await watchgooseApiRequest.call(this, 'GET', '/checks/', undefined, qs);
						let checks = Array.isArray(res.checks) ? (res.checks as WatchgooseCheck[]) : [];

						if (typeof filters.status === 'string' && filters.status) {
							checks = checks.filter((c) => c.status === filters.status);
						}

						if (!returnAll) {
							const limit = this.getNodeParameter('limit', i) as number;
							checks = checks.slice(0, limit);
						}

						for (const check of checks) {
							returnData.push({
								json: formatCheckOutput(check, simplify, baseUrl),
								pairedItem: { item: i },
							});
						}
					} else if (operation === 'update') {
						const checkId = this.getNodeParameter('checkId', i, '', { extractValue: true }) as string;
						const simplify = this.getNodeParameter('simplify', i) as boolean;
						const updateFields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
						const { uuid } = await resolveCheckUuid.call(this, checkId, i);

						const nonEmptyOnlyFields = new Set(['name', 'schedule', 'tz']);
						const body: IDataObject = {};
						for (const [key, val] of Object.entries(updateFields)) {
							if (val === undefined) {
								continue;
							}
							if (nonEmptyOnlyFields.has(key) && String(val).trim() === '') {
								continue;
							}
							if ((key === 'grace' || key === 'timeout') && typeof val === 'number') {
								body[key] = Math.trunc(val);
							} else if (
								typeof val === 'string' &&
								(key === 'schedule' || key === 'tz' || key === 'slug')
							) {
								body[key] = val.trim();
							} else {
								body[key] = val;
							}
						}

						const updated = (await watchgooseApiRequest.call(
							this,
							'POST',
							`/checks/${encodeURIComponent(uuid)}`,
							body,
						)) as WatchgooseCheck;

						returnData.push({
							json: formatCheckOutput(updated, simplify, baseUrl),
							pairedItem: { item: i },
						});
					} else if (operation === 'pause') {
						const checkId = this.getNodeParameter('checkId', i, '', { extractValue: true }) as string;
						const simplify = this.getNodeParameter('simplify', i) as boolean;
						const { uuid } = await resolveCheckUuid.call(this, checkId, i);

						const paused = (await watchgooseApiRequest.call(
							this,
							'POST',
							`/checks/${encodeURIComponent(uuid)}/pause`,
							{},
						)) as WatchgooseCheck;

						returnData.push({
							json: formatCheckOutput(paused, simplify, baseUrl),
							pairedItem: { item: i },
						});
					} else if (operation === 'resume') {
						const checkId = this.getNodeParameter('checkId', i, '', { extractValue: true }) as string;
						const simplify = this.getNodeParameter('simplify', i) as boolean;
						const { uuid } = await resolveCheckUuid.call(this, checkId, i);

						const resumed = (await watchgooseApiRequest.call(
							this,
							'POST',
							`/checks/${encodeURIComponent(uuid)}/resume`,
							{},
						)) as WatchgooseCheck;

						returnData.push({
							json: formatCheckOutput(resumed, simplify, baseUrl),
							pairedItem: { item: i },
						});
					} else if (operation === 'delete') {
						const checkId = this.getNodeParameter('checkId', i, '', { extractValue: true }) as string;
						const { uuid, uniqueKey } = await resolveCheckUuid.call(this, checkId, i);

						await watchgooseApiRequest.call(
							this,
							'DELETE',
							`/checks/${encodeURIComponent(uuid)}`,
						);

						returnData.push({
							json: {
								deleted: true,
								unique_key: uniqueKey,
							},
							pairedItem: { item: i },
						});
					} else if (operation === 'getFlips') {
						const rawCheckId = this.getNodeParameter('checkId', i, '', {
							extractValue: true,
						}) as string;
						const trimmedId = assertValidCheckIdentifier(rawCheckId, this.getNode(), i);
						const returnAll = this.getNodeParameter('returnAll', i) as boolean;
						const flipFilters = this.getNodeParameter('flipFilters', i, {}) as IDataObject;
						const safeUniqueKey = sanitizeIdentifierToUniqueKey(trimmedId);

						const qs: IDataObject = {};
						if (typeof flipFilters.seconds === 'number' && flipFilters.seconds > 0) {
							qs.seconds = flipFilters.seconds;
						}
						if (typeof flipFilters.start === 'number' && flipFilters.start > 0) {
							qs.start = flipFilters.start;
						}
						if (typeof flipFilters.end === 'number' && flipFilters.end > 0) {
							qs.end = flipFilters.end;
						}

						const res = await watchgooseApiRequest.call(
							this,
							'GET',
							`/checks/${encodeURIComponent(trimmedId)}/flips/`,
							undefined,
							qs,
						);

						let flips = Array.isArray(res.flips) ? (res.flips as WatchgooseFlip[]) : [];
						if (!returnAll) {
							const limit = this.getNodeParameter('limit', i) as number;
							flips = flips.slice(0, limit);
						}

						for (const flip of flips) {
							const isUp = String(flip.up) === '1' || flip.up === true;
							returnData.push({
								json: {
									unique_key: safeUniqueKey,
									timestamp: flip.timestamp,
									up: isUp ? 1 : 0,
								},
								pairedItem: { item: i },
							});
						}
					} else if (operation === 'getPings') {
						const checkId = this.getNodeParameter('checkId', i, '', { extractValue: true }) as string;
						const returnAll = this.getNodeParameter('returnAll', i) as boolean;
						const { uuid, uniqueKey } = await resolveCheckUuid.call(this, checkId, i);

						const res = await watchgooseApiRequest.call(
							this,
							'GET',
							`/checks/${encodeURIComponent(uuid)}/pings/`,
						);

						let pings = Array.isArray(res.pings) ? (res.pings as IDataObject[]) : [];
						if (!returnAll) {
							const limit = this.getNodeParameter('limit', i) as number;
							pings = pings.slice(0, limit);
						}

						for (const ping of pings) {
							returnData.push({
								json: {
									unique_key: uniqueKey,
									...sanitizePingOutput(ping),
								},
								pairedItem: { item: i },
							});
						}
					} else if (operation === 'getPingBody') {
						const checkId = this.getNodeParameter('checkId', i, '', { extractValue: true }) as string;
						const pingNumber = Math.max(1, Math.trunc(this.getNodeParameter('pingNumber', i) as number));
						const { uuid, uniqueKey } = await resolveCheckUuid.call(this, checkId, i);

						const bodyText = await watchgooseApiTextRequest.call(
							this,
							`/checks/${encodeURIComponent(uuid)}/pings/${pingNumber}/body`,
						);

						returnData.push({
							json: {
								unique_key: uniqueKey,
								n: pingNumber,
								body: bodyText,
							},
							pairedItem: { item: i },
						});
					}
				} else if (resource === 'ping' && operation === 'send') {
					const targetMode = this.getNodeParameter('targetMode', i) as string;
					const signal = this.getNodeParameter('signal', i) as string;
					const pingAdditionalFields = this.getNodeParameter(
						'pingAdditionalFields',
						i,
						{},
					) as IDataObject;

					let targetPath: string;
					let safeTargetIdentifier: string;
					if (targetMode === 'slug') {
						const pingKey = (this.getNodeParameter('pingKey', i) as string).trim();
						const pingSlug = (this.getNodeParameter('pingSlug', i) as string).trim();
						if (!/^[a-z0-9_-]+$/.test(pingSlug)) {
							throw new NodeOperationError(
								this.getNode(),
								'Check Slug must contain only lowercase letters, numbers, hyphens, and underscores (a-z, 0-9, -, _).',
								{ itemIndex: i },
							);
						}
						targetPath = `/ping/${encodeURIComponent(pingKey)}/${encodeURIComponent(pingSlug)}`;
						safeTargetIdentifier = pingSlug;
					} else {
						const pingCheckId = this.getNodeParameter('pingCheckId', i, '', {
							extractValue: true,
						}) as string;
						const { uuid, uniqueKey } = await resolveCheckUuid.call(this, pingCheckId, i);
						targetPath = `/ping/${encodeURIComponent(uuid)}`;
						safeTargetIdentifier = uniqueKey;
					}

					let suffix = '';
					if (signal === 'start') {
						suffix = '/start';
					} else if (signal === 'fail') {
						suffix = '/fail';
					} else if (signal === 'log') {
						suffix = '/log';
					} else if (signal === 'exitStatus') {
						const exitCode = this.getNodeParameter('exitCode', i) as number;
						suffix = `/${Math.max(0, Math.min(255, Math.trunc(exitCode)))}`;
					}

					const qs: IDataObject = {};
					if (typeof pingAdditionalFields.rid === 'string' && pingAdditionalFields.rid.trim()) {
						qs.rid = pingAdditionalFields.rid.trim();
					}
					if (targetMode === 'slug' && pingAdditionalFields.autoCreate === true) {
						qs.create = '1';
					}

					const rawBody =
						typeof pingAdditionalFields.body === 'string' ? pingAdditionalFields.body : '';
					const hasBody = rawBody.length > 0;
					const method: IHttpRequestMethods = hasBody ? 'POST' : 'GET';

					const requestOptions: IHttpRequestOptions = {
						method,
						url: `${baseUrl}${targetPath}${suffix}`,
						json: false,
					};
					if (Object.keys(qs).length > 0) {
						requestOptions.qs = qs;
					}
					if (hasBody) {
						requestOptions.body = rawBody.slice(0, 10000);
						requestOptions.headers = {
							'Content-Type': 'text/plain; charset=utf-8',
						};
					}

					const pingResponse = await sendWatchgoosePing.call(this, requestOptions);

					returnData.push({
						json: {
							ok: true,
							target: safeTargetIdentifier,
							signal,
							response: pingResponse,
						},
						pairedItem: { item: i },
					});
				} else if (resource === 'channel' && operation === 'getAll') {
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const res = await watchgooseApiRequest.call(this, 'GET', '/channels/');
					let channels = Array.isArray(res.channels) ? (res.channels as IDataObject[]) : [];

					if (!returnAll) {
						const limit = this.getNodeParameter('limit', i) as number;
						channels = channels.slice(0, limit);
					}

					for (const channel of channels) {
						returnData.push({
							json: channel,
							pairedItem: { item: i },
						});
					}
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							error: error instanceof Error ? error.message : String(error),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error.message, { itemIndex: i });
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
