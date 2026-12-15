// dsh-keep-partial — when a provider cuts a reply off with a content-safety
// failure (content_filter, Gemini SAFETY, Anthropic refusal, DeepSeek
// CONTENT_REFUSED, ...), the host treats it as a hard error and discards
// every token already streamed. Rewrite that terminal finish into a plain
// max-tokens finish instead: the host's own max-tokens path then commits
// the partial message (text/reasoning kept, tool-calls dropped).

// Failure-message markers, one family per provider line:
//  - OpenAI & compatible proxies (chat finish_reason, Responses incomplete
//    reason, Bedrock content_filtered, OpenRouter native reason): content_filter.
//  - Anthropic refusal / DeepSeek official refusal / OpenRouter relays: refus*.
//  - Gemini & Vertex ("Provider stopped with: <REASON>"): SAFETY, BLOCKLIST,
//    PROHIBITED_CONTENT, SPII, RECITATION, LANGUAGE, MODEL_ARMOR, IMAGE_*.
//  - Policy-worded refusal explanations ("content safety review", ...).
//  - Zhipu-style moderation finish_reason relayed as "Provider finish_reason:
//    sensitive" through OpenAI-compatible routes.
export const MARKER = new RegExp([
  'content[_\\s-]?filter',
  '\\brefus',
  'provider stopped with: (?:image_)?(?:safety|blocklist|prohibited_content|spii|recitation|language|model_armor)\\b',
  'content safety|safety review|safety guidelines?|safety policy',
  '\\bsensitive\\b',
].join('|'), 'i')

// Machine codes that mean "the provider refused the content", whatever the
// wording of the message (DeepSeek official adapter throws CONTENT_REFUSED).
export const SALVAGE_CODES = new Set(['CONTENT_REFUSED'])

export function shouldSalvage (chunk) {
  if (chunk?.type !== 'finish') return false
  const reason = chunk.reason
  if (reason?.kind !== 'error') return false
  const failure = reason.failure
  if (failure && SALVAGE_CODES.has(failure.code)) return true
  const message = typeof failure?.message === 'string' ? failure.message : ''
  return MARKER.test(message)
}

export function apply (ctx) {
  ctx.on('llm/stream', (_options, next) => (async function * () {
    let sawContent = false
    for await (const chunk of next()) {
      if (chunk?.type === 'text-delta' || chunk?.type === 'reasoning-delta') sawContent = true
      if (sawContent && shouldSalvage(chunk)) {
        yield { ...chunk, reason: { kind: 'max-tokens' } }
        continue
      }
      yield chunk
    }
  })())
}
