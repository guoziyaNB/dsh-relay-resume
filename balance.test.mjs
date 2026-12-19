import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createWalletActions, queryBalance, registerBalance } from './balance.js'

const sample = {
  is_available: true,
  balance_infos: [{ currency: 'CNY', total_balance: '12.345678', granted_balance: '0.000000', topped_up_balance: '12.345678' }],
}
const input = { key: 'example-test-token', base: 'root' }
const endpoint = 'https://newapi.zhaohua.fun'
for (const [base, path] of [['root', '/user/balance'], ['v1', '/v1/user/balance']]) {
  test(`wallet GET ${path} uses bearer auth, no redirect and no caching`, async () => {
    let recorded
    const result = await queryBalance({ ...input, base }, async (url, options) => {
      recorded = { url, options }
      return Response.json({ ...sample, token: input.key, detail: input.key })
    })
    assert.equal(recorded.url, endpoint + path)
    assert.equal(recorded.options.method, 'GET')
    assert.equal(recorded.options.redirect, 'manual')
    assert.equal(recorded.options.cache, 'no-store')
    assert.equal(recorded.options.headers.Authorization, `Bearer ${input.key}`)
    assert.deepEqual(result, { available: true, balances: sample.balance_infos })
  })
}
test('unavailable and multiple currencies, including negative amounts', async () => {
  const rows = [...sample.balance_infos, { ...sample.balance_infos[0], currency: 'USD', total_balance: '-0.000001' }]
  const result = await queryBalance(input, async () => Response.json({ is_available: false, balance_infos: rows }))
  assert.deepEqual(result, { available: false, balances: rows })
})
test('reject arbitrary origins and invalid credentials before sending', async () => {
  let count = 0
  for (const value of [null, { ...input, base: 'https://other.example' }, { ...input, base: '__proto__' },
    { ...input, key: '' }, { ...input, key: 'Bearer test' }, { ...input, key: 'a\nb' }, { ...input, key: 'a'.repeat(2049) }]) {
    assert.deepEqual(await queryBalance(value, async () => { count++ }), { error: 'invalid' })
  }
  assert.equal(count, 0)
})
for (const [status, error] of [[302, 'redirect'], [307, 'redirect'], [401, 'auth'], [403, 'denied'], [404, 'path'], [429, 'rate'], [503, 'service']]) {
  test(`wallet ${status}: no body or redirect exposure`, async () => {
    const result = await queryBalance(input, async () => new Response(input.key, { status, headers: { Location: 'https://other.example' } }))
    assert.deepEqual(result, { error })
  })
}
test('malformed payloads never turn into a zero balance', async () => {
  for (const payload of ['<html>', 'a'.repeat(33000), '{}', JSON.stringify({ is_available: true, balance_infos: [] }),
    JSON.stringify({ is_available: true, balance_infos: [{ ...sample.balance_infos[0], total_balance: 'Infinity' }] })]) {
    assert.deepEqual(await queryBalance(input, async () => new Response(payload)), { error: 'format' })
  }
})
test('do not reflect upstream exceptions', async () => {
  const fail = async () => { throw Error(input.key) }
  assert.deepEqual(await queryBalance(input, fail), { error: 'network' })
  assert.deepEqual(await queryBalance(input, fail, AbortSignal.abort()), { error: 'timeout' })
})
test('authenticated route on loopback: same origin, legacy host, peer restrictions, disposal', async t => {
  let route, dispose, calls = 0, removed = false
  registerBalance({ effect(fn) { dispose = fn() }, webServer: { register(r) { route = r; return () => { removed = true } } } },
    async () => { calls++; return Response.json(sample) })
  assert.equal(route.auth, 'required')
  assert.equal(route.kind, 'exact')
  let peer = { principal: { kind: 'owner' } }
  const server = createServer((req, res) => route.handler(req, res, peer))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = `http://127.0.0.1:${server.address().port}`
  const send = (options = {}) => fetch(origin + route.path, { method: 'POST', redirect: 'error',
    headers: { origin, 'content-type': 'application/json', 'x-dsh-wallet': '1' }, body: JSON.stringify(input), ...options })
  const res = await send()
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await res.json(), { available: true, balances: sample.balance_infos })
  assert.equal((await send({ headers: { origin: 'https://other.example', 'content-type': 'application/json', 'x-dsh-wallet': '1' } })).status, 403)
  assert.equal((await send({ method: 'GET', body: undefined })).status, 403)
  const desktop = { 'content-type': 'application/json', 'x-dsh-wallet': '1', 'x-dsh-wallet-client': 'desktop' }
  const app = await send({ headers: desktop })
  assert.equal(app.status, 200)
  assert.deepEqual(await app.json(), { available: true, balances: sample.balance_infos })
  for (const headers of [{ ...desktop, origin: 'null' }, { ...desktop, origin: 'https://other.example' },
    { ...desktop, 'sec-fetch-site': 'cross-site' }, { 'content-type': 'application/json', 'x-dsh-wallet': '1' }]) {
    assert.equal((await send({ headers })).status, 403)
  }
  peer = { principal: { kind: 'guest' } }
  assert.equal((await send({ headers: desktop })).status, 403)
  assert.equal((await send()).status, 403)
  peer = undefined
  assert.equal((await send({ headers: desktop })).status, 403)
  assert.equal((await send()).status, 200)
  assert.equal(calls, 3)
  dispose(); assert.equal(removed, true)
})

