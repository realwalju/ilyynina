import assert from 'node:assert/strict';
import test from 'node:test';
import arcade from '../api/arcade.js';
import callback from '../api/auth/callback.js';
import auth from '../api/_lib/arcade.js';

const origin = 'https://arcade.example';
const player = {id:'123',login:'pinballer',name:'Pinballer'};
const sessionToken = 'a'.repeat(64);

function useEnv(t, overrides = {}) {
  const env = {ARCADE_ORIGIN:origin, SESSION_SECRET:'test-only-'.repeat(4), TWITCH_CLIENT_ID:'unit-client',
    TWITCH_CLIENT_SECRET:'unit-secret', KV_REST_API_URL:'https://redis.example', KV_REST_API_TOKEN:'unit-token', ...overrides};
  for (const [key,value] of Object.entries(env)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
}

async function call(handler, action, options={}) {
  const {method='GET',game='raid',cookie='',headers={},params={}} = options;
  const sent = {};
  const res = {
    setHeader(name,value) { sent[name] = value; },
    getHeader(name) { return sent[name]; },
    end(data) { this.body = data && JSON.parse(data); }
  };
  const req = {method,headers:{origin,host:'arcade.example',cookie,...headers},query:{action,game,...params}};
  // Copy the body as a property descriptor so a getter is only read by the handler.
  const body = Object.getOwnPropertyDescriptor(options,'body');
  if (body) Object.defineProperty(req,'body',body);
  await handler(req,res);
  return {status:res.statusCode,headers:sent,body:res.body};
}

test('a valid run from another account is reported as wrong_account, not expired', async t => {
  useEnv(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({result:JSON.stringify(player)}));
  const cookie = 'nina_session=' + sessionToken;
  const day = new Date().toISOString().slice(0,10);
  for (const [game,type] of [['raid','raid-v1'],['patch','patch-v1']]) {
    const finish = ticket => call(arcade,'finish',{method:'POST',game,cookie,body:{ticket,history:[31340]}});
    const foreign = await finish(auth.signed(type,{day,version:1,player:'456'},10000));
    assert.deepEqual([foreign.status,foreign.body.error],[403,'wrong_account'],game);
    const expired = await finish(auth.signed(type,{day,version:1,player:player.id},-1));
    assert.deepEqual([expired.status,expired.body.error],[403,'expired_run'],game);
  }
});

test('Patch Bay refuses a non-integer maxVersion and oversized POST bodies are rejected before parsing', async t => {
  useEnv(t);
  t.mock.method(globalThis, 'fetch', async (url,options) => {
    const command = JSON.parse(options.body);
    if (command[0] === 'GET') return Response.json({result:JSON.stringify(player)});
    return Response.json({result:1});
  });
  const cookie = 'nina_session=' + sessionToken;
  const start = body => call(arcade,'start',{method:'POST',game:'patch',cookie,body});
  assert.equal((await start({maxVersion:'abc'})).status,409);
  assert.equal((await start({maxVersion:2})).status,200);
  let parsed = false;
  const huge = await call(arcade,'finish',{method:'POST',cookie,headers:{'content-length':'40000'},
    get body() { parsed = true; return {}; }});
  assert.deepEqual([huge.status,huge.body.error],[413,'payload_too_large']);
  assert.equal(parsed,false);
});

test('deployed origins must use HTTPS; plain HTTP is only for loopback development', async t => {
  useEnv(t, {ARCADE_ORIGIN:'http://nina.example'});
  assert.equal(auth.loginAvailable(),false);
  const login = await call(arcade,'login');
  assert.equal(login.headers.Location,'/raid-relay.html?signin=unavailable#leaderboard');
  for (const local of ['http://localhost:4175','http://127.0.0.1:4175']) {
    process.env.ARCADE_ORIGIN = local;
    assert.equal(auth.origin(),local);
  }
  process.env.ARCADE_ORIGIN = 'https://nina.example';
  assert.equal(auth.origin(),'https://nina.example');
});

test('a stale OAuth callback leaves a newer sign-in state cookie in place', async t => {
  useEnv(t);
  const first = await call(arcade,'login');
  const second = await call(arcade,'login');
  const firstState = new URL(first.headers.Location).searchParams.get('state');
  const newerCookie = second.headers['Set-Cookie'][0].split(';')[0];
  const stale = await call(callback,'',{cookie:newerCookie,params:{state:firstState,code:'old-code'}});
  assert.equal(stale.headers.Location,'/raid-relay.html?signin=expired#leaderboard');
  assert.equal(stale.headers['Set-Cookie'],undefined);
});
