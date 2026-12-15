import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodeListSearchItems,
	INodeListSearchResult,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

export interface WatchgooseCheck extends IDataObject {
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
	manual_resume?: boolean;
	methods?: string;
	subject?: string;
	subject_fail?: string;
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
	ping_url?: string;
	update_url?: string;
	pause_url?: string;
	resume_url?: string;
}

export interface WatchgooseFlip extends IDataObject {
	timestamp: string;
	up: number | string | boolean;
}

export function normalizeBaseUrl(rawBaseUrl: unknown): string {
	const value = typeof rawBaseUrl === 'string' && rawBaseUrl.trim() ? rawBaseUrl.trim() : 'https://watchgoose.com';
	return value.replace(/\/+$/, '');
}

export function extractCheckUuid(check: WatchgooseCheck): string | undefined {
	if (typeof check.ping_url !== 'string') {
		return undefined;
	}
	const match = check.ping_url.match(/\/ping\/([0-9a-fA-F-]{36})\/?$/);
	return match ? match[1] : undefined;
}

export function formatCheckOutput(check: WatchgooseCheck, simplify: boolean): IDataObject {
	const uuid = extractCheckUuid(check);
	if (simplify) {
		const simplified: IDataObject = {
			id: uuid ?? check.unique_key ?? '',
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
		return simplified;
	}

	const secretKeys = new Set(['ping_url', 'pause_url', 'resume_url', 'update_url']);
	const safe: IDataObject = {};
	for (const [key, value] of Object.entries(check)) {
		if (!secretKeys.has(key)) {
			safe[key] = value;
		}
	}

	return uuid ? { uuid, ...safe } : safe;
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

export async function getWatchgooseBaseUrl(this: IExecuteFunctions): Promise<string> {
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
): Promise<{ uuid: string; baseUrl: string }> {
	const credentials = await this.getCredentials('watchgooseApi');
	const baseUrl = normalizeBaseUrl(credentials.baseUrl);
	const trimmed = checkIdentifier.trim();

	if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(trimmed)) {
		return { uuid: trimmed, baseUrl };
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
			'This operation requires a check UUID or a read-write Watchgoose API key (hcw_...). Read-only keys omit check UUIDs and ping URLs.',
			{ itemIndex },
		);
	}

	return { uuid, baseUrl };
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
		const id = extractCheckUuid(check) ?? check.unique_key;
		if (!id) {
			continue;
		}
		const name = check.name || check.slug || id;
		const status = check.status ? ` (${check.status})` : '';
		const label = `${name}${status}`;
		if (
			needle &&
			!label.toLowerCase().includes(needle) &&
			!(check.slug ?? '').toLowerCase().includes(needle) &&
			!(check.tags ?? '').toLowerCase().includes(needle) &&
			!id.toLowerCase().includes(needle)
		) {
			continue;
		}
		results.push({
			name: label,
			value: id,
		});
	}

	results.sort((a, b) => a.name.localeCompare(b.name));
	return { results };
}
