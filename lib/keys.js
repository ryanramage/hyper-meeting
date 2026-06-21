const b4a = require('b4a')

// Namespaces (key prefixes). Everything a meeting holds lives under one of
// these, partitioned by track so per-track prefix reads are cheap:
//
//   transcript/<track>/<paddedStartMs>
//   audio/<track>/<paddedStartMs>
//
// Keys are utf-8 and ordered lexicographically, so the millisecond timestamp is
// zero-padded to a fixed width. Note the on-disk order is track-then-time;
// global time ordering across tracks is done by sorting on read.
const NS = {
  TRANSCRIPT: 'transcript',
  AUDIO: 'audio',
  META: 'meta'
}

const SEP = '/'
const PAD = 16 // wide enough for ms-epoch timestamps with headroom

function padTime (ms) {
  return String(ms).padStart(PAD, '0')
}

function transcriptKey (track, startMs) {
  return NS.TRANSCRIPT + SEP + track + SEP + padTime(startMs)
}

function audioKey (track, startMs) {
  return NS.AUDIO + SEP + track + SEP + padTime(startMs)
}

// Meeting-level metadata (startedAt, duration, title, ...). One key per field.
function metaKey (field) {
  return NS.META + SEP + field
}

// Lexicographic [gte, lt) bounds covering every key with `prefix`.
function prefixRange (prefix) {
  return {
    gte: b4a.from(prefix),
    lt: b4a.concat([b4a.from(prefix), b4a.from([0xff])])
  }
}

module.exports = {
  NS,
  SEP,
  PAD,
  padTime,
  transcriptKey,
  audioKey,
  metaKey,
  prefixRange
}
