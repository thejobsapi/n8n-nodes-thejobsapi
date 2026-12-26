import type { ILoadOptionsFunctions, INodeListSearchResult, INodeProperties } from 'n8n-workflow';
import { isRecord } from './transport';

export const cityField: INodeProperties = {
	displayName: 'City',
	name: 'city',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	modes: [
		{
			displayName: 'Search',
			name: 'list',
			type: 'list',
			placeholder: 'Start typing a city',
			typeOptions: { searchListMethod: 'findCities', searchable: true, searchFilterRequired: true },
		},
		{ displayName: 'By Name', name: 'name', type: 'string', placeholder: 'e.g. Austin, TX' },
	],
};

// Workflows created in 0.1.0 store a plain string.
export function cityValue(input: unknown): string {
	const raw = isRecord(input) ? input.value : input;
	return typeof raw === 'string' ? raw.trim() : '';
}
function fold(text: string): string {
	return text
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/['’.]/g, '')
		.replace(/[,\s-]+/g, ' ')
		.trim();
}
async function findCities(
	this: ILoadOptionsFunctions,
	filter = '',
): Promise<INodeListSearchResult> {
	const prefix = fold(filter);
	if (!prefix) return { results: [] };
	const country =
		this.getCurrentNodeParameter('access') === 'sample'
			? 'US'
			: String(this.getCurrentNodeParameter('country') || 'US').toUpperCase();
	if (!['US', 'CA', 'GB', 'AU', 'DE'].includes(country)) return { results: [] };
	const data: unknown = await this.helpers.httpRequest({
		method: 'GET',
		url: 'https://thejobsapi.com/integration-cities/' + country + '.json',
		json: true,
		timeout: 10000,
	});
	const results: INodeListSearchResult['results'] = [];
	if (isRecord(data) && Array.isArray(data.places)) {
		for (const name of data.places) {
			if (typeof name === 'string' && fold(name).startsWith(prefix))
				results.push({ name, value: name });
			if (results.length === 10) break;
		}
	}
	return { results };
}
export const cityMethods = { listSearch: { findCities } };
