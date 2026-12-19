import { randomUUID } from 'node:crypto'
import { retryDelay } from './policy.js'

const source = 'dsh-relay-resume'
function continuation() {
  return Object.freeze({
    role: 'user', id: randomUUID(), source: Object.freeze({ kind: source }),
    content: Object.freeze([Object.freeze({ type: 'text', text: '继续' })]),
  })
}

function empty(agent) {
  return agent.inbox?.nextTurn?.length === 0 && agent.inbox?.nextStep?.length === 0
}

export function apply(ctx) {
  // Live state only: opening a historical failed conversation must not wake it.
  const states = new Map()
  function cancel(s) {
    clearTimeout(s.timer)
    s.timer = undefined
    s.delay = null
  }
  function forget(id) {
    const s = states.get(id)
    if (s) cancel(s)
    states.delete(id)
  }
  ctx.effect(() => () => {
    for (const id of states.keys()) forget(id)
  })

  ctx.on('agent/status', ({ agent, status }) => {
    const { session, id } = agent
    if (!session || session.header?.origin === 'subagent' || session.header?.delegationDepth > 0) return
    const s = states.get(id)
    if (status === 'running') {
      if (s) cancel(s)
      if (s?.agent !== agent) states.set(id, { agent, attempts: 0, delay: null })
      return
    }
    if (status !== 'idle' || s?.agent !== agent || s.delay == null || s.timer != null) return
    if (!empty(agent)) return forget(id)
    const delay = s.delay
    s.delay = null
    const expires = Date.now() + delay + 30000
    s.timer = setTimeout(() => {
      if (states.get(id) !== s) return
      s.timer = undefined
      if (Date.now() > expires || agent.status !== 'idle' || !empty(agent)) return forget(id)
      const message = continuation()
      s.expected = message.id
      s.attempts++
      try {
        agent.followup(message)
      } catch {
        forget(id)
        ctx.logger?.warn?.('报错自动继续：消息未能正常入队，已停止续发。')
      }
    }, delay)
    s.timer.unref?.()
  })

  ctx.on('session/event', (session, event) => {
    const s = states.get(session.id)
    if (!s || s.agent.session !== session) return
    const { type, data } = event
    if (type === 'turn/start') {
      cancel(s)
      s.turn = data.turn
      s.eligible = false
    } else if (type === 'user/message' && s.turn != null) {
      if (data.source?.kind === 'user') {
        s.attempts = 0
        s.expected = undefined
        s.eligible = true
      } else if (data.source?.kind === source && s.expected === data.id) {
        s.expected = undefined
        s.eligible = true
      }
    } else if (type === 'turn/end' && s.turn != null && data.turn === s.turn) {
      s.turn = undefined
      const reason = data.reason
      if (s.eligible && reason?.kind === 'error' && empty(s.agent)) {
        s.delay = retryDelay(reason.error, s.attempts)
      }
      if (s.delay == null) s.attempts = 0
    }
  })

  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    const s = states.get(agent.id)
    if (s?.agent === agent && message.id !== s.expected) cancel(s)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    if (states.get(agent.id)?.agent === agent) forget(agent.id)
  })
  ctx.on('session/disposed', session => {
    if (states.get(session.id)?.agent.session === session) forget(session.id)
  })
  ctx.on('workspace/session-archived', ({ sessionId }) => forget(sessionId))
  ctx.on('workspace/session-stop', ({ sessionId }) => forget(sessionId))
}
