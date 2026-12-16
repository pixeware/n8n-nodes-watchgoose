import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INode,
	INodeListSearchItems,
	INodeListSearchResult,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

export interface WatchgooseCheck extends IDataObject {
	uuid?: string;
	name?: string;
	slug?: string;
	tags?: string;
	desc?: string;
	grace?: number;
	n_pings?: number;
	status?: string;
	started?: boolean;
	last_ping?: string | null;
	next_ping?: string | null;
	last_duration?: number;
	manual_resume?: boolean;
	methods?: string;
	subject?: string;
	subject_fail?: string;
	start_kw?: string;
	success_kw?: string;
	failure_kw?: string;
	filter_subject?: boolean;
	filter_body?: boolean;
	filter_http_body?: boolean;
	filter_default_fail?: boolean;
	channels?: string;
	timeout?: number;
	schedule?: string;
	tz?: string;
	unique_key?: string;
	badge_url?: string;
	ping_url?: string;
	update_url?: string;
	pause_url?: string;
	resume_url?: string;
}

export interface WatchgooseFlip extends IDataObject {
	timestamp: string;
	up: number | string | boolean;
}

export const CHECK_ID_REGEX_SOURCE =
	'^([0-9a-f]{40}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$';
const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const UNIQUE_KEY_REGEX = /^[0-9a-f]{40}$/;

export function assertValidCheckIdentifier(
	identifier: string,
	node: INode,
	itemIndex?: number,
): string {
	const trimmed = identifier.trim();
	if (UNIQUE_KEY_REGEX.test(trimmed)) {
		return trimmed;
	}
	if (UUID_REGEX.test(trimmed)) {
		return trimmed.toLowerCase();
	}
	throw new NodeOperationError(
		node,
		'Check identifier must be a 40-character lowercase hex unique_key or a 36-character UUID.',
		itemIndex !== undefined ? { itemIndex } : undefined,
	);
}

const SECRET_CHECK_KEYS = new Set([
	'uuid',
	'code',
	'ping_url',
	'pause_url',
	'resume_url',
	'update_url',
	'badge_url',
]);

/**
 * Pure TypeScript SHA-1 digest over ASCII text, used exclusively to derive
 * Watchgoose's public 40-char `unique_key = sha1(uuid_hex.slice(0, 16))`
 * without importing Node builtins restricted by n8n Cloud verification.
 */
function sha1AsciiHex(input: string): string {
	const bytes: number[] = [];
	for (let i = 0; i < input.length; i++) {
		bytes.push(input.charCodeAt(i) & 0xff);
	}
	const bitLength = bytes.length * 8;
	bytes.push(0x80);
	while (bytes.length % 64 !== 56) {
		bytes.push(0);
	}
	// Message length fits in 32 bits (input is always 16 ASCII bytes = 128 bits)
	bytes.push(0, 0, 0, 0);
	bytes.push(
		(bitLength >>> 24) & 0xff,
		(bitLength >>> 16) & 0xff,
		(bitLength >>> 8) & 0xff,
		bitLength & 0xff,
	);

	let h0 = 0x67452301;
	let h1 = 0xefcdab89;
	let h2 = 0x98badcfe;
	let h3 = 0x10325476;
	let h4 = 0xc3d2e1f0;

	const w = new Array<number>(80);
	const rotl = (n: number, b: number): number => ((n << b) | (n >>> (32 - b))) >>> 0;

	for (let offset = 0; offset < bytes.length; offset += 64) {
		for (let i = 0; i < 16; i++) {
			const idx = offset + i * 4;
			w[i] =
				((bytes[idx] << 24) |
					(bytes[idx + 1] << 16) |
					(bytes[idx + 2] << 8) |
					bytes[idx + 3]) >>>
				0;
		}
		for (let i = 16; i < 80; i++) {
			w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
		}

		let a = h0;
		let b = h1;
		let c = h2;
		let d = h3;
		let e = h4;

		for (let i = 0; i < 80; i++) {
			let f: number;
			let k: number;
			if (i < 20) {
				f = ((b & c) | (~b & d)) >>> 0;
				k = 0x5a827999;
			} else if (i < 40) {
				f = (b ^ c ^ d) >>> 0;
				k = 0x6ed9eba1;
			} else if (i < 60) {
				f = ((b & c) | (b & d) | (c & d)) >>> 0;
				k = 0x8f1bbcdc;
			} else {
				f = (b ^ c ^ d) >>> 0;
				k = 0xca62c1d6;
			}

			const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
			e = d;
			d = c;
			c = rotl(b, 30);
			b = a;
			a = temp;
		}

		h0 = (h0 + a) >>> 0;
		h1 = (h1 + b) >>> 0;
		h2 = (h2 + c) >>> 0;
		h3 = (h3 + d) >>> 0;
		h4 = (h4 + e) >>> 0;
	}

	const toHex = (n: number): string => n.toString(16).padStart(8, '0');
	return `${toHex(h0)}${toHex(h1)}${toHex(h2)}${toHex(h3)}${toHex(h4)}`;
}

