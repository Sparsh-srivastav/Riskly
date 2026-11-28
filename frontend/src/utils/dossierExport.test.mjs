import assert from 'node:assert/strict';
import { downloadCSV, downloadJSON } from './dossierExport.js';

function createMockEnv() {
  const createdBlobs = [];
  const revokedUrls = [];
  const appendedNodes = [];
  const removedNodes = [];
  const clickedLinks = [];
  let urlCounter = 0;

  globalThis.Blob = class MockBlob {
    constructor(parts, options = {}) {
      this.parts = parts;
      this.options = options;
      createdBlobs.push(this);
    }
    async text() {
      return this.parts.map((p) => (typeof p === 'string' ? p : '')).join('');
    }
  };

  globalThis.URL = {
    createObjectURL(blob) {
      urlCounter += 1;
      const url = `blob:mock-${urlCounter}`;
      blob._url = url;
      return url;
    },
    revokeObjectURL(url) {
      revokedUrls.push(url);
    },
  };

  const body = {
    appendChild(node) {
      appendedNodes.push(node);
    },
    removeChild(node) {
      removedNodes.push(node);
    },
  };

  globalThis.document = {
    body,
    createElement(tag) {
      const attrs = {};
      return {
        tagName: tag.toUpperCase(),
        href: '',
        setAttribute(k, v) {
          attrs[k] = v;
        },
        getAttribute(k) {
          return attrs[k];
        },
        click() {
          clickedLinks.push({ href: this.href, download: attrs.download });
        },
      };
    },
  };

  return { createdBlobs, revokedUrls, appendedNodes, removedNodes, clickedLinks };
}

const env = createMockEnv();

downloadJSON([{ id: 1 }, { id: 2 }], 'custom.json');
assert.equal(env.createdBlobs.length, 1);
assert.equal(env.clickedLinks[0].download, 'custom.json');
const jsonPayload = JSON.parse(await env.createdBlobs[0].text());
assert.equal(jsonPayload.platform, 'Riskly');
assert.equal(jsonPayload.record_count, 2);
assert.equal(jsonPayload.data.length, 2);

downloadJSON({ id: 'single' });
const singleJson = JSON.parse(await env.createdBlobs[1].text());
assert.equal(singleJson.record_count, 1);
assert.equal(env.clickedLinks[1].download, 'riskly-dossier.json');

downloadCSV([]);
assert.equal(env.createdBlobs.length, 2);

downloadCSV([
  { entity: '=cmd|calc', note: 'say "hi"', extra: null },
  { entity: 'safe@okaxis', extra: 'ok' },
]);
assert.equal(env.createdBlobs.length, 3);
const csvText = await env.createdBlobs[2].text();
assert.ok(csvText.startsWith('\uFEFF'));
const lines = csvText.slice(1).split('\n');
assert.equal(lines[0], '"entity","note","extra"');
assert.equal(lines[1], `"'=cmd|calc","say ""hi""",""`);
assert.equal(lines[2], `"'safe@okaxis","","ok"`);
assert.equal(env.revokedUrls.length, 3);
assert.equal(env.appendedNodes.length, env.removedNodes.length);

console.log('dossierExport tests passed');
