const ReadyResource = require('ready-resource')
const Autobee = require('autobee')
const b4a = require('b4a')
const {
  NS,
  SEP,
  transcriptKey,
  audioKey,
  metaKey,
  prefixRange
} = require('./lib/keys.js')
const messages = require('./lib/messages.js')

// A meeting container backed by an autobee. Each party (writer) contributes its
// own transcript segments — and optionally its audio — and every peer converges
// on the same globally time-ordered meeting doc.
//
// Responsibility is strictly the autobee: the corestore and swarm are injected.
// If a swarm is given, the meeting wires replication onto it and joins the topic
// for its discovery key; otherwise replicate manually via meeting.replicate().
module.exports = class HyperMeeting extends ReadyResource {
  constructor (swarm, store, opts = {}) {
    super()

    if (!store) throw new Error('A corestore is required')

    this.swarm = swarm || null
    this.store = store

    // The bee key to join an existing meeting (null = create a new one).
    this.base = new Autobee(store, opts.key || null, {
      apply: this._apply.bind(this)
    })

    this._onconnection = null
  }

  get key () {
    return this.base.key
  }

  get discoveryKey () {
    return this.base.discoveryKey
  }

  get id () {
    return this.base.id
  }

  // Public key (Buffer) of this peer's local writer — share with the host so it
  // can admit you via addWriter().
  get localKey () {
    return this.base.local && this.base.local.key
  }

  get writable () {
    return this.base.writable
  }

  async _open () {
    await this.base.ready()

    if (this.swarm) {
      this._onconnection = (conn) => this.base.replicate(conn)
      this.swarm.on('connection', this._onconnection)
      this.swarm.join(this.base.discoveryKey, { server: true, client: true })
    }
  }

  async _close () {
    if (this.swarm && this._onconnection) {
      this.swarm.removeListener('connection', this._onconnection)
    }
    await this.base.close()
  }

  // --- the merge function (runs on every peer over the linearized oplog) ---
  async _apply (nodes, view, host) {
    let batch = null

    for (const node of nodes) {
      const op = messages.decode(node.value)
      if (op === null) continue // ignore anything we can't decode

      if (op.type === 'addWriter' || op.type === 'removeWriter') {
        if (batch) {
          await batch.flush()
          batch = null
        }
        const key = b4a.from(op.key, 'hex')
        if (op.type === 'addWriter') await host.addWriter(key)
        else await host.removeWriter(key)
        continue
      }

      if (op.type === 'transcript') {
        if (!batch) batch = view.write()
        const s = op.segment
        batch.tryPut(b4a.from(transcriptKey(s.track, s.start)), b4a.from(JSON.stringify(s)))
        continue
      }

      if (op.type === 'audio') {
        if (!batch) batch = view.write()
        // Store the raw audio bytes as the value — bee2 keeps large values out
        // of the tree node (pointer-referenced), so no base64 inflation.
        batch.tryPut(b4a.from(audioKey(op.track, op.start)), op.data)
        continue
      }

      if (op.type === 'meta') {
        if (!batch) batch = view.write()
        for (const [field, value] of Object.entries(op.patch)) {
          batch.tryPut(b4a.from(metaKey(field)), b4a.from(JSON.stringify(value)))
        }
        continue
      }
    }

    if (batch) await batch.flush()
  }

  // --- writers (host-driven admission) ---

  // Admit a writer by its localKey (Buffer or hex string). Call this on a peer
  // that is already a confirmed writer (the meeting host).
  async addWriter (key) {
    if (!this.opened) await this.ready()
    this._assertWritable()
    await this.base.append(messages.encodeWriter('addWriter', toHex(key)))
  }

  async removeWriter (key) {
    if (!this.opened) await this.ready()
    this._assertWritable()
    await this.base.append(messages.encodeWriter('removeWriter', toHex(key)))
  }

  // --- transcripts ---

  // Append one transcript segment (or an array of them). A segment is:
  //   { track, start, end, text, ...extra }
  // where `start`/`end` are meeting-absolute milliseconds. `start` orders the
  // doc, `track` partitions by party; both end up in the key.
  async addTranscript (segment) {
    if (!this.opened) await this.ready()
    this._assertWritable()
    const list = Array.isArray(segment) ? segment : [segment]
    const ops = list.map((s) => {
      assertSegment(s)
      return messages.encodeTranscript(s)
    })
    await this.base.append(ops.length === 1 ? ops[0] : ops)
  }

  // --- audio (optional; stored per start/stop chunk) ---

  // Store an audio chunk: { track, start, data }. `start` is the chunk's
  // meeting-absolute start in ms; `data` is a Buffer/Uint8Array. Call once per
  // contiguous chunk (a track may stop and resume, producing several).
  async addAudio (chunk) {
    if (!this.opened) await this.ready()
    this._assertWritable()
    const { track, start, data } = chunk
    assertTrack(track)
    if (!Number.isFinite(start)) throw new Error('audio chunk requires a numeric start (ms)')
    if (!data) throw new Error('audio chunk requires data')
    await this.base.append(messages.encodeAudio(track, start, data))
  }

  // --- meeting metadata (startedAt, duration, title, ...) ---

  // Merge fields into the meeting-level metadata record (one key per field, so
  // independent fields from different writers don't clobber each other).
  async setMeta (patch) {
    if (!this.opened) await this.ready()
    this._assertWritable()
    if (!patch || typeof patch !== 'object') throw new Error('meta patch must be an object')
    await this.base.append(messages.encodeMeta(patch))
  }

  // Read the meeting metadata as a plain object.
  async meta () {
    if (!this.opened) await this.ready()
    const prefix = NS.META + SEP
    const out = {}
    for await (const e of this.base.view.createReadStream(prefixRange(prefix))) {
      const field = b4a.toString(e.key).slice(prefix.length)
      out[field] = JSON.parse(b4a.toString(e.value))
    }
    return out
  }

  // --- reads ---

  // The whole transcript, interleaved across tracks in global time order.
  // On-disk keys are track-then-time, so we sort by start here; ties break by
  // end, then track, so the ordering is deterministic across peers.
  async transcript () {
    if (!this.opened) await this.ready()
    const rows = []
    for await (const e of this.base.view.createReadStream(prefixRange(NS.TRANSCRIPT + SEP))) {
      rows.push(JSON.parse(b4a.toString(e.value)))
    }
    rows.sort(
      (a, b) =>
        a.start - b.start ||
        (a.end || 0) - (b.end || 0) ||
        (a.track < b.track ? -1 : a.track > b.track ? 1 : 0)
    )
    return rows
  }

  // Audio chunks for a track, ordered by start. Each is { track, start, data }
  // where data is the raw audio Buffer.
  async audio (track) {
    if (!this.opened) await this.ready()
    assertTrack(track)
    const prefix = NS.AUDIO + SEP + track + SEP
    const out = []
    for await (const e of this.base.view.createReadStream(prefixRange(prefix))) {
      const start = Number(b4a.toString(e.key).slice(prefix.length))
      out.push({ track, start, data: e.value })
    }
    return out
  }

  // --- delegation to the underlying autobase ---

  replicate (isInitiator, opts) {
    return this.base.replicate(isInitiator, opts)
  }

  update () {
    return this.base.update()
  }

  updated () {
    return this.base.updated()
  }

  _assertWritable () {
    if (!this.writable) {
      throw new Error('meeting is not writable for this peer (the host must addWriter it first)')
    }
  }
}

function assertTrack (track) {
  if (typeof track !== 'string' || track.length === 0) {
    throw new Error('track must be a non-empty string')
  }
  if (track.includes(SEP)) {
    throw new Error('track must not contain "' + SEP + '"')
  }
}

function assertSegment (s) {
  if (!s || typeof s !== 'object') throw new Error('segment must be an object')
  assertTrack(s.track)
  if (!Number.isFinite(s.start)) throw new Error('segment requires a numeric start (ms)')
  if (typeof s.text !== 'string') throw new Error('segment requires text')
}

function toHex (key) {
  if (!key) throw new Error('a writer key is required')
  return typeof key === 'string' ? key : b4a.toString(key, 'hex')
}