/**
 * Derives Watchgoose's non-secret 40-char `unique_key` from a 36-char check UUID,
 * matching `Check.unique_key` in `hc/api/models.py` (`sha1(code.hex[:16])`).
 */
export function deriveUniqueKeyFromUuid(uuid: string): string {
	const compact = uuid.trim().replace(/-/g, '').toLowerCase();
	if (!/^[0-9a-f]{32}$/.test(compact)) {
		throw new Error('Invalid Watchgoose check UUID');
	}
	return sha1AsciiHex(compact.slice(0, 16));
}

export function normalizeBaseUrl(rawBaseUrl: unknown): string {
	const value =
		typeof rawBaseUrl === 'string' && rawBaseUrl.trim()
			? rawBaseUrl.trim()
			: 'https://watchgoose.com';
	return value.replace(/\/+$/, '');
}

export function extractCheckUuid(check: WatchgooseCheck): string | undefined {
	if (typeof check.uuid === 'string' && UUID_REGEX.test(check.uuid.trim())) {
		return check.uuid.trim().toLowerCase();
	}
	if (typeof check.ping_url !== 'string') {
		return undefined;
	}
	const match = check.ping_url.match(/\/ping\/([0-9a-fA-F-]{36})\/?$/);
	return match ? match[1].toLowerCase() : undefined;
}

export function extractCheckUniqueKey(check: WatchgooseCheck): string | undefined {
	if (typeof check.unique_key === 'string' && UNIQUE_KEY_REGEX.test(check.unique_key.trim())) {
		return check.unique_key.trim();
	}
	const uuid = extractCheckUuid(check);
	if (uuid) {
		return deriveUniqueKeyFromUuid(uuid);
	}
	return undefined;
}

export function sanitizeIdentifierToUniqueKey(identifier: string): string {
	const trimmed = identifier.trim();
	if (UNIQUE_KEY_REGEX.test(trimmed)) {
		return trimmed;
	}
	if (UUID_REGEX.test(trimmed)) {
		return deriveUniqueKeyFromUuid(trimmed);
	}
	return trimmed;
}

export function formatCheckOutput(
	check: WatchgooseCheck,
	simplify: boolean,
	baseUrl?: string,
): IDataObject {
	const uniqueKey = extractCheckUniqueKey(check) ?? '';
	const dashboardUrl =
		baseUrl && uniqueKey ? `${normalizeBaseUrl(baseUrl)}/cloaked/${uniqueKey}/` : undefined;

	if (simplify) {
		const simplified: IDataObject = {
			unique_key: uniqueKey,
			name: check.name ?? '',
			slug: check.slug ?? '',
			status: check.status ?? '',
			tags: check.tags ?? '',
			grace: check.grace ?? 0,
			n_pings: check.n_pings ?? 0,
			last_ping: check.last_ping ?? null,
			next_ping: check.next_ping ?? null,
		};
		if (check.schedule !== undefined) {
			simplified.schedule = check.schedule;
			simplified.tz = check.tz ?? 'UTC';
		} else if (check.timeout !== undefined) {
			simplified.timeout = check.timeout;
		}
		if (dashboardUrl) {
			simplified.dashboard_url = dashboardUrl;
		}
		return simplified;
	}

	const safe: IDataObject = {};
	if (uniqueKey) {
		safe.unique_key = uniqueKey;
	}
	if (dashboardUrl) {
		safe.dashboard_url = dashboardUrl;
	}
	for (const [key, value] of Object.entries(check)) {
		if (!SECRET_CHECK_KEYS.has(key) && key !== 'unique_key') {
			safe[key] = value;
		}
	}

	return safe;
}

export function sanitizePingOutput(ping: IDataObject): IDataObject {
	const safe: IDataObject = {};
	for (const [key, value] of Object.entries(ping)) {
		if (key === 'body_url') {
			safe.has_body = typeof value === 'string' && value.length > 0;
			continue;
		}
		safe[key] = value;
	}
	if (!('has_body' in safe)) {
		safe.has_body = false;
	}
	return safe;
}

