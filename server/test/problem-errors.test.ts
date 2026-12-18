import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createApp, handleError, JSON_BODY_LIMIT, type AppContext } from '../src/app.js';

describe('error responses', () => {
  let context: AppContext;
  beforeEach(() => { context = createApp(':memory:', true); });
  afterEach(() => { vi.restoreAllMocks(); context.db.close(); });

  const problem = (status: number) => ({
    type: 'about:blank',
    status,
    title: expect.any(String),
    detail: expect.any(String),
    instance: expect.stringMatching(/^urn:request:[\w.-]+$/),
  });

  it('answers an unknown API route as application/problem+json and keeps success and error', async () => {
    const res = await request(context.app).get('/api/nothing-here');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toEqual({ ...problem(404), title: 'Not Found', success: false, error: 'Not found', detail: 'Not found' });
    expect(res.body.instance).toBe(`urn:request:${res.headers['x-request-id']}`);
  });

  it('answers a missing record the same way, with the message the client already shows', async () => {
    const res = await request(context.app).get('/api/vehicles/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(404), success: false, error: 'Vehicle not found' });
  });

  it('answers a rejected value with the explanation in detail and in error', async () => {
    const res = await request(context.app).post('/api/deliveries').send({ destination_address: '', dropoff_lat: 1, dropoff_lng: 1 });
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(400), title: 'Bad Request', success: false });
    expect(res.body.error).toBe(res.body.detail);
  });

  it('answers a body that is not JSON with 400 and the old error text', async () => {
    const res = await request(context.app).post('/api/deliveries').set('Content-Type', 'application/json').send('{"destination_address":');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(400), success: false, error: 'Invalid JSON body' });
  });

  it('answers a body over the limit with 413', async () => {
    const res = await request(context.app).post('/api/deliveries').send({ destination_address: 'x'.repeat(20_000), dropoff_lat: 1, dropoff_lng: 1 });
    expect(res.status).toBe(413);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(413), title: 'Payload Too Large', success: false, error: 'Payload Too Large' });
    expect(res.body.detail).toContain(JSON_BODY_LIMIT);
  });

  it('accepts a body just under the limit', async () => {
    const res = await request(context.app).post('/api/telemetry/ingest').send({ vehicle_id: 'x'.repeat(15_000) });
    expect(res.status).not.toBe(413);
  });

  it.each([
    ['text/plain', 'destination_address=x'],
    ['application/x-www-form-urlencoded', 'destination_address=x&dropoff_lat=1&dropoff_lng=1'],
    ['application/xml', '<a/>'],
  ])('answers a %s body on a JSON route with 415', async (type, body) => {
    const res = await request(context.app).post('/api/deliveries').set('Content-Type', type).send(body);
    expect(res.status).toBe(415);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(415), title: 'Unsupported Media Type', success: false });
  });

  it('does not ask for a content type when there is no body', async () => {
    const res = await request(context.app).get('/api/vehicles');
    expect(res.status).toBe(200);
    const noBody = await request(context.app).post('/api/deliveries/some-id/assign');
    expect(noBody.status).toBe(400);
    expect(noBody.body.error).toBe('vehicle_id is required');
  });

  it('accepts JSON with a charset parameter', async () => {
    const res = await request(context.app).post('/api/deliveries').set('Content-Type', 'application/json; charset=utf-8')
      .send(JSON.stringify({ destination_address: 'Endla 45, Tallinn', dropoff_lat: 59.427, dropoff_lng: 24.724 }));
    expect(res.status).toBe(201);
  });

  it('answers an unknown path outside the API with a problem, not an HTML page', async () => {
    const res = await request(context.app).post('/somewhere').send({});
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  });

  it('answers a forced 500 with a generic body: no stack, SQL or file path', async () => {
    const secret = 'SQLITE_ERROR near "SELECT * FROM vehicles": C:\\data\\private\\logiroute.db';
    vi.spyOn(context.db, 'prepare').mockImplementation(() => { throw new Error(secret); });
    const res = await request(context.app).get('/api/vehicles');
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(500), title: 'Internal Server Error', success: false, error: 'Internal Server Error' });
    const text = JSON.stringify(res.body);
    for (const leaked of ['SQLITE', 'SELECT', 'private', 'logiroute.db', 'stack', 'at ']) expect(text).not.toContain(leaked);
    expect(Object.keys(res.body).sort()).toEqual(['detail', 'error', 'instance', 'status', 'success', 'title', 'type']);
  });

  it('answers a malformed address with 400 and no details', async () => {
    const res = await request(context.app).get('/api/vehicles/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ ...problem(400), success: false, error: 'Bad Request' });
  });
});

describe('the last error handler', () => {
  it('turns any unexpected error into a generic 500 and keeps its message and stack out of the body', async () => {
    const app = express();
    app.get('/boom', () => { throw new Error('C:\\secret\\path.ts line 12 password=hunter2'); });
    app.use(handleError);
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 500, title: 'Internal Server Error', success: false, error: 'Internal Server Error' });
    expect(JSON.stringify(res.body)).not.toMatch(/secret|hunter2|path\.ts|stack/);
  });
});
