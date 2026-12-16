import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { Watchgoose } = require(path.join(pkgRoot, 'dist/nodes/Watchgoose/Watchgoose.node.js'));
const { WatchgooseTrigger } = require(
	path.join(pkgRoot, 'dist/nodes/WatchgooseTrigger/WatchgooseTrigger.node.js'),
);
const { WatchgooseApi } = require(
	path.join(pkgRoot, 'dist/credentials/WatchgooseApi.credentials.js'),
);
const { CHECK_ID_REGEX_SOURCE, deriveUniqueKeyFromUuid } = require(
	path.join(pkgRoot, 'dist/nodes/Watchgoose/GenericFunctions.js'),
);

const CHECK_UUID = '11111111-2222-4333-8444-555555555555';
const EXPECTED_UNIQUE_KEY = crypto
	.createHash('sha1')
	.update(CHECK_UUID.replace(/-/g, '').toLowerCase().slice(0, 16))
	.digest('hex');

const SAMPLE_CHECK = {
	uuid: CHECK_UUID,
	name: 'Nightly Backup',
	slug: 'nightly-backup',
	tags: 'prod backup',
	desc: 'Nightly pg_dump',
	grace: 1800,
	n_pings: 14,
	status: 'up',
	last_ping: '2026-12-15T02:00:05Z',
	next_ping: '2026-12-16T02:00:00Z',
	schedule: '0 2 * * *',
	tz: 'UTC',
	badge_url: 'https://watchgoose.com/b/2/99999999-8888-4777-8666-555555555555.svg',
	ping_url: `https://watchgoose.com/ping/${CHECK_UUID}`,
	pause_url: `https://watchgoose.com/api/v3/checks/${CHECK_UUID}/pause`,
	resume_url: `https://watchgoose.com/api/v3/checks/${CHECK_UUID}/resume`,
	update_url: `https://watchgoose.com/api/v3/checks/${CHECK_UUID}`,
};

function assertNoUuidLeak(payload, label) {
	const text = JSON.stringify(payload);
	assert.equal(
		text.toLowerCase().includes(CHECK_UUID.toLowerCase()),
		false,
		`UUID secret leaked in ${label}: ${text}`,
	);
}

function makeExecuteCtx(params, httpHandler) {
	const node = new Watchgoose();
	const calls = [];
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNode: () => ({ name: 'Watchgoose', type: 'n8n-nodes-watchgoose.watchgoose' }),
		continueOnFail: () => false,
		getCredentials: async () => ({
			apiKey: 'hcw_test_key',
			baseUrl: 'https://watchgoose.com/',
		}),
		getNodeParameter: (name, _index, fallback, opts) => {
			const val = name in params ? params[name] : fallback;
			if (opts?.extractValue && val && typeof val === 'object' && 'value' in val) {
				return val.value;
			}
			return val;
		},
		helpers: {
			httpRequestWithAuthentication: async (_credName, options) => {
				calls.push({ auth: true, options });
				return await httpHandler(options);
			},
			httpRequest: async (options) => {
				calls.push({ auth: false, options });
				return await httpHandler(options);
			},
		},
	};
	return { node, ctx, calls };
}

