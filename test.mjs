import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { apply } from './index.js'
import { retryDelay } from './policy.js'
import { allowedURL } from './relay.js'

const allowed = 'https://newapi.zhaohua.fun/v1'
const other = 'https://other.example/v1'
for (const url of [allowed, 'https://newapi.zhaohua.fun', 'https://NEWAPI.ZHAOHUA.FUN:443/v1/']) {
  test(`allow ${url}`, () => assert.equal(allowedURL(url), true))
}
for (const url of [other, 'http://newapi.zhaohua.fun', 'https://newapi.zhaohua.fun:8443',
  'https://newapi.zhaohua.fun.example', 'https://x.newapi.zhaohua.fun', 'https://newapi.zhaohua.fun@other.example',
  'https://user@newapi.zhaohua.fun', 'https://other.example/newapi.zhaohua.fun', 'https://newapi.zhaohua.fun./',
  allowed + '?url=other', 'newapi.zhaohua.fun', undefined]) {
  test(`block ${url}`, () => assert.equal(allowedURL(url), false))
}

const down = { kind: 'error', error: { code: 'SERVER', status: 502, message: 'bad gateway' } }
const user = { source: { kind: 'user' }, id: 'input', content: [{ type: 'text', text: '继续做' }] }
const blocked = [
  { status: 402, message: 'Bad gateway' }, { code: 'HTTP_402' }, { code: 'QUOTA', status: 503 },
  { code: 'ACCOUNT_QUOTA', message: 'timeout' }, { status: 429, message: 'insufficient_quota' },
  { code: 'SERVER', message: '{"error":{"message":"当前令牌额度已用尽"}}' },
  { code: 'TRANSPORT', message: '预扣费失败：剩余金额不足' },
  { code: 'RATE_LIMIT', message: 'Too many requests: insufficient balance' },
  { status: 503, message: '上游返回 402' }, { status: 502, message: '请充值' },
  { status: 500, message: '\\u4f59\\u989d\\u4e0d\\u8db3' }, { status: 429 },
  { status: 429, message: 'billing_hard_limit_reached' }, { code: 'SERVER', message: 'Invalid API key' },
  { status: 503, message: 'context_length_exceeded' }, { status: 403, message: 'timeout' },
  { code: 'ABORTED', message: 'network error' }, { code: 'AUTH', message: 'Bad gateway' },
  { code: 'UNKNOWN', message: 'other error' }, { code: 'TIMEOUT', providerRetryAfterMs: 301000 },
]
for (const [i, e] of blocked.entries()) test(`skip ${i}: ${JSON.stringify(e)}`, () => assert.equal(retryDelay(e, 0), null))
for (const e of [{ code: 'TIMEOUT' }, { code: 'STREAM_CLOSED' }, { code: 'EMPTY_RESPONSE' },
  { code: 'TRANSPORT' }, { message: 'ECONNRESET' }, { code: 'HTTP_504' }, { message: '无可用渠道' },
  { status: 503 }, { message: 'fetch failed' }, { code: 'PI_AI_ERROR', message: 'socket hang up' }]) {
  test(`resume: ${JSON.stringify(e)}`, () => assert.equal(retryDelay(e, 0), 5000))
}
test('rate and retry-after', () => {
  assert.equal(retryDelay({ status: 429, message: 'Too many requests' }, 1), 60000)
  assert.equal(retryDelay({ code: 'SERVER', providerRetryAfterMs: 80000 }, 1), 80000)
})

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const ctx = new EventEmitter()
  ctx.inject = () => {} // No Web server in the agent-only fixture.
  const profile = { baseURL: allowed }
  const services = {
    llm: { listConfigurableProviders: () => [{ provider: 'relay', settingsNs: 'pi', settingsPath: ['providers', 'relay'] }] },
    settings: { describe: opts => opts.redactSecrets ? [{ ns: 'pi', value: { providers: { relay: profile } } }] : [] },
  }
  ctx.get = name => services[name]
  ctx.effect = fn => { ctx.unload = fn() }
  apply(ctx)
  function chat(id, header = {}, mode = 'modern', endpoint = allowed) {
    const sent = []
    const session = { header, id }
    const agent = { session, id, inbox: { nextStep: [], nextTurn: [] }, followup(msg) {
      sent.push(msg)
      ctx.emit('agent/inbox/inserted', { agent, message: msg })
    } }
    const selection = { provider: 'relay', model: 'chat' }
    if (mode === 'legacy') agent.options = selection
    else agent.model = { current: () => selection }
    let turn = 0
    const event = (type, data) => ctx.emit('session/event', session, { type, data })
    const status = status => { agent.status = status; ctx.emit('agent/status', { agent, status }) }
    function run(reason = down, input = user, idle = true) {
      status('running'); event('turn/start', { turn: ++turn })
      event('user/message', input); event('user/message', { source: { kind: 'runtime-context' } })
      const req = { sessionId: id, ...selection }
      let passed = 0
      ctx.emit('llm/stream', req, () => passed++)
      if (mode === 'modern') ctx.emit('llm-pi-ai/request-headers', { ...req, baseURL: endpoint }, {}, () => passed++)
      assert.equal(passed, mode === 'modern' ? 2 : 1)
      event('assistant/attempt', {}); event('turn/end', { turn, reason })
      if (idle) status('idle')
    }
    return { sent, agent, run, event, status, selection }
  }
  return { ctx, chat, profile, services, tick: n => t.mock.timers.tick(n) }
}
test('legacy Android: only the configured host works', t => {
  const { chat, profile, tick } = setup(t); const a = chat('a', {}, 'legacy')
  a.run(); tick(5000); assert.equal(a.sent.length, 1)
  profile.baseURL = other; a.run(); tick(5000); assert.equal(a.sent.length, 1)
})
test('actual endpoint mismatch, missing headers and parallel permitted host', t => {
  const { chat, tick } = setup(t)
  const a = chat('a', {}, 'modern', other), b = chat('b', {}, 'unknown'), c = chat('c')
  a.run(); b.run(); c.run(); tick(5000); assert.deepEqual([a.sent.length, b.sent.length, c.sent.length], [0, 0, 1])
})
for (const change of ['baseURL', 'model', 'provider', 'settings/document-updated', 'llm/adapters-updated', 'unknown']) {
  test(`stop after route change: ${change}`, t => {
    const { ctx, chat, tick, profile, services } = setup(t); const a = chat('a'); a.run()
    if (change === 'baseURL') profile.baseURL = other
    else if (change === 'model' || change === 'provider') a.selection[change] = 'changed'
    else if (change === 'unknown') delete services.settings
    else ctx.emit(change)
    tick(5000); assert.equal(a.sent.length, 0)
  })
}
for (const kind of ['completed', 'blocked', 'aborted', 'max-tokens', 'interrupted', 'forked']) {
  test(`no send on ${kind}`, t => {
    const { chat, tick } = setup(t); const a = chat('a')
    a.run({ kind, error: down.error }); tick(310000); assert.equal(a.sent.length, 0)
  })
}
test('idle required; send exactly once per failed turn; cap and reset', t => {
  const { chat, tick } = setup(t); const a = chat('a')
  a.run(down, user, false); tick(8000); assert.equal(a.sent.length, 0)
  a.status('idle'); a.status('idle'); tick(4999); assert.equal(a.sent.length, 0); tick(1)
  assert.equal(a.sent[0].content[0].text, '继续'); assert.equal(a.sent[0].role, 'user')
  for (const [i, ms] of [10000, 20000].entries()) {
    a.run(down, a.sent[i]); tick(ms - 1); assert.equal(a.sent.length, i + 1); tick(1)
  }
  a.run(down, a.sent[2]); tick(120000); assert.equal(a.sent.length, 3)
  a.run(); tick(5000); assert.equal(a.sent.length, 4)
})
test('a payment failure terminates a retry chain without affecting another chat', t => {
  const { chat, tick } = setup(t); const a = chat('a'), b = chat('b')
  a.run(); tick(5000); b.run(); a.run({ kind: 'error', error: { code: 'SERVER', message: '余额不足' } }, a.sent[0]); tick(5000); tick(35000)
  assert.equal(a.sent.length, 1); assert.equal(b.sent.length, 1)
})
test('drop an overdue timer after phone sleep', t => {
  const { chat, tick } = setup(t); const a = chat('a'); a.run(); tick(40000)
  assert.equal(a.sent.length, 0)
})
for (const action of ['agent/disposed', 'session/disposed', 'workspace/session-archived', 'workspace/session-stop', 'input', 'pending', 'next turn', 'unload', 'new run']) {
  test(`cancel on ${action}`, t => {
    const { chat, ctx, tick } = setup(t); const a = chat('a'); a.run(); tick(1000)
    if (action === 'input') ctx.emit('agent/inbox/inserted', { agent: a.agent, message: user })
    else if (action === 'pending') a.agent.inbox.nextStep.push(user)
    else if (action === 'next turn') a.agent.inbox.nextTurn.push(user)
    else if (action === 'unload') ctx.unload()
    else if (action === 'new run') a.run({ kind: 'completed' })
    else if (action === 'session/disposed') ctx.emit(action, a.agent.session)
    else ctx.emit(action, { agent: a.agent, sessionId: 'a' })
    tick(30000); assert.equal(a.sent.length, 0)
  })
}
test('skip child agents, background input and stale history', t => {
  const { chat, tick } = setup(t); const a = chat('a', { origin: 'subagent' }), b = chat('b')
  a.run(); b.run(down, { source: { kind: 'schedule' } }); b.event('turn/end', { turn: 0, reason: down })
  tick(80000); assert.equal(a.sent.length + b.sent.length, 0)
})
