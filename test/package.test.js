'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const { TheJobsApi: Credential } = require('../dist/credentials/TheJobsApi.credentials.js');
const { TheJobsApi: Node } = require('../dist/nodes/TheJobsApi/TheJobsApi.node.js');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

describe('package', () => {
	it('sends the key as a bearer token and tests it without fetching jobs', () => {
		const credential = new Credential();

		assert.equal(
			credential.authenticate.properties.headers.Authorization,
			'=Bearer {{$credentials.apiKey}}',
		);
		assert.equal(credential.properties[0].typeOptions.password, true);
		assert.equal(credential.test.request.url, '/v1/stats');
	});

	it('asks for 50 jobs by default and never for all', () => {
		const { properties } = new Node().description;
		const property = (name) => properties.find((candidate) => candidate.name === name);

		assert.equal(property('returnAll').default, false);
		assert.equal(property('limit').default, 50);
	});

	it('declares files that the build produces', () => {
		for (const file of [...manifest.n8n.nodes, ...manifest.n8n.credentials]) {
			assert.ok(fs.existsSync(path.join(root, file)), file);
		}
		assert.equal(manifest.dependencies, undefined);
	});

	it('ships an example workflow that matches the node', () => {
		const workflow = JSON.parse(
			fs.readFileSync(path.join(root, 'examples/search-new-jobs.json'), 'utf8'),
		);
		const node = workflow.nodes.find((candidate) => candidate.name === 'Search jobs');
		const { description } = new Node();

		assert.equal(node.type, `${manifest.name}.${description.name}`);
		assert.equal(node.credentials, undefined);
		const known = new Set(description.properties.map((candidate) => candidate.name));
		for (const name of Object.keys(node.parameters)) assert.ok(known.has(name), name);
		const filters = description.properties.find((candidate) => candidate.name === 'filters');
		const filterNames = new Set(filters.options.map((option) => option.name));
		for (const name of Object.keys(node.parameters.filters)) assert.ok(filterNames.has(name), name);
	});
});