test('desktop forwarding requires both a loopback socket and a local Host', async () => {
  let route
  registerBalance({ effect(fn) { fn() }, webServer: { register(r) { route = r; return () => {} } } },
    async () => assert.fail('unexpected wallet request'))
  for (const [host, remoteAddress] of [['127.0.0.1:3080', '192.0.2.1'], ['example.org', '::1']]) {
    const req = { method: 'POST', url: route.path, socket: { remoteAddress }, headers: {
      host, 'x-dsh-wallet': '1', 'x-dsh-wallet-client': 'desktop', 'content-type': 'application/json',
    } }
    const res = { setHeader() {}, end() {} }
    await route.handler(req, res, { principal: { kind: 'owner' } })
    assert.equal(res.statusCode, 403)
  }
})

function fixtureStore() {
  const records = new Map()
  return {
    records,
    async readRecord(k) { return records.get(k) },
    async modifyRecord(k, mutate) {
      const value = await mutate(records.get(k))
      if (value) records.set(k, structuredClone(value))
      return records.get(k)
    },
    async deleteRecord(k) { records.delete(k) },
  }
}

test('bind once, reopen with fresh service, refresh only the bound wallet, unbind', async () => {
  const store = fixtureStore(), requests = []
  const send = async (url, options) => {
    requests.push([url, options.headers.Authorization]); return Response.json(sample)
  }
  const run = createWalletActions(store, send)
  assert.deepEqual(await run({ action: 'refresh' }), { bound: false })
  assert.equal(requests.length, 0)
  const bound = await run({ action: 'bind', ...input })
  assert.equal(bound.bound, true)
  assert.equal(JSON.stringify(bound).includes(input.key), false)
  assert.deepEqual([...store.records.keys()], ['dsh-relay-resume/wallet'])
  const reopened = createWalletActions(store, send)
  const updated = await reopened({ action: 'refresh', key: 'replacement', base: 'https://other.example' })
  assert.deepEqual(updated, bound)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], requests[0])
  assert.equal(requests[1][0], endpoint + '/user/balance')
  assert.equal(requests[1][1], 'Bearer ' + input.key)
  assert.equal((await reopened({ action:'bind', ...input })).error, 'already')
  assert.deepEqual(await reopened({ action: 'unbind' }), { bound: false })
  assert.equal(store.records.size, 0)
  assert.deepEqual(await run({ action: 'refresh' }), { bound: false })
  assert.equal(requests.length, 2)
})

test('invalid binding is not persisted, refresh failure retains the original key', async () => {
  const store = fixtureStore()
  const denied = createWalletActions(store, async () => new Response(input.key, { status: 403 }))
  assert.deepEqual(await denied({ action: 'bind', ...input }), { error: 'denied' })
  assert.equal(store.records.size, 0)
  const run = createWalletActions(store, async () => Response.json(sample))
  await run({ action: 'bind', ...input })
  const failure = await denied({ action: 'refresh' })
  assert.equal(failure.error, 'denied'); assert.equal(failure.bound, true)
  assert.equal(JSON.stringify(failure).includes(input.key), false)
  assert.equal((await run({ action: 'refresh' })).available, true)
})

test('storage failure discloses no secrets, cancelled bind does not save', async () => {
  const store = fixtureStore()
  const run = createWalletActions(store, async () => Response.json(sample))
  assert.deepEqual(await run({ action:'bind', ...input }, AbortSignal.abort()), { error: 'timeout' })
  assert.equal(store.records.size, 0)
  store.modifyRecord = async () => { throw Error(input.key) }
  assert.deepEqual(await run({ action:'bind', ...input }), { error: 'storage' })
  assert.equal(store.records.size, 0)
})

test('parallel operations cannot replace a binding in progress', async () => {
  const store = fixtureStore()
  const run = createWalletActions(store, async () => Response.json(sample))
  const binding = run({action:'bind', ...input})
  assert.deepEqual(await run({action:'unbind'}), {error:'rate'})
  assert.equal((await binding).bound, true)
})
