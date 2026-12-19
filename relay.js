// This module never makes a network request or reads request headers.
export function allowedURL(value) {
  if (typeof value !== 'string' || !/^https:\/\/newapi\.zhaohua\.fun(?::443)?(?:\/|$)/i.test(value)) return false
  if (/[\s\\?#]/.test(value)) return false
  try {
    const url = new URL(value)
    return url.origin === 'https://newapi.zhaohua.fun' && !url.username && !url.password
  } catch { return false }
}

// 0.2.x uses options, 0.3.x has a live model selection. Never guess by display name.
export function matches(agent, route) {
  if (!route?.provider || !route.model) return false
  try {
    const selected = agent.model?.current ? agent.model.current() : agent.options
    return selected?.provider === route.provider && selected.model === route.model
  } catch { return false }
}

export function canResume(ctx, state) {
  const { agent, route } = state
  if (!matches(agent, route) || route.actual === false) return false
  try {
    const rows = ctx.get('llm').listConfigurableProviders().filter(x => x.provider === route.provider)
    if (rows.length !== 1 || rows[0].error) return false
    const { settingsNs, settingsPath } = rows[0]
    const docs = ctx.get('settings').describe({ redactSecrets: true })
    let profile = docs.find(d => d.ns === settingsNs)?.value
    for (const key of settingsPath) {
      if (!profile || !Object.hasOwn(profile, key)) return false
      profile = profile[key]
    }
    if (!allowedURL(profile?.baseURL)) return false
    // New pi-ai routes must confirm the actual prepared URL as well. The old
    // Android adapter and the built-in API-key route use the configured URL.
    if (route.actual === true) return true
    if (route.provider === 'deepseek-official' && settingsPath.length === 0) return true
    return !agent.model?.current && settingsPath.length === 2 &&
      settingsPath[0] === 'providers' && settingsPath[1] === route.provider
  } catch { return false }
}
