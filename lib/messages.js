const c = require('compact-encoding')
const b4a = require('b4a')

// Oplog op encoding (compact-encoding). Each op is a tagged message appended to
// a writer's log; apply() decodes and merges it into the view.
//
// Audio is carried as a raw, length-prefixed buffer — NOT base64 in JSON — so
// large chunks travel without ~33% inflation and land in the bee2 view as a
// binary value (bee2 pointer-references values over inlineValueSize instead of
// inlining them, like hyperblobs).
const TAG = {
  TRANSCRIPT: 1,
  AUDIO: 2,
  ADD_WRITER: 3,
  REMOVE_WRITER: 4,
  META: 5
}

function alloc (preencode) {
  const state = c.state()
  preencode(state)
  state.buffer = b4a.allocUnsafe(state.end)
  return state
}

function encodeTranscript (segment) {
  const json = JSON.stringify(segment)
  const state = alloc((s) => {
    c.uint.preencode(s, TAG.TRANSCRIPT)
    c.string.preencode(s, json)
  })
  c.uint.encode(state, TAG.TRANSCRIPT)
  c.string.encode(state, json)
  return state.buffer
}

function encodeAudio (track, start, data) {
  const header = JSON.stringify({ track, start })
  const buf = b4a.from(data)
  const state = alloc((s) => {
    c.uint.preencode(s, TAG.AUDIO)
    c.string.preencode(s, header)
    c.buffer.preencode(s, buf)
  })
  c.uint.encode(state, TAG.AUDIO)
  c.string.encode(state, header)
  c.buffer.encode(state, buf)
  return state.buffer
}

function encodeMeta (patch) {
  const json = JSON.stringify(patch)
  const state = alloc((s) => {
    c.uint.preencode(s, TAG.META)
    c.string.preencode(s, json)
  })
  c.uint.encode(state, TAG.META)
  c.string.encode(state, json)
  return state.buffer
}

function encodeWriter (type, keyHex) {
  const tag = type === 'removeWriter' ? TAG.REMOVE_WRITER : TAG.ADD_WRITER
  const state = alloc((s) => {
    c.uint.preencode(s, tag)
    c.string.preencode(s, keyHex)
  })
  c.uint.encode(state, tag)
  c.string.encode(state, keyHex)
  return state.buffer
}

function decode (value) {
  const state = { start: 0, end: value.byteLength, buffer: value }
  const tag = c.uint.decode(state)

  switch (tag) {
    case TAG.TRANSCRIPT:
      return { type: 'transcript', segment: JSON.parse(c.string.decode(state)) }
    case TAG.AUDIO: {
      const header = JSON.parse(c.string.decode(state))
      return { type: 'audio', track: header.track, start: header.start, data: c.buffer.decode(state) }
    }
    case TAG.ADD_WRITER:
      return { type: 'addWriter', key: c.string.decode(state) }
    case TAG.REMOVE_WRITER:
      return { type: 'removeWriter', key: c.string.decode(state) }
    case TAG.META:
      return { type: 'meta', patch: JSON.parse(c.string.decode(state)) }
    default:
      return null
  }
}

module.exports = {
  TAG,
  encodeTranscript,
  encodeAudio,
  encodeMeta,
  encodeWriter,
  decode
}
