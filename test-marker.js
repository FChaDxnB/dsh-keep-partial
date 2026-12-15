// Marker regression test for dsh-keep-partial v1.1.0.
import { MARKER, SALVAGE_CODES, shouldSalvage } from './index.js'

function salvages (message, code) {
  return shouldSalvage({ type: 'finish', reason: { kind: 'error', failure: { message, code } } })
}

const salvage = [
  ['Provider finish_reason: content_filter', undefined],
  ['Response incomplete: content_filter', undefined],
  ['Azure OpenAI responses (400): content_filter was triggered', undefined],
  ['Provider stopped with: content_filtered', undefined],
  ['(native_finish_reason: content_filter) Provider finish_reason: content_filter', undefined],
  ['Provider stopped with: SAFETY', undefined],
  ['Provider stopped with: IMAGE_SAFETY', undefined],
  ['Provider stopped with: BLOCKLIST', undefined],
  ['Provider stopped with: PROHIBITED_CONTENT', undefined],
  ['Provider stopped with: SPII', undefined],
  ['Provider stopped with: RECITATION', undefined],
  ['Provider stopped with: LANGUAGE', undefined],
  ['Provider stopped with: MODEL_ARMOR', undefined],
  ['The model refused to complete the request', undefined],
  ['The request violates our content safety guidelines', undefined],
  ['DeepSeek refused to answer under its content safety review: explanation here', 'CONTENT_REFUSED'],
  ['DeepSeek refused to answer under its content safety review', undefined],
  ['Provider finish_reason: sensitive', undefined],
  ['Some provider refused', undefined],
]

const passthrough = [
  ['Provider stopped with: MALFORMED_FUNCTION_CALL', undefined],
  ['Provider stopped with: OTHER', undefined],
  ['Provider stopped with: TOO_MANY_TOOL_CALLS', undefined],
  ['pi-ai stream error', undefined],
  ['Provider finish_reason: network_error', undefined],
  ['429 rate limit exceeded', 'RATE_LIMIT'],
  ['Request timed out', 'TIMEOUT'],
  ['Unauthorized (401)', 'AUTH'],
  ['model returned a completed response with no content', 'EMPTY_RESPONSE'],
  ['Provider stopped with: MAX_TOKENS', undefined],
  ['', undefined],
  [undefined, undefined],
  ['The request was rejected because it was considered high risk', undefined],
]

let fail = 0
for (const [m, c] of salvage) {
  if (!salvages(m, c)) { console.log('FAIL salvage:', c ?? '-', JSON.stringify(m)); fail++ }
}
for (const [m, c] of passthrough) {
  if (salvages(m, c)) { console.log('FAIL passthrough:', c ?? '-', JSON.stringify(m)); fail++ }
}

// Structural guards: only terminal error finishes are touched.
if (shouldSalvage({ type: 'text-delta', text: 'content_filter' })) { console.log('FAIL: non-finish chunk'); fail++ }
if (shouldSalvage({ type: 'finish', reason: { kind: 'max-tokens' } })) { console.log('FAIL: non-error finish'); fail++ }
if (MARKER.test('content_filter') === false) { console.log('FAIL: MARKER lost'); fail++ }
if (!SALVAGE_CODES.has('CONTENT_REFUSED')) { console.log('FAIL: code set lost'); fail++ }

console.log(fail === 0 ? `OK ${salvage.length} salvage + ${passthrough.length} passthrough + structural guards` : `${fail} FAILURES`)
process.exit(fail === 0 ? 0 : 1)