export async function watchgooseApiRequest(
	this: IExecuteFunctions | ILoadOptionsFunctions | IPollFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body?: IDataObject,
	qs?: IDataObject,
): Promise<IDataObject> {
	const credentials = await this.getCredentials('watchgooseApi');
	const baseUrl = normalizeBaseUrl(credentials.baseUrl);

	const options: IHttpRequestOptions = {
		method,
		url: `${baseUrl}/api/v3${endpoint}`,
		json: true,
	};

	if (qs && Object.keys(qs).length > 0) {
		options.qs = qs;
	}

	if (body && Object.keys(body).length > 0) {
		options.body = body;
	} else if (method === 'POST') {
		options.body = {};
	}

	const response = await this.helpers.httpRequestWithAuthentication.call(
		this,
		'watchgooseApi',
		options,
	);

	if (typeof response === 'object' && response !== null) {
		return response as IDataObject;
	}

	return { response };
}

export async function watchgooseApiTextRequest(
	this: IExecuteFunctions,
	endpoint: string,
): Promise<string> {
	const credentials = await this.getCredentials('watchgooseApi');
	const baseUrl = normalizeBaseUrl(credentials.baseUrl);

	const response = await this.helpers.httpRequestWithAuthentication.call(this, 'watchgooseApi', {
		method: 'GET',
		url: `${baseUrl}/api/v3${endpoint}`,
		json: false,
	});

	return typeof response === 'string' ? response : JSON.stringify(response);
}

export async function getWatchgooseBaseUrl(
	this: IExecuteFunctions | ILoadOptionsFunctions | IPollFunctions,
): Promise<string> {
	const credentials = await this.getCredentials('watchgooseApi');
	return normalizeBaseUrl(credentials.baseUrl);
}

export async function sendWatchgoosePing(
	this: IExecuteFunctions,
	options: IHttpRequestOptions,
): Promise<string> {
	const res = await this.helpers.httpRequest(options);
	return typeof res === 'string' ? res.trim() : JSON.stringify(res);
}

export async function resolveCheckUuid(
	this: IExecuteFunctions,
	checkIdentifier: string,
	itemIndex: number,
): Promise<{ uuid: string; uniqueKey: string; baseUrl: string }> {
	const credentials = await this.getCredentials('watchgooseApi');
	const baseUrl = normalizeBaseUrl(credentials.baseUrl);
	const trimmed = assertValidCheckIdentifier(checkIdentifier, this.getNode(), itemIndex);

	if (UUID_REGEX.test(trimmed)) {
		const uuid = trimmed.toLowerCase();
		return {
			uuid,
			uniqueKey: deriveUniqueKeyFromUuid(uuid),
			baseUrl,
		};
	}

	const check = (await watchgooseApiRequest.call(
		this,
		'GET',
		`/checks/${encodeURIComponent(trimmed)}`,
	)) as WatchgooseCheck;

	const uuid = extractCheckUuid(check);
	if (!uuid) {
		throw new NodeOperationError(
			this.getNode(),
			'This operation requires a read-write Watchgoose API key (hcw_...) or a check UUID. Read-only API keys omit check UUIDs and ping URLs.',
			{ itemIndex },
		);
	}

	const uniqueKey = extractCheckUniqueKey(check) ?? deriveUniqueKeyFromUuid(uuid);
	return { uuid, uniqueKey, baseUrl };
}

export async function searchChecks(
	this: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodeListSearchResult> {
	const data = await watchgooseApiRequest.call(this, 'GET', '/checks/');
	const checks = Array.isArray(data.checks) ? (data.checks as WatchgooseCheck[]) : [];
	const needle = (filter ?? '').trim().toLowerCase();

	const results: INodeListSearchItems[] = [];
	for (const check of checks) {
		const uniqueKey = extractCheckUniqueKey(check);
		if (!uniqueKey) {
			continue;
		}
		const name = check.name || check.slug || uniqueKey;
		const status = check.status ? ` (${check.status})` : '';
		const label = `${name}${status}`;
		if (
			needle &&
			!label.toLowerCase().includes(needle) &&
			!(check.slug ?? '').toLowerCase().includes(needle) &&
			!(check.tags ?? '').toLowerCase().includes(needle) &&
			!uniqueKey.toLowerCase().includes(needle)
		) {
			continue;
		}
		results.push({
			name: label,
			value: uniqueKey,
		});
	}

	results.sort((a, b) => a.name.localeCompare(b.name));
	return { results };
}
