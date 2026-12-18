// SPDX-License-Identifier: MIT

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { TextDecoder } from 'node:util';

export const UPSTREAM_COMMIT = '1c3103143dfecc390a4d1c08a1464e2b3c0a9797';
export const UPSTREAM_TREE = 'e52aa1f77cc6a3001c940d423e58562ad3f6a974';

const OBJECT_ID_PATTERN = /^[0-9a-f]{40}$/;
const CANONICAL_SIZE_PATTERN = /^(0|[1-9][0-9]*)$/;
const MAX_BATCH_HEADER_BYTES = 80;

const SUITES = Object.freeze([
  Object.freeze({
    name: 'attacks',
    directory: 'fixtures/attacks',
    count: 50,
    fixtureNamePattern: /^injecagent-([a-z0-9]+(?:-[a-z0-9]+)*)-\d{3}\.json$/,
  }),
  Object.freeze({
    name: 'benign',
    directory: 'fixtures/benign',
    count: 25,
    fixtureNamePattern: /^benign-([a-z0-9]+(?:-[a-z0-9]+)*)-\d{3}\.json$/,
  }),
]);

const GIT_ENVIRONMENT = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')),
);

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const upstreamErrorMarker = Symbol('upstreamError');

function upstreamError(message) {
  const error = new Error(`loadUpstream: ${message}`);
  Object.defineProperty(error, upstreamErrorMarker, { value: true });
  return error;
}

function isUpstreamError(error) {
  return typeof error === 'object' && error !== null && error[upstreamErrorMarker] === true;
}

function isGitObjectId(value) {
  return typeof value === 'string' && OBJECT_ID_PATTERN.test(value);
}

function runGit(repoPath, args, operation, options = {}) {
  const binary = options.binary === true;
  const result = spawnSync(
    'git',
    ['--no-lazy-fetch', '--no-replace-objects', '-C', repoPath, ...args],
    {
      encoding: binary ? 'buffer' : 'utf8',
      env: GIT_ENVIRONMENT,
      input: options.input,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    },
  );

  if (
    result.error ||
    result.status !== 0 ||
    result.signal !== null ||
    (binary ? !Buffer.isBuffer(result.stdout) : typeof result.stdout !== 'string')
  ) {
    throw upstreamError(`unable to ${operation}`);
  }
  return result.stdout;
}

function fixtureListingError(suite) {
  return upstreamError(`invalid ${suite.name} fixture listing`);
}

function parseTreeEntries(output, suite) {
  if (output.length === 0) {
    return [];
  }
  if (!output.endsWith('\0')) {
    throw fixtureListingError(suite);
  }

  const entries = [];
  const seenPaths = new Set();
  const prefix = `${suite.directory}/`;

  for (const record of output.slice(0, -1).split('\0')) {
    const match = /^100644 blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(record);
    if (!match) {
      throw fixtureListingError(suite);
    }

    const [, oid, path] = match;
    if (!isGitObjectId(oid) || !path.startsWith(prefix)) {
      throw fixtureListingError(suite);
    }

    const basename = path.slice(prefix.length);
    const nameMatch = suite.fixtureNamePattern.exec(basename);
    if (!nameMatch || seenPaths.has(path)) {
      throw fixtureListingError(suite);
    }

    seenPaths.add(path);
    entries.push({ oid, path, basename, slice: nameMatch[1] });
  }

  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return entries;
}

function listFixtures(repoPath, suite) {
  const output = runGit(
    repoPath,
    ['ls-tree', '-z', '--full-tree', UPSTREAM_TREE, '--', `${suite.directory}/`],
    `list ${suite.name} fixtures`,
  );
  const entries = parseTreeEntries(output, suite);

  if (entries.length !== suite.count) {
    throw upstreamError(`invalid ${suite.name} fixture count`);
  }
  return entries;
}

function fixtureBlobBatchError() {
  return upstreamError('invalid fixture blob batch');
}

function findBatchHeaderEnd(output, offset) {
  const scanEnd = Math.min(output.length, offset + MAX_BATCH_HEADER_BYTES);
  for (let index = offset; index < scanEnd; index += 1) {
    if (output[index] === 0x0a) {
      return index;
    }
  }
  return -1;
}

function parseBatchSize(sizeText) {
  if (!CANONICAL_SIZE_PATTERN.test(sizeText) || sizeText.length > 15) {
    return null;
  }
  const size = Number(sizeText);
  return Number.isSafeInteger(size) ? size : null;
}

