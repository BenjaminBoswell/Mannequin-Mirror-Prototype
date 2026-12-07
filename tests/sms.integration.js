import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';

test('the SMS endpoint validates requests and reports Twilio outcomes', async t => {
  const accountSid = `AC${'1'.repeat(32)}`;
  const authToken = 'a'.repeat(32);
  const from = '+12025550100';
  const to = '+12025550123';
  const message = { sid: `SM${'2'.repeat(32)}`, status: 'queued' };
  const smsKey = 'local-sms-test-key';
  const sent = [];
  let providerError;

  t.mock.module('twilio', {
    defaultExport(sid, token) {
      assert.equal(sid, accountSid);
      assert.equal(token, authToken);
      return {
        messages: {
          async create(request) {
            sent.push(request);
            if (providerError) throw providerError;
            return message;
          }
        }
      };
    }
  });

  const { app, pool } = await import('../server.js');
  process.env.TWILIO_ACCOUNT_SID = accountSid;
  process.env.TWILIO_AUTH_TOKEN = authToken;
  process.env.TWILIO_PHONE_NUMBER = from;
  process.env.SMS_API_KEY = smsKey;

  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  });
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}/api/sms`;
  const validRequest = { to, body: 'Mannequin Mirror SMS test' };

  async function post(body, key = smsKey) {
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['X-SMS-Key'] = key;
    const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }

  await t.test('rejects missing and incorrect SMS keys', async () => {
    assert.equal((await post(validRequest, null)).status, 401);
    assert.equal((await post(validRequest, 'incorrect')).status, 401);
    assert.equal(sent.length, 0);
  });

  await t.test('rejects invalid recipients and message bodies', async () => {
    assert.equal((await post({ ...validRequest, to: '2025550123' })).status, 400);
    assert.equal((await post({ ...validRequest, body: '  ' })).status, 400);
    assert.equal((await post({ ...validRequest, body: 'a'.repeat(1601) })).status, 400);
    assert.equal(sent.length, 0);
  });

  await t.test('reports missing SMS configuration without contacting the provider', async () => {
    delete process.env.SMS_API_KEY;
    assert.equal((await post(validRequest)).status, 503);
    process.env.SMS_API_KEY = smsKey;

    delete process.env.TWILIO_PHONE_NUMBER;
    assert.equal((await post(validRequest)).status, 503);
    process.env.TWILIO_PHONE_NUMBER = from;
    assert.equal(sent.length, 0);
  });

  await t.test('returns Twilio acceptance and passes the trimmed message to the SDK', async () => {
    assert.deepEqual(await post({ ...validRequest, body: `  ${validRequest.body}  ` }), {
      status: 202, body: message
    });
    assert.deepEqual(sent, [{ to, from, body: validRequest.body }]);
  });

  await t.test('reports a provider failure without exposing provider error details', async () => {
    providerError = new Error('simulated detail from provider');
    const response = await post(validRequest);
    assert.equal(response.status, 502);
    assert.equal(typeof response.body.error, 'string');
    assert.ok(!response.body.error.includes(providerError.message));
    assert.equal(sent.length, 2);
  });
});
