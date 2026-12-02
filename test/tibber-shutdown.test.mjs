import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createTibberMonitor} from '../tibber.mjs';

test('Tibber close waits for an in-flight connection request before closing history', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overwatch-tibber-shutdown-'));
  const originalFetch = globalThis.fetch;
  let resolveFetch;
  let fetchStarted = false;

  globalThis.fetch = () => {
    fetchStarted = true;
    return new Promise(resolve => {
      resolveFetch = () => resolve({
        ok: true,
        json: async () => ({
          data: {
            viewer: {
              websocketSubscriptionUrl: 'wss://example.invalid/graphql',
              homes: [{
                id: 'test-home',
                appNickname: 'Test home',
                features: {realTimeConsumptionEnabled: true},
              }],
            },
          },
        }),
      });
    });
  };

  const monitor = createTibberMonitor({
    token: 'test-token',
    homeId: 'test-home',
    dbPath: path.join(dir, 'overwatch.sqlite'),
    historyFile: path.join(dir, 'tibber-history.json'),
  });

  try {
    assert.equal(fetchStarted, true);
    let closeFinished = false;
    const closing = monitor.close().then(() => { closeFinished = true; });

    await Promise.resolve();
    assert.equal(closeFinished, false, 'close should wait for the pending connection request');

    resolveFetch();
    await closing;
    assert.equal(closeFinished, true);

    await assert.rejects(
      async () => monitor.close().then(() => monitor.getHistory()),
      /closed/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('Tibber close is safe when no connection is configured and can be called repeatedly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overwatch-tibber-close-'));
  const monitor = createTibberMonitor({
    token: '',
    dbPath: path.join(dir, 'overwatch.sqlite'),
    historyFile: path.join(dir, 'tibber-history.json'),
  });

  try {
    const first = monitor.close();
    const second = monitor.close();
    assert.equal(first, second);
    await first;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
