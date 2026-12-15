import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes } from 'n8n-workflow';

import type { WatchgooseCheck, WatchgooseFlip } from '../Watchgoose/GenericFunctions';
import {
	extractCheckUuid,
	formatCheckOutput,
	searchChecks,
	watchgooseApiRequest,
} from '../Watchgoose/GenericFunctions';

export class WatchgooseTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Watchgoose Trigger',
		name: 'watchgooseTrigger',
		icon: { light: 'file:watchgoose.svg', dark: 'file:watchgoose.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts the workflow when a Watchgoose check flips status or becomes unhealthy',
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
						name: 'Check Status Flipped',
						value: 'checkFlipped',
						description: 'Triggers when a check transitions between Up and Down',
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
				default: 'singleCheck',
				description: 'Whether to watch a single check or all checks in the project',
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
				description: 'The Watchgoose check to monitor for status flips',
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
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. 00000000-0000-4000-8000-000000000000',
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
						default: 'any',
						description: 'Filter status flips by transition direction',
						displayOptions: {
							show: {
								'/event': ['checkFlipped'],
							},
						},
						options: [
							{
								name: 'Any (Up or Down)',
								value: 'any',
							},
							{
								name: 'Down Only',
								value: 'down',
							},
							{
								name: 'Up (Recovered) Only',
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
		const nowEpoch = Math.floor(Date.now() / 1000);

		try {
			if (event === 'checkFlipped') {
				const scope = this.getNodeParameter('scope') as string;
				const direction = (filters.direction as string) || 'any';
				const tagFilter = typeof filters.tag === 'string' ? filters.tag.trim() : '';

				const lastPollEpoch =
					typeof staticData.lastFlipEpoch === 'number' ? staticData.lastFlipEpoch : nowEpoch;
				const seenFlipKeys = Array.isArray(staticData.seenFlipKeys)
					? (staticData.seenFlipKeys as string[])
					: [];
				const seenSet = new Set<string>(seenFlipKeys);

				const targetChecks: Array<{ id: string; name: string; slug: string; tags: string }> = [];

				if (scope === 'singleCheck') {
					const checkId = (
						this.getNodeParameter('checkId', '', { extractValue: true }) as string
					).trim();
					const check = (await watchgooseApiRequest.call(
						this,
						'GET',
						`/checks/${encodeURIComponent(checkId)}`,
					)) as WatchgooseCheck;
					if (!tagFilter || (check.tags ?? '').split(/\s+/).includes(tagFilter)) {
						targetChecks.push({
							id: checkId,
							name: check.name ?? checkId,
							slug: check.slug ?? '',
							tags: check.tags ?? '',
						});
					}
				} else {
					const qs: IDataObject = {};
					if (tagFilter) {
						qs.tag = tagFilter;
					}
					const res = await watchgooseApiRequest.call(this, 'GET', '/checks/', undefined, qs);
					const checks = Array.isArray(res.checks) ? (res.checks as WatchgooseCheck[]) : [];
					for (const check of checks) {
						const id = extractCheckUuid(check) ?? check.unique_key;
						if (id) {
							targetChecks.push({
								id,
								name: check.name ?? id,
								slug: check.slug ?? '',
								tags: check.tags ?? '',
							});
						}
					}
				}

				const emitted: IDataObject[] = [];
				let maxSeenEpoch = lastPollEpoch;

				for (const target of targetChecks) {
					const qs: IDataObject = isManual
						? {}
						: { start: Math.max(0, lastPollEpoch - 5) };
					const flipRes = await watchgooseApiRequest.call(
						this,
						'GET',
						`/checks/${encodeURIComponent(target.id)}/flips/`,
						undefined,
						qs,
					);
					const flips = Array.isArray(flipRes.flips) ? (flipRes.flips as WatchgooseFlip[]) : [];

					for (const flip of flips) {
						const isUp = String(flip.up) === '1' || flip.up === true;
						const status = isUp ? 'up' : 'down';
						if (direction === 'down' && status !== 'down') {
							continue;
						}
						if (direction === 'up' && status !== 'up') {
							continue;
						}

						const flipKey = `${target.id}:${flip.timestamp}:${status}`;
						const flipEpoch = Math.floor(Date.parse(flip.timestamp) / 1000);

						if (!isManual) {
							if (seenSet.has(flipKey)) {
								continue;
							}
							if (Number.isFinite(flipEpoch) && flipEpoch < lastPollEpoch) {
								continue;
							}
						}

						if (Number.isFinite(flipEpoch) && flipEpoch > maxSeenEpoch) {
							maxSeenEpoch = flipEpoch;
						}
						seenSet.add(flipKey);

						emitted.push({
							checkId: target.id,
							name: target.name,
							slug: target.slug,
							tags: target.tags,
							timestamp: flip.timestamp,
							up: isUp,
							status,
						});
					}
				}

				if (!isManual) {
					staticData.lastFlipEpoch = Math.max(nowEpoch, maxSeenEpoch);
					staticData.seenFlipKeys = Array.from(seenSet).slice(-500);
				}

				if (emitted.length === 0) {
					if (isManual) {
						const fallbackCheck = targetChecks[0];
						return [
							this.helpers.returnJsonArray([
								{
									checkId: fallbackCheck?.id ?? '00000000-0000-4000-8000-000000000000',
									name: fallbackCheck?.name ?? 'Sample Watchgoose Check',
									slug: fallbackCheck?.slug ?? 'sample-watchgoose-check',
									tags: fallbackCheck?.tags ?? '',
									timestamp: new Date().toISOString(),
									up: direction === 'up',
									status: direction === 'up' ? 'up' : 'down',
									sample: true,
								},
							]),
						];
					}
					return null;
				}

				emitted.sort((a, b) =>
					String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')),
				);
				return [this.helpers.returnJsonArray(isManual ? emitted.slice(-5) : emitted)];
			}

			// event === 'checkUnhealthy'
			const includeGrace = filters.includeGrace === true;
			const tagFilter = typeof filters.tag === 'string' ? filters.tag.trim() : '';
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
				const id = extractCheckUuid(check) ?? check.unique_key;
				if (!id) {
					continue;
				}
				const status = check.status ?? 'new';
				nextStates[id] = status;

				const isTargetStatus =
					status === 'down' || (includeGrace && status === 'grace');
				if (!isTargetStatus) {
					continue;
				}

				const formatted = formatCheckOutput(check, true);
				currentlyUnhealthy.push(formatted);

				const prev = previousStates[id];
				if (!isFirstRun && prev !== status) {
					newlyUnhealthy.push({
						...formatted,
						previous_status: prev ?? 'unknown',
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
				return [
					this.helpers.returnJsonArray([
						first
							? { ...formatCheckOutput(first, true), sample: true }
							: {
									id: '00000000-0000-4000-8000-000000000000',
									name: 'Sample Watchgoose Check',
									slug: 'sample-watchgoose-check',
									status: 'down',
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
			throw new NodeApiError(this.getNode(), error as JsonObject);
		}
	}
}
