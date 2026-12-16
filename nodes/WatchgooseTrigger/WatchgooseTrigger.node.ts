import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import type { WatchgooseCheck } from '../Watchgoose/GenericFunctions';
import {
	assertValidCheckIdentifier,
	CHECK_ID_REGEX_SOURCE,
	extractCheckUniqueKey,
	formatCheckOutput,
	getWatchgooseBaseUrl,
	sanitizeIdentifierToUniqueKey,
	searchChecks,
	watchgooseApiRequest,
} from '../Watchgoose/GenericFunctions';

function matchesTransitionDirection(
	direction: string,
	previousStatus: string | undefined,
	currentStatus: string,
): boolean {
	if (previousStatus === currentStatus) {
		return false;
	}

	// For a newly created check discovered after the initial baseline poll,
	// only fire if it is already Down.
	if (previousStatus === undefined) {
		return currentStatus === 'down' && direction !== 'up';
	}

	if (direction === 'down') {
		return currentStatus === 'down';
	}

	if (direction === 'up') {
		return currentStatus === 'up' && previousStatus === 'down';
	}

	if (direction === 'upOrDown') {
		return currentStatus === 'down' || (currentStatus === 'up' && previousStatus === 'down');
	}

	// direction === 'any': emit every true status change (up, down, grace, paused, new)
	return true;
}

