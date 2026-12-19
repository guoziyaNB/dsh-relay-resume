// Match terminal provider failures only. Never classify assistant prose or tool output.
const blocked = /余额|餘額|额度|額度|配额|配額|欠费|欠費|充值|儲值|扣费|扣款|预扣|预消费|用量上限|用量已|用尽|耗尽|余量不足|点数不足|积分不足|次数不足|钱包|资金不足|金額不足|金额不足|套餐|订阅到期|令牌不足|代币不足|费用不足|可用金额|可用点数|quota|balance|credit|billing|payment|insufficient|out of funds|budget|spending|spend limit|usage limit|recharge|top up|resource exhausted|订阅已过期|账户已停用|账号已停用/i
const permanent = /unauthori[sz]ed|forbidden|invalid (?:api )?(?:key|token|credential)|missing credential|authentication|access denied|sign in required|token invalid|context (?:length|window)|maximum context|payload too large|content (?:filter|refused)|unsupported model|model not found|abort(?:ed)?|cancel(?:led|ed)?|鉴权|认证失败|密钥无效|令牌无效|无权|未授权|已取消|上下文过长|超出上下文|内容审核/i
const transient = /\b(?:econnreset|econnrefused|etimedout|eai again|epipe|enotfound|und err socket|und err connect timeout|eof|timeout|timed out|overloaded|bad gateway|service unavailable|internal server error|network error|fetch failed|socket hang up|connection (?:reset|closed|lost|terminated)|stream (?:closed|interrupted|ended prematurely)|temporarily unavailable|empty response|too many requests|rate limit(?:ed| exceeded)?)\b|超时|网络错误|网络异常|连接(?:断开|中断|重置|失败)|响应流中断|服务(?:暂时)?不可用|服务[器端]?(?:繁忙|过载)|请求过于频繁|限流|无可用渠道|渠道不可用/i
const codes = new Set(['SERVER', 'RATE_LIMIT', 'TRANSPORT', 'TIMEOUT', 'STREAM_CLOSED', 'EMPTY_RESPONSE', 'MALFORMED_RESPONSE', 'INVALID_TOOL_ARGUMENTS'])

export function retryDelay(error, attempts) {
  if (!error || attempts >= 3) return null
  const code = String(error.code ?? '').toUpperCase()
  const raw = `${code} ${error.status ?? ''} ${error.message ?? ''}`
  // Relay gateways often embed escaped JSON or a second upstream status in message.
  if (raw.length > 32768) return null
  const text = raw.replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .normalize('NFKC').replace(/[_\s-]+/g, ' ')
  if (blocked.test(text) || permanent.test(text) || /\b(?:400|401|402|403|404|405|413|422)\b/.test(text)) return null
  if (/^(?:AUTH|INVALID_CREDENTIAL|INVALID_REQUEST|INVALID_CONFIG|CLIENT_UPGRADE_REQUIRED|UNKNOWN_MODEL|MODEL_UNSUPPORTED)$/.test(code)) return null
  const rate = code === 'RATE_LIMIT' || /\b429\b/.test(text) || /rate limit|限流|too many requests|请求过于频繁/i.test(text)
  // 429 with no rate-limit evidence can mean the relay has exhausted its credits.
  if (rate && !/rate limit|限流|too many requests|请求过于频繁|requests per (?:minute|second)|\b[rt]pm\b/i.test(text)) return null
  if (!rate && !codes.has(code) && !/\b(?:408|500|502|503|504|520|521|522|523|524|529)\b/.test(text) && !transient.test(text)) return null
  const wait = Number(error.providerRetryAfterMs ?? 0)
  if (!Number.isFinite(wait) || wait > 300000) return null
  return Math.max(wait, (rate ? 30000 : 5000) * 2 ** attempts)
}
