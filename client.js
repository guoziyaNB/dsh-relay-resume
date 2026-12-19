window.__ModuleLoader__.load({
  id: 'dsh-relay-resume',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ns = 'relay-resume.wallet'
    const zh = {
      title: '余额查询', intro: '查询账户钱包，不是令牌剩余额度。支持无限额度令牌。',
      endpoint: '基础地址', key: 'API Key', placeholder: '输入已开启查询权限的 API Key',
      permission: '在中转站进入「令牌管理 → 编辑令牌」，开启「允许查询用户额度」。',
      receiver: '接收密钥的 DSH 主机：', privacy: '仅在信任这台主机时输入密钥。点击查询后，由它向 newapi.zhaohua.fun 查询一次。插件不保存密钥。',
      submit: '查询余额', busy: '正在查询…', clear: '清空', total: '钱包总余额', granted: '赠送余额', paid: '充值余额',
      available: '账户可用', unavailable: '账户当前不可用', updated: '查询时间',
      invalid: '请检查 API Key，仅输入密钥本身，不要加 Bearer。', auth: '密钥无效或已失效，请检查 API Key。',
      denied: '查询被拒绝。请检查「允许查询用户额度」、令牌权限和 DSH 主机的出口 IP 白名单。',
      path: '查询地址未找到，请切换基础地址后重试。', rate: '查询过于频繁，请稍后再试。',
      redirect: '查询地址返回跳转，已停止以保护密钥。', service: '中转站未能完成查询，请稍后重试。',
      timeout: '查询超时，请稍后重试。', network: '无法连接中转站，请检查主机网络。', format: '未收到 DeepSeek 格式的钱包余额。',
      host: '主机未通过身份或来源校验。请从 DSH 桌面应用、本机页面或可信 HTTPS 主机以所有者身份打开。',
      desktop: '本机 DSH 桌面应用', disconnected: '未连接到 DSH 余额查询服务，请重新打开设置页并确认插件已启用。',
    }
    const en = {
      title: 'Balance inquiry', intro: 'Check the account wallet, not the token quota. Unlimited tokens are supported.',
      endpoint: 'Base URL', key: 'API key', placeholder: 'Enter a key with balance access',
      permission: 'In the relay, open Token management → Edit token and enable “Allow user quota queries”.',
      receiver: 'DSH host receiving your key: ', privacy: 'Only enter a key if you trust this host. It checks newapi.zhaohua.fun once on submission. The plugin does not save the key.',
      submit: 'Check balance', busy: 'Checking…', clear: 'Clear', total: 'Wallet balance', granted: 'Granted', paid: 'Topped up',
      available: 'Account available', unavailable: 'Account unavailable', updated: 'Checked at',
      invalid: 'Enter only the API key, without the Bearer prefix.', auth: 'Invalid or expired API key.',
      denied: 'Check balance access, token permissions and the allowlist for the DSH host’s outbound IP.',
      path: 'Endpoint not found. Try the other base URL.', rate: 'Too many requests. Try again later.',
      redirect: 'Redirect blocked to protect your key.', service: 'The relay could not complete this query.',
      timeout: 'The query timed out.', network: 'Could not reach the relay. Check the host connection.', format: 'Unexpected wallet response format.',
      host: 'Host authentication or origin check failed. Use DSH Desktop, local DSH or a trusted HTTPS page as the owner.',
      desktop: 'Local DSH Desktop', disconnected: 'Wallet service unavailable. Reopen settings and check that the plugin is enabled.',
    }
    const css = `
      .dsrr-wallet{color:var(--dsw-alias-label-primary);max-width:640px;min-width:0;margin:0 auto;padding:2px 0 24px;line-height:1.55;font-size:14px;overflow-wrap:anywhere}
      .dsrr-wallet *{box-sizing:border-box}.dsrr-wallet h2{margin:0;font-size:19px;font-weight:600}
      .dsrr-wallet p{margin:6px 0;color:var(--dsw-alias-label-secondary);font-size:13px}
      .dsrr-wallet .box{background:var(--dsw-alias-settings-card-fill);border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:14px;padding:16px;margin-top:16px}
      .dsrr-wallet label{display:block;margin:0 0 14px;font-weight:500}
      .dsrr-wallet :is(input,select,button){border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-module-platform);color:inherit;font:inherit;border-radius:10px;min-height:44px;padding:8px 12px;max-width:100%}
      .dsrr-wallet :is(select,input){display:block;width:100%;margin-top:6px;font-weight:400}
      .dsrr-wallet button{cursor:pointer;flex:1}.dsrr-wallet button[type=submit]{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);flex:2}
      .dsrr-wallet button:disabled{opacity:.6;cursor:wait}.dsrr-wallet :focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}
      .dsrr-wallet .row{display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap;margin-top:10px}
      .dsrr-wallet .amount{font-size:clamp(20px,4vw,28px);font-weight:600;letter-spacing:-.02em}
      .dsrr-wallet .box{font-variant-numeric:tabular-nums}.dsrr-wallet .error{color:var(--dsw-alias-state-error-primary)}
      .dsrr-wallet .ok{color:var(--dsw-alias-state-success-primary)}.dsrr-wallet .result{margin-top:16px}
    `
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, { zh, en }))
        const t = ctx.locale.bind(ns)
        function Wallet() {
          const desktop = location.protocol === 'dsh-app:' && location.host === 'app'
          const safe = desktop || location.protocol === 'https:' || (location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))
          const [base, setBase] = React.useState('root')
          const [busy, loading] = React.useState(false)
          const [result, show] = React.useState(null)
          const key = React.useRef(null)
          const active = React.useRef(null)
          React.useEffect(() => () => { active.current?.abort(); active.current = null }, [])
          function reset() {
            active.current?.abort(); active.current = null
            key.current.value = ''; show(null); loading(false)
          }
          async function submit(e) {
            e.preventDefault()
            if (active.current) return
            const token = key.current.value.trim()
            if (!/^[\x21-\x7e]{1,2048}$/.test(token)) return show({ error: 'invalid' })
            if (!safe) { reset(); return show({ error: 'host' }) }
            key.current.value = ''
            const task = new AbortController()
            active.current = task; loading(true); show(null)
            const timer = setTimeout(() => task.abort(), 15000)
            try {
              const res = await fetch('/dsh-relay-resume/balance', {
                method: 'POST', mode: 'same-origin', cache: 'no-store', redirect: 'error', signal: task.signal,
                headers: { 'Content-Type': 'application/json', 'X-DSH-Wallet': '1',
                  ...(desktop ? { 'X-DSH-Wallet-Client': 'desktop' } : {}) },
                body: JSON.stringify({ base, key: token }),
              })
              if (res.status === 401 || res.status === 403) {
                if (active.current === task) show({ error: 'host' })
                return
              }
              const data = await res.json()
              if (active.current !== task) return
              if (data?.error && Object.hasOwn(zh, data.error)) show({ error: data.error })
              else if (!res.ok || !Array.isArray(data?.balances)) show({ error: 'disconnected' })
              else show({ ...data, time: new Date().toLocaleString() })
            } catch {
              if (active.current === task) show({ error: task.signal.aborted ? 'timeout' : 'disconnected' })
            } finally {
              clearTimeout(timer)
              if (active.current === task) { active.current = null; loading(false) }
            }
          }
          return h('section', { className: 'dsrr-wallet' }, h('style', null, css),
            h('h2', null, t('title')), h('p', null, t('intro')),
            h('form', { className: 'box', onSubmit: submit, autoComplete: 'off' },
              h('label', null, t('endpoint'), h('select', { value: base, disabled: busy, onChange: e => { setBase(e.target.value); show(null) } },
                h('option', { value: 'root' }, 'https://newapi.zhaohua.fun'), h('option', { value: 'v1' }, 'https://newapi.zhaohua.fun/v1'))),
              h('p', null, t('receiver'), h('strong', null, desktop ? t('desktop') : location.host)),
              h('p', { className: safe ? undefined : 'error' }, t(safe ? 'privacy' : 'host')),
              h('label', null, t('key'), h('input', { type: 'password', ref: key, placeholder: t('placeholder'), disabled: busy || !safe,
                required: true, maxLength: 2048, autoComplete: 'off', spellCheck: false, autoCapitalize: 'none', onInput: () => show(null) })),
              h('p', null, t('permission')),
              h('div', { className: 'row' }, h('button', { type: 'submit', disabled: busy || !safe }, t(busy ? 'busy' : 'submit')),
                h('button', { type: 'button', onClick: reset }, t('clear')))),
            h('div', { className: 'result', 'aria-live': 'polite', 'aria-busy': busy },
              result?.error ? h('p', { role: 'alert', className: 'error' }, t(result.error)) : result && h(React.Fragment, null,
                h('div', { className: 'row' }, h('strong', { className: result.available ? 'ok' : 'error' }, t(result.available ? 'available' : 'unavailable')),
                  h('small', null, t('updated'), ' ', result.time)),
                ...result.balances.map((row, i) => h('div', { className: 'box', key: i },
                  h('p', null, t('total')), h('div', { className: 'amount' }, row.currency, ' ', row.total_balance),
                  h('div', { className: 'row' }, h('span', null, t('granted')), h('strong', null, row.granted_balance)),
                  h('div', { className: 'row' }, h('span', null, t('paid')), h('strong', null, row.topped_up_balance)))))))
        }
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'dsh-relay-resume-wallet', order: 15, label: () => t('title'),
        }, Wallet))
      },
    }
  },
})