export class WatchgooseTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Watchgoose Trigger',
		name: 'watchgooseTrigger',
		icon: { light: 'file:watchgoose.svg', dark: 'file:watchgoose.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description:
			'Polls Watchgoose check status and starts the workflow when a check changes status or becomes unhealthy',
		defaults: {
			name: 'Watchgoose Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'watchgooseApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				required: true,
				default: 'checkFlipped',
				options: [
					{
						name: 'Check Status Changed',
						value: 'checkFlipped',
						description:
							'Triggers when an observed check status transitions (for example into Down or back to Up)',
					},
					{
						name: 'Check Unhealthy (Down or Late)',
						value: 'checkUnhealthy',
						description: 'Triggers when a check enters Down (or optionally Grace) status',
					},
				],
			},
			{
				displayName: 'Scope',
				name: 'scope',
				type: 'options',
				required: true,
				default: 'allChecks',
				description: 'Whether to watch a single check or all checks in the project (1 API request per poll)',
				displayOptions: {
					show: {
						event: ['checkFlipped'],
					},
				},
				options: [
					{
						name: 'All Checks in Project',
						value: 'allChecks',
					},
					{
						name: 'Single Check',
						value: 'singleCheck',
					},
				],
			},
			{
				displayName: 'Check',
				name: 'checkId',
				type: 'resourceLocator',
				default: { mode: 'list', value: '' },
				required: true,
				description: 'The Watchgoose check to monitor for status transitions',
				displayOptions: {
					show: {
						event: ['checkFlipped'],
						scope: ['singleCheck'],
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
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				options: [
					{
						displayName: 'Include Grace (Late) Status',
						name: 'includeGrace',
						type: 'boolean',
						default: false,
						description:
							'Whether to also trigger when a check enters its late grace period before flipping Down',
						displayOptions: {
							show: {
								'/event': ['checkUnhealthy'],
							},
						},
					},
					{
						displayName: 'Tag',
						name: 'tag',
						type: 'string',
						default: '',
						placeholder: 'e.g. prod',
						description: 'Monitor only checks carrying this tag',
					},
					{
						displayName: 'Transition Direction',
						name: 'direction',
						type: 'options',
						default: 'upOrDown',
						description: 'Which status transitions should trigger the workflow',
						displayOptions: {
							show: {
								'/event': ['checkFlipped'],
							},
						},
						options: [
							{
								name: 'All Status Changes (Up, Down, Grace, Paused, New)',
								value: 'any',
							},
							{
								name: 'Down Only',
								value: 'down',
							},
							{
								name: 'Down or Recovered to Up',
								value: 'upOrDown',
							},
							{
								name: 'Up (Recovered From Down) Only',
								value: 'up',
							},
						],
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

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const staticData = this.getWorkflowStaticData('node');
		const event = this.getNodeParameter('event') as string;
		const filters = this.getNodeParameter('filters', {}) as IDataObject;
		const isManual = this.getMode() === 'manual';

		try {
			const baseUrl = await getWatchgooseBaseUrl.call(this);
			const tagFilter = typeof filters.tag === 'string' ? filters.tag.trim() : '';

			if (event === 'checkFlipped') {
				const scope = this.getNodeParameter('scope') as string;
				const direction = (filters.direction as string) || 'upOrDown';

				let checks: WatchgooseCheck[] = [];
				let fallbackId = '0'.repeat(40);

				if (scope === 'singleCheck') {
					const rawCheckId = this.getNodeParameter('checkId', '', {
						extractValue: true,
					}) as string;
					const checkId = assertValidCheckIdentifier(rawCheckId, this.getNode());
					fallbackId = sanitizeIdentifierToUniqueKey(checkId);
					const check = (await watchgooseApiRequest.call(
						this,
						'GET',
						`/checks/${encodeURIComponent(checkId)}`,
					)) as WatchgooseCheck;
					if (!tagFilter || (check.tags ?? '').split(/\s+/).includes(tagFilter)) {
						checks = [check];
					}
				} else {
					const qs: IDataObject = {};
					if (tagFilter) {
						qs.tag = tagFilter;
					}
					const res = await watchgooseApiRequest.call(this, 'GET', '/checks/', undefined, qs);
					checks = Array.isArray(res.checks) ? (res.checks as WatchgooseCheck[]) : [];
				}

				const previousStates =
					typeof staticData.previousFlippedStates === 'object' &&
					staticData.previousFlippedStates !== null
						? (staticData.previousFlippedStates as Record<string, string>)
						: {};
				const isFirstRun = staticData.initializedFlipped !== true;

				const nextStates: Record<string, string> = {};
				const transitions: IDataObject[] = [];
				const formattedChecks: IDataObject[] = [];

				for (const check of checks) {
					const uniqueKey = extractCheckUniqueKey(check) ?? fallbackId;
					const currentStatus = check.status ?? 'new';
					nextStates[uniqueKey] = currentStatus;

					const formatted = formatCheckOutput(check, true, baseUrl);
					if (!formatted.unique_key) {
						formatted.unique_key = uniqueKey;
					}
					formattedChecks.push(formatted);

					const prevStatus = previousStates[uniqueKey];
					if (!isFirstRun && matchesTransitionDirection(direction, prevStatus, currentStatus)) {
						transitions.push({
							...formatted,
							previous_status: prevStatus ?? 'new',
							observed_at: new Date().toISOString(),
						});
					}
				}

				if (!isManual) {
					staticData.previousFlippedStates = nextStates;
					staticData.initializedFlipped = true;
				}

				if (isManual) {
					if (transitions.length > 0) {
						return [this.helpers.returnJsonArray(transitions.slice(0, 5))];
					}
					const sampleBase = formattedChecks[0];
					let sampleStatus: string;
					let samplePrev: string;
					if (direction === 'up') {
						sampleStatus = 'up';
						samplePrev = 'down';
					} else if (direction === 'any' && sampleBase?.status === 'down') {
						sampleStatus = 'up';
						samplePrev = 'down';
					} else {
						sampleStatus = 'down';
						samplePrev =
							typeof sampleBase?.status === 'string' &&
							sampleBase.status &&
							sampleBase.status !== 'down'
								? sampleBase.status
								: 'up';
					}
					return [
						this.helpers.returnJsonArray([
							sampleBase
								? {
										...sampleBase,
										status: sampleStatus,
										previous_status: samplePrev,
										observed_at: new Date().toISOString(),
										sample: true,
									}
								: {
										unique_key: fallbackId,
										name: 'Sample Watchgoose Check',
										slug: 'sample-watchgoose-check',
										status: sampleStatus,
										previous_status: samplePrev,
										observed_at: new Date().toISOString(),
										sample: true,
									},
						]),
					];
				}

				if (transitions.length === 0) {
					return null;
				}

				return [this.helpers.returnJsonArray(transitions)];
			}

			// event === 'checkUnhealthy'
			const includeGrace = filters.includeGrace === true;
			const qs: IDataObject = {};
			if (tagFilter) {
				qs.tag = tagFilter;
			}

			const res = await watchgooseApiRequest.call(this, 'GET', '/checks/', undefined, qs);
			const checks = Array.isArray(res.checks) ? (res.checks as WatchgooseCheck[]) : [];

			const previousStates =
				typeof staticData.previousCheckStates === 'object' &&
				staticData.previousCheckStates !== null
					? (staticData.previousCheckStates as Record<string, string>)
					: {};
			const isFirstRun = staticData.initializedUnhealthy !== true;

			const nextStates: Record<string, string> = {};
			const newlyUnhealthy: IDataObject[] = [];
			const currentlyUnhealthy: IDataObject[] = [];

			for (const check of checks) {
				const uniqueKey = extractCheckUniqueKey(check);
				if (!uniqueKey) {
					continue;
				}
				const status = check.status ?? 'new';
				nextStates[uniqueKey] = status;

				const isTargetStatus = status === 'down' || (includeGrace && status === 'grace');
				if (!isTargetStatus) {
					continue;
				}

				const formatted = formatCheckOutput(check, true, baseUrl);
				currentlyUnhealthy.push(formatted);

				const prev = previousStates[uniqueKey];
				if (!isFirstRun && prev !== status) {
					newlyUnhealthy.push({
						...formatted,
						previous_status: prev ?? 'new',
						observed_at: new Date().toISOString(),
					});
				}
			}

			if (!isManual) {
				staticData.previousCheckStates = nextStates;
				staticData.initializedUnhealthy = true;
			}

			if (isManual) {
				if (currentlyUnhealthy.length > 0) {
					return [this.helpers.returnJsonArray(currentlyUnhealthy.slice(0, 5))];
				}
				const first = checks[0];
				const firstPrev =
					first?.status && first.status !== 'down' ? first.status : 'up';
				return [
					this.helpers.returnJsonArray([
						first
							? {
									...formatCheckOutput(first, true, baseUrl),
									status: 'down',
									previous_status: firstPrev,
									observed_at: new Date().toISOString(),
									sample: true,
								}
							: {
									unique_key: '0'.repeat(40),
									name: 'Sample Watchgoose Check',
									slug: 'sample-watchgoose-check',
									status: 'down',
									previous_status: 'up',
									observed_at: new Date().toISOString(),
									sample: true,
								},
					]),
				];
			}

			if (newlyUnhealthy.length === 0) {
				return null;
			}

			return [this.helpers.returnJsonArray(newlyUnhealthy)];
		} catch (error) {
			if (error instanceof NodeOperationError) {
				throw new NodeOperationError(this.getNode(), error.message);
			}
			throw new NodeApiError(this.getNode(), error as JsonObject);
		}
	}
}