describe('n8n-nodes-watchgoose', () => {
	it('derives Watchgoose unique_key matching hc/api/models.py SHA-1', () => {
		assert.equal(deriveUniqueKeyFromUuid(CHECK_UUID), EXPECTED_UNIQUE_KEY);
		assert.equal(
			deriveUniqueKeyFromUuid('f618072a-7bde-4eee-af63-71a77c5723bc'),
			crypto.createHash('sha1').update('f618072a7bde4eee').digest('hex'),
		);
	});

	it('defines WatchgooseApi credentials with masked apiKey and /api/v3/checks/ test', () => {
		const cred = new WatchgooseApi();
		assert.equal(cred.name, 'watchgooseApi');
		assert.equal(cred.test.request.url, '/api/v3/checks/');
		assert.equal(cred.properties.find((p) => p.name === 'apiKey').typeOptions.password, true);
	});

	it('creates cron checks and strips secret UUIDs in simplified output', async () => {
		const { node, ctx, calls } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'create',
				name: 'Nightly Backup',
				scheduleType: 'cron',
				schedule: '0 2 * * *',
				tz: 'UTC',
				grace: 1800,
				simplify: true,
				additionalFields: { tags: 'prod backup', channels: '*' },
			},
			async () => SAMPLE_CHECK,
		);
		const [[out]] = await node.execute.call(ctx);
		assert.equal(calls[0].options.url, 'https://watchgoose.com/api/v3/checks/');
		assert.equal(calls[0].options.body.schedule, '0 2 * * *');
		assert.equal(out.json.unique_key, EXPECTED_UNIQUE_KEY);
		assert.equal(out.json.dashboard_url, `https://watchgoose.com/cloaked/${EXPECTED_UNIQUE_KEY}/`);
		assert.equal(out.json.id, undefined);
		assert.equal(out.json.uuid, undefined);
		assertNoUuidLeak(out, 'Check: create (simplified)');
	});

	it('strips uuid and secret capability URLs even when simplify=false', async () => {
		const { node, ctx } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'get',
				checkId: { mode: 'list', value: EXPECTED_UNIQUE_KEY },
				simplify: false,
			},
			async () => SAMPLE_CHECK,
		);
		const [[out]] = await node.execute.call(ctx);
		assert.equal(out.json.unique_key, EXPECTED_UNIQUE_KEY);
		assert.equal(out.json.desc, 'Nightly pg_dump');
		assert.equal(out.json.uuid, undefined);
		assert.equal(out.json.ping_url, undefined);
		assert.equal(out.json.pause_url, undefined);
		assert.equal(out.json.resume_url, undefined);
		assert.equal(out.json.update_url, undefined);
		assert.equal(out.json.badge_url, undefined);
		assertNoUuidLeak(out, 'Check: get (simplify=false)');
	});

	it('supports Check: upsert and enforces Match By field presence', async () => {
		const { node, ctx, calls } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'upsert',
				name: 'Nightly Backup',
				uniqueBy: ['name', 'slug'],
				scheduleType: 'simple',
				timeout: 3600,
				grace: 300,
				simplify: true,
				additionalFields: { slug: 'nightly-backup' },
			},
			async () => SAMPLE_CHECK,
		);
		const [[out]] = await node.execute.call(ctx);
		assert.deepEqual(calls[0].options.body.unique, ['name', 'slug']);
		assert.equal(calls[0].options.body.timeout, 3600);
		assertNoUuidLeak(out, 'Check: upsert');

		const { node: badNode, ctx: badCtx } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'upsert',
				name: 'Nightly Backup',
				uniqueBy: ['slug'],
				scheduleType: 'simple',
				timeout: 3600,
				grace: 300,
				simplify: true,
				additionalFields: {},
			},
			async () => SAMPLE_CHECK,
		);
		await assert.rejects(() => badNode.execute.call(badCtx), /Match By includes "slug"/);
	});

	it('filters and limits Check: getAll results without UUID leaks', async () => {
		const { node, ctx } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'getAll',
				returnAll: false,
				limit: 1,
				simplify: true,
				filters: { status: 'down', tag: 'prod' },
			},
			async () => ({
				checks: [
					SAMPLE_CHECK,
					{ ...SAMPLE_CHECK, name: 'Failing ETL', status: 'down' },
					{ ...SAMPLE_CHECK, name: 'Second Failing', status: 'down' },
				],
			}),
		);
		const [rows] = await node.execute.call(ctx);
		assert.equal(rows.length, 1);
		assert.equal(rows[0].json.name, 'Failing ETL');
		assertNoUuidLeak(rows, 'Check: getAll');
	});

	it('resolves unique_key to UUID internally on pause, resume, update, and delete without leaking UUID', async () => {
		for (const op of ['pause', 'resume', 'update', 'delete']) {
			const { node, ctx, calls } = makeExecuteCtx(
				{
					resource: 'check',
					operation: op,
					checkId: { mode: 'id', value: EXPECTED_UNIQUE_KEY },
					simplify: true,
					updateFields: { grace: 900, tags: '', desc: '', channels: '', name: '   ' },
				},
				async (options) => {
					if (options.url.endsWith(`/${EXPECTED_UNIQUE_KEY}`)) return SAMPLE_CHECK;
					return op === 'delete'
						? {}
						: { ...SAMPLE_CHECK, status: op === 'pause' ? 'paused' : 'up' };
				},
			);
			const [[out]] = await node.execute.call(ctx);
			assert.equal(calls.length, 2, `Expected lookup + ${op}`);
			assertNoUuidLeak(out, `Check: ${op}`);
			if (op === 'update') {
				assert.equal(calls[1].options.body.tags, '');
				assert.equal(calls[1].options.body.desc, '');
				assert.equal(calls[1].options.body.channels, '');
				assert.equal('name' in calls[1].options.body, false);
			}
			if (op === 'delete') {
				assert.equal(out.json.deleted, true);
				assert.equal(out.json.unique_key, EXPECTED_UNIQUE_KEY);
				assert.equal(out.json.id, undefined);
			}
		}
	});

	it('returns binary up (0/1) in Check: getFlips without mislabeling up=0 as down', async () => {
		const { node, ctx } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'getFlips',
				checkId: { mode: 'id', value: CHECK_UUID },
				returnAll: true,
				flipFilters: { seconds: 3600 },
			},
			async () => ({
				flips: [
					{ timestamp: '2026-12-15T01:00:00Z', up: 0 },
					{ timestamp: '2026-12-15T01:05:00Z', up: 1 },
				],
			}),
		);
		const [rows] = await node.execute.call(ctx);
		assert.equal(rows[0].json.unique_key, EXPECTED_UNIQUE_KEY);
		assert.equal(rows[0].json.up, 0);
		assert.equal('status' in rows[0].json, false);
		assert.equal(rows[1].json.up, 1);
		assertNoUuidLeak(rows, 'Check: getFlips');
	});

	it('replaces body_url with has_body in Check: getPings and fetches body via Check: getPingBody', async () => {
		const { node, ctx } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'getPings',
				checkId: { mode: 'list', value: EXPECTED_UNIQUE_KEY },
				returnAll: false,
				limit: 10,
			},
			async (options) => {
				if (options.url.endsWith(`/${EXPECTED_UNIQUE_KEY}`)) return SAMPLE_CHECK;
				return {
					pings: [
						{
							type: 'fail',
							date: '2026-12-15T02:00:00Z',
							n: 14,
							body_url: `https://watchgoose.com/api/v3/checks/${CHECK_UUID}/pings/14/body`,
						},
					],
				};
			},
		);
		const [[pingOut]] = await node.execute.call(ctx);
		assert.equal(pingOut.json.unique_key, EXPECTED_UNIQUE_KEY);
		assert.equal(pingOut.json.has_body, true);
		assert.equal(pingOut.json.body_url, undefined);
		assertNoUuidLeak(pingOut, 'Check: getPings');

		const { node: bodyNode, ctx: bodyCtx } = makeExecuteCtx(
			{
				resource: 'check',
				operation: 'getPingBody',
				checkId: { mode: 'list', value: EXPECTED_UNIQUE_KEY },
				pingNumber: 14,
			},
			async (options) => {
				if (options.url.endsWith(`/${EXPECTED_UNIQUE_KEY}`)) return SAMPLE_CHECK;
				assert.equal(
					options.url,
					`https://watchgoose.com/api/v3/checks/${CHECK_UUID}/pings/14/body`,
				);
				return 'pg_dump: fatal error';
			},
		);
		const [[bodyOut]] = await bodyNode.execute.call(bodyCtx);
		assert.equal(bodyOut.json.unique_key, EXPECTED_UNIQUE_KEY);
		assert.equal(bodyOut.json.n, 14);
		assert.equal(bodyOut.json.body, 'pg_dump: fatal error');
		assertNoUuidLeak(bodyOut, 'Check: getPingBody');
	});

	it('sends heartbeat pings without X-Api-Key header leak or UUID output leak', async () => {
		const { node, ctx, calls } = makeExecuteCtx(
			{
				resource: 'ping',
				operation: 'send',
				targetMode: 'check',
				pingCheckId: { mode: 'id', value: CHECK_UUID },
				signal: 'exitStatus',
				exitCode: 2,
				pingAdditionalFields: {
					body: 'pg_dump: connection refused',
					rid: '00000000-0000-4000-8000-000000000000',
				},
			},
			async () => 'OK\n',
		);
		const [[out]] = await node.execute.call(ctx);
		assert.equal(calls[0].auth, false);
		assert.equal(calls[0].options.method, 'POST');
		assert.equal(calls[0].options.url, `https://watchgoose.com/ping/${CHECK_UUID}/2`);
		assert.equal(out.json.ok, true);
		assert.equal(out.json.target, EXPECTED_UNIQUE_KEY);
		assert.equal(out.json.response, 'OK');
		assertNoUuidLeak(out, 'Ping: send');

		const { node: badSlugNode, ctx: badSlugCtx } = makeExecuteCtx(
			{
				resource: 'ping',
				operation: 'send',
				targetMode: 'slug',
				pingKey: 'pk_test',
				pingSlug: 'NightlyBackup',
				signal: 'success',
				pingAdditionalFields: {},
			},
			async () => 'OK',
		);
		await assert.rejects(
			() => badSlugNode.execute.call(badSlugCtx),
			/Check Slug must contain only lowercase/,
		);
	});

	it('returns non-secret unique_key values in searchChecks dropdown', async () => {
		const node = new Watchgoose();
		const res = await node.methods.listSearch.searchChecks.call(
			{
				getCredentials: async () => ({ apiKey: 'hcw_test', baseUrl: 'https://watchgoose.com' }),
				helpers: {
					httpRequestWithAuthentication: async () => ({ checks: [SAMPLE_CHECK] }),
				},
			},
			'nightly',
		);
		assert.equal(res.results.length, 1);
		assert.equal(res.results[0].value, EXPECTED_UNIQUE_KEY);
		assert.equal(res.results[0].name, 'Nightly Backup (up)');
		assertNoUuidLeak(res, 'searchChecks');
	});

	it('rejects slugs and uppercase keys in By Key or UUID fields and lowercases uppercase UUIDs across Get, Get Flips, and Single Check trigger', async () => {
		const re = new RegExp(CHECK_ID_REGEX_SOURCE);
		assert.equal(re.test(EXPECTED_UNIQUE_KEY), true);
		assert.equal(re.test(CHECK_UUID), true);
		assert.equal(re.test(CHECK_UUID.toUpperCase()), true);
		assert.equal(re.test('nightly-backup'), false);
		assert.equal(re.test(EXPECTED_UNIQUE_KEY.toUpperCase()), false);

		for (const op of ['get', 'getFlips', 'pause']) {
			const { node, ctx } = makeExecuteCtx(
				{
					resource: 'check',
					operation: op,
					checkId: { mode: 'id', value: 'nightly-backup' },
					simplify: true,
					returnAll: true,
					flipFilters: {},
				},
				async () => SAMPLE_CHECK,
			);
			await assert.rejects(
				() => node.execute.call(ctx),
				/40-character lowercase hex unique_key or a 36-character UUID/,
			);
		}

		const upperUuid = 'AABBCCDD-1111-4222-8333-444455556666';
		const lowerUuid = upperUuid.toLowerCase();

		// 1. Check: Get lowercases UUID in request URL
		{
			const { node, ctx, calls } = makeExecuteCtx(
				{
					resource: 'check',
					operation: 'get',
					checkId: { mode: 'id', value: upperUuid },
					simplify: true,
				},
				async () => ({ ...SAMPLE_CHECK, uuid: lowerUuid, ping_url: `https://watchgoose.com/ping/${lowerUuid}` }),
			);
			const [[out]] = await node.execute.call(ctx);
			assert.equal(calls[0].options.url, `https://watchgoose.com/api/v3/checks/${lowerUuid}`);
			assert.equal(JSON.stringify(out).toLowerCase().includes(lowerUuid), false);
		}

		// 2. Check: Get Flips lowercases UUID in request URL
		{
			const { node, ctx, calls } = makeExecuteCtx(
				{
					resource: 'check',
					operation: 'getFlips',
					checkId: { mode: 'id', value: upperUuid },
					returnAll: true,
					flipFilters: {},
				},
				async () => ({ flips: [{ timestamp: '2026-12-16T00:00:00Z', up: 1 }] }),
			);
			const [[out]] = await node.execute.call(ctx);
			assert.equal(calls[0].options.url, `https://watchgoose.com/api/v3/checks/${lowerUuid}/flips/`);
			assert.equal(JSON.stringify(out).toLowerCase().includes(lowerUuid), false);
		}

		// 3. WatchgooseTrigger (Single Check) lowercases UUID in request URL
		{
			const trigger = new WatchgooseTrigger();
			const urls = [];
			await trigger.poll.call({
				getWorkflowStaticData: () => ({}),
				getMode: () => 'trigger',
				getNode: () => ({
					name: 'Watchgoose Trigger',
					type: 'n8n-nodes-watchgoose.watchgooseTrigger',
				}),
				getCredentials: async () => ({ apiKey: 'hcw_test', baseUrl: 'https://watchgoose.com' }),
				getNodeParameter: (name, fallback) => {
					const map = {
						event: 'checkFlipped',
						scope: 'singleCheck',
						checkId: upperUuid,
						filters: { direction: 'down' },
					};
					return name in map ? map[name] : fallback;
				},
				helpers: {
					returnJsonArray: (arr) => arr.map((json) => ({ json })),
					httpRequestWithAuthentication: async (_c, options) => {
						urls.push(options.url);
						return { ...SAMPLE_CHECK, uuid: lowerUuid, ping_url: `https://watchgoose.com/ping/${lowerUuid}` };
					},
				},
			});
			assert.equal(urls[0], `https://watchgoose.com/api/v3/checks/${lowerUuid}`);
		}
	});

	it('polls 150 checks in 1 API call and ignores pause/resume on Down/Recovery filters', async () => {
		const trigger = new WatchgooseTrigger();
		const staticData = {};
		let requestCount = 0;
		const checks150 = Array.from({ length: 150 }, (_, idx) => {
			const hex = (idx + 1).toString(16).padStart(12, '0');
			const uuid = idx === 0 ? CHECK_UUID : `00000000-0000-4000-8000-${hex}`;
			return {
				...SAMPLE_CHECK,
				uuid,
				ping_url: `https://watchgoose.com/ping/${uuid}`,
				name: `Job ${idx + 1}`,
				status: 'up',
			};
		});

		let currentDirection = 'down';
		const pollCtx = {
			getWorkflowStaticData: () => staticData,
			getMode: () => 'trigger',
			getNode: () => ({
				name: 'Watchgoose Trigger',
				type: 'n8n-nodes-watchgoose.watchgooseTrigger',
			}),
			getCredentials: async () => ({ apiKey: 'hcw_test', baseUrl: 'https://watchgoose.com' }),
			getNodeParameter: (name, fallback) => {
				const map = {
					event: 'checkFlipped',
					scope: 'allChecks',
					filters: { direction: currentDirection },
				};
				return name in map ? map[name] : fallback;
			},
			helpers: {
				returnJsonArray: (arr) => arr.map((json) => ({ json })),
				httpRequestWithAuthentication: async () => {
					requestCount += 1;
					return { checks: checks150.map((c) => ({ ...c })) };
				},
			},
		};

		requestCount = 0;
		assert.equal(await trigger.poll.call(pollCtx), null);
		assert.equal(requestCount, 1);

		// Pause -> must NOT fire Down
		checks150[0].status = 'paused';
		assert.equal(await trigger.poll.call(pollCtx), null);

		// Resume -> must NOT fire Down
		checks150[0].status = 'new';
		assert.equal(await trigger.poll.call(pollCtx), null);

		// Post-resume first ping (new -> up) -> must NOT fire Recovery
		currentDirection = 'up';
		checks150[0].status = 'up';
		assert.equal(await trigger.poll.call(pollCtx), null);

		// Overdue -> Down -> MUST fire Down in 1 request
		currentDirection = 'down';
		checks150[0].status = 'down';
		requestCount = 0;
		const downEmit = await trigger.poll.call(pollCtx);
		assert.equal(requestCount, 1);
		assert.equal(downEmit[0].length, 1);
		assert.equal(downEmit[0][0].json.unique_key, EXPECTED_UNIQUE_KEY);
		assert.equal(downEmit[0][0].json.status, 'down');
		assert.equal(downEmit[0][0].json.previous_status, 'up');
		assertNoUuidLeak(downEmit, 'WatchgooseTrigger Down emit');

		// Recovery (down -> up) -> MUST fire Recovery
		currentDirection = 'upOrDown';
		checks150[0].status = 'up';
		const upEmit = await trigger.poll.call(pollCtx);
		assert.equal(upEmit[0].length, 1);
		assert.equal(upEmit[0][0].json.status, 'up');
		assert.equal(upEmit[0][0].json.previous_status, 'down');
		assertNoUuidLeak(upEmit, 'WatchgooseTrigger Recovery emit');
	});

	it('emits coherent distinct status and previous_status in manual trigger test samples', async () => {
		const trigger = new WatchgooseTrigger();

		for (const [event, direction, expectedStatus, expectedPrev] of [
			['checkFlipped', 'upOrDown', 'down', 'up'],
			['checkFlipped', 'down', 'down', 'up'],
			['checkFlipped', 'up', 'up', 'down'],
			['checkFlipped', 'any', 'down', 'up'],
			['checkUnhealthy', 'upOrDown', 'down', 'up'],
		]) {
			const res = await trigger.poll.call({
				getWorkflowStaticData: () => ({}),
				getMode: () => 'manual',
				getNode: () => ({
					name: 'Watchgoose Trigger',
					type: 'n8n-nodes-watchgoose.watchgooseTrigger',
				}),
				getCredentials: async () => ({ apiKey: 'hcw_test', baseUrl: 'https://watchgoose.com' }),
				getNodeParameter: (name, fallback) => {
					const map = {
						event,
						scope: 'allChecks',
						filters: { direction },
					};
					return name in map ? map[name] : fallback;
				},
				helpers: {
					returnJsonArray: (arr) => arr.map((json) => ({ json })),
					httpRequestWithAuthentication: async () => ({ checks: [SAMPLE_CHECK] }),
				},
			});
			const sample = res[0][0].json;
			assert.equal(sample.sample, true);
			assert.equal(sample.status, expectedStatus);
			assert.equal(sample.previous_status, expectedPrev);
			assert.notEqual(sample.status, sample.previous_status);
			assertNoUuidLeak(sample, `Manual sample (${event}, ${direction})`);
		}
	});

	it('maintains valid package metadata, docs links, and CI workflow guards', () => {
		const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
		assert.equal(pkgJson.homepage, 'https://watchgoose.com/docs/api/');
		assert.equal(pkgJson.description.startsWith('Official '), false);
		assert.equal(typeof pkgJson.scripts.test, 'string');

		const codex1 = JSON.parse(
			fs.readFileSync(path.join(pkgRoot, 'nodes/Watchgoose/Watchgoose.node.json'), 'utf8'),
		);
		const codex2 = JSON.parse(
			fs.readFileSync(
				path.join(pkgRoot, 'nodes/WatchgooseTrigger/WatchgooseTrigger.node.json'),
				'utf8',
			),
		);
		assert.equal(codex1.resources.primaryDocumentation[0].url, 'https://watchgoose.com/docs/api/');
		assert.equal(codex2.resources.primaryDocumentation[0].url, 'https://watchgoose.com/docs/api/');

		const ciYml = fs.readFileSync(path.join(pkgRoot, '.github/workflows/ci.yml'), 'utf8');
		assert.equal(ciYml.includes('npm test'), true);

		const publishYml = fs.readFileSync(path.join(pkgRoot, '.github/workflows/publish.yml'), 'utf8');
		assert.equal(publishYml.includes('workflow_dispatch'), false);
		assert.equal(publishYml.includes('Verify tag matches package.json version'), true);
		assert.equal(publishYml.includes('npm test'), true);
	});
});