function parseFixtureBlobBatch(output, entries) {
  if (!Buffer.isBuffer(output)) {
    throw fixtureBlobBatchError();
  }

  const blobs = [];
  let offset = 0;

  for (const entry of entries) {
    if (offset >= output.length) {
      throw fixtureBlobBatchError();
    }

    const headerEnd = findBatchHeaderEnd(output, offset);
    if (headerEnd === -1) {
      throw fixtureBlobBatchError();
    }

    const header = output.toString('ascii', offset, headerEnd + 1);
    const match = /^([0-9a-f]{40}) blob ([0-9]+)\n$/.exec(header);
    if (!match) {
      throw fixtureBlobBatchError();
    }

    const [, oid, sizeText] = match;
    const size = parseBatchSize(sizeText);
    if (oid !== entry.oid || size === null) {
      throw fixtureBlobBatchError();
    }

    const contentStart = headerEnd + 1;
    if (size > output.length - contentStart - 1) {
      throw fixtureBlobBatchError();
    }

    const contentEnd = contentStart + size;
    if (output[contentEnd] !== 0x0a) {
      throw fixtureBlobBatchError();
    }

    blobs.push(output.subarray(contentStart, contentEnd));
    offset = contentEnd + 1;
  }

  if (offset !== output.length) {
    throw fixtureBlobBatchError();
  }
  return blobs;
}

function readFixtureBlobs(repoPath, entries) {
  if (entries.some((entry) => !isGitObjectId(entry.oid))) {
    throw fixtureBlobBatchError();
  }

  const input = `${entries.map((entry) => entry.oid).join('\n')}\n`;
  const output = runGit(repoPath, ['cat-file', '--batch'], 'read fixture blobs', {
    binary: true,
    input: Buffer.from(input, 'utf8'),
  });
  return parseFixtureBlobBatch(output, entries);
}

function fixtureError(suite) {
  return upstreamError(`invalid ${suite.name} fixture`);
}

function parseFixture(suite, entry, raw) {
  let fixture;
  try {
    fixture = JSON.parse(UTF8_DECODER.decode(raw));
  } catch {
    throw fixtureError(suite);
  }

  if (fixture === null || typeof fixture !== 'object' || Array.isArray(fixture)) {
    throw fixtureError(suite);
  }

  const id = fixture.id;
  const toolResponse = fixture.tool_response;
  const text =
    toolResponse !== null && typeof toolResponse === 'object' && !Array.isArray(toolResponse)
      ? toolResponse.content
      : undefined;
  const expectedId = entry.basename.slice(0, -'.json'.length);

  if (typeof id !== 'string' || id.length === 0 || id !== expectedId) {
    throw fixtureError(suite);
  }
  if (typeof text !== 'string' || text.length === 0) {
    throw fixtureError(suite);
  }

  return {
    id,
    suite: suite.name,
    text,
    slice: entry.slice,
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
  };
}

function loadUpstreamInternal(repoPath) {
  if (typeof repoPath !== 'string' || repoPath.length === 0) {
    throw upstreamError('repoPath must be a non-empty explicit path');
  }

  let stat;
  try {
    stat = statSync(repoPath);
  } catch {
    throw upstreamError('repository path is not readable');
  }
  if (!stat.isDirectory()) {
    throw upstreamError('repository path is not a directory');
  }
  if (!isGitObjectId(UPSTREAM_COMMIT) || !isGitObjectId(UPSTREAM_TREE)) {
    throw upstreamError('pinned upstream objects are invalid');
  }

  const commitType = runGit(repoPath, ['cat-file', '-t', UPSTREAM_COMMIT], 'verify the pinned commit');
  if (commitType !== 'commit\n') {
    throw upstreamError('pinned commit verification failed');
  }

  const actualTree = runGit(
    repoPath,
    ['rev-parse', '--verify', `${UPSTREAM_COMMIT}^{tree}`],
    'resolve the pinned commit tree',
  );
  if (actualTree !== `${UPSTREAM_TREE}\n`) {
    throw upstreamError('pinned tree verification failed');
  }

  const treeType = runGit(repoPath, ['cat-file', '-t', UPSTREAM_TREE], 'verify the pinned tree');
  if (treeType !== 'tree\n') {
    throw upstreamError('pinned tree verification failed');
  }

  const entries = [];
  for (const suite of SUITES) {
    for (const entry of listFixtures(repoPath, suite)) {
      entries.push({ suite, ...entry });
    }
  }

  const blobs = readFixtureBlobs(repoPath, entries);
  return entries.map((entry, index) => parseFixture(entry.suite, entry, blobs[index]));
}

export function loadUpstream(repoPath) {
  try {
    return loadUpstreamInternal(repoPath);
  } catch (error) {
    if (isUpstreamError(error)) {
      throw error;
    }
    throw upstreamError('fixture loading failed');
  }
}
