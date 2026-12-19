const path = '/dsh-relay-resume/balance'
const endpoints = new Map([
  ['root', 'https://newapi.zhaohua.fun/user/balance'],
  ['v1', 'https://newapi.zhaohua.fun/v1/user/balance'],
])

function wallet(data) {
  const rows = data?.balance_infos
  if (typeof data?.is_available !== 'boolean' || !Array.isArray(rows) || rows.length > 32 ||
      (!rows.length && data.is_available)) return null
  const balances = []
  for (const row of rows) {
    if (typeof row?.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency)) return null
    const entry = { currency: row.currency }
    for (const key of ['total_balance', 'granted_balance', 'topped_up_balance']) {
      const value = row[key]
      if (typeof value !== 'string' || !/^-?\d{1,24}(?:\.\d{1,18})?$/.test(value)) return null
      entry[key] = value // Keep every decimal digit. Do not add up different currencies.
    }
    balances.push(entry)
  }
  return { available: data.is_available, balances }
}

async function readJSON(stream, max) {
  const parts = []
  let size = 0
  for await (const part of stream) {
    const bytes = Buffer.from(part)
    size += bytes.length
    if (size > max) throw new Error('size')
    parts.push(bytes)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

export async function queryBalance(input, send = fetch, signal = AbortSignal.timeout(12000)) {
  const address = endpoints.get(input?.base)
  const key = typeof input?.key === 'string' ? input.key.trim() : ''
  if (!address || !/^[\x21-\x7e]{1,2048}$/.test(key)) return { error: 'invalid' }
  try {
    const response = await send(address, {
      method: 'GET', redirect: 'manual', cache: 'no-store', signal,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      const errors = { 401: 'auth', 403: 'denied', 404: 'path', 429: 'rate' }
      return { error: errors[response.status] || (response.status >= 300 && response.status < 400 ? 'redirect' : 'service') }
    }
    try { return wallet(await readJSON(response.body, 32768)) ?? { error: 'format' } }
    catch { return { error: signal.aborted ? 'timeout' : 'format' } }
  } catch { return { error: signal.aborted ? 'timeout' : 'network' } }
}

function trusted(req, peer) {
  const { origin, host } = req.headers
  if (!host || req.headers['x-dsh-wallet'] !== '1' || req.headers['content-type'] !== 'application/json') return false
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return false
  const local = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)
  const loopback = local && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
  // Electron validates dsh-app://app, then removes Origin before forwarding.
  // The client marker must never replace DSH's authenticated owner peer.
  if (origin === undefined) {
    return loopback && peer?.principal?.kind === 'owner' && req.headers['x-dsh-wallet-client'] === 'desktop'
  }
  if (origin !== `https://${host}` && !(local && origin === `http://${host}`)) return false
  if (peer) return peer.principal?.kind === 'owner'
  // Legacy Android webServer does not pass a Peer. Restrict it to loopback.
  return loopback
}

export function registerBalance(ctx, send = fetch) {
  const active = new Set()
  ctx.effect(() => {
    const remove = ctx.webServer.register({
      path, kind: 'exact', auth: 'required',
      async handler(req, res, peer) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        const reply = (status, value) => {
          if (res.destroyed || res.writableEnded) return
          res.statusCode = status
          res.end(JSON.stringify(value))
        }
        if (req.method !== 'POST' || req.url !== path || !trusted(req, peer)) return reply(403, { error: 'host' })
        if (active.size >= 4) return reply(429, { error: 'rate' })
        const controller = new AbortController()
        const stop = () => controller.abort()
        const timer = setTimeout(stop, 12000)
        active.add(controller)
        res.once('close', stop)
        try {
          const input = await readJSON(req, 4096)
          const result = await queryBalance(input, send, controller.signal)
          reply(200, result)
        } catch { reply(400, { error: 'invalid' }) }
        finally {
          clearTimeout(timer)
          active.delete(controller)
          res.off('close', stop)
        }
      },
    })
    return () => {
      remove()
      for (const request of active) request.abort()
    }
  })
}
