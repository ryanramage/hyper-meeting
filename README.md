# hyper-meeting

A meeting container built on [autobee](https://github.com/holepunchto/autobee).

Every party in a meeting is a writer. Each contributes its own transcript
segments — and, optionally, its audio — and every peer converges on the same
**globally time-ordered** meeting doc.

The module's only responsibility is the autobee. The corestore and swarm are
injected by the caller.

```sh
npm install hyper-meeting
```

## Usage

```js
const Corestore = require('corestore')
const Hyperswarm = require('hyperswarm')
const HyperMeeting = require('hyper-meeting')

// Host — creates the meeting.
const meeting = new HyperMeeting(new Hyperswarm(), new Corestore('./host'))
await meeting.ready()

// Share meeting.key with other parties so they can join.
console.log('meeting key:', meeting.id)

// Add transcript segments (start/end are meeting-absolute milliseconds).
await meeting.addTranscript({ track: 'alice', start: 0, end: 1200, text: 'hello' })

// Generate the globally time-ordered transcript.
for (const s of await meeting.transcript()) {
  console.log(s.start, s.track, s.text)
}
```

A second party joins with the host key and is admitted by the host:

```js
const guest = new HyperMeeting(new Hyperswarm(), new Corestore('./guest'), { key: hostKey })
await guest.ready()

// Out of band, send guest.localKey to the host. The host admits it:
await meeting.addWriter(guest.localKey) // on the host

// Once admitted (guest.writable === true), the guest contributes its track:
await guest.addTranscript({ track: 'bob', start: 500, end: 1500, text: 'hi there' })
```

Both peers' `transcript()` now return the same list, interleaved by time:
`[alice@0, bob@500, ...]`.

Audio is optional and stored per contiguous chunk (a track may stop and resume):

```js
await meeting.addAudio({ track: 'alice', start: 0, data: pcmChunk })
await meeting.addAudio({ track: 'alice', start: 9000, data: nextChunk })

const chunks = await meeting.audio('alice') // [{ track, start, data }, ...] by start
```

### Without a swarm

Pass `null` as the swarm to manage replication yourself (e.g. in tests):

```js
const a = new HyperMeeting(null, new Corestore('./a'))
const b = new HyperMeeting(null, new Corestore('./b'), { key: a.key })
const s1 = a.replicate(true)
const s2 = b.replicate(false)
s1.pipe(s2).pipe(s1)
```

## API

#### `const meeting = new HyperMeeting(swarm, store, [options])`

`swarm` is a Hyperswarm (or `null` to replicate manually). `store` is a
Corestore. Options:

```js
{
  key // bee key of an existing meeting to join; omit to create a new one
}
```

When a swarm is provided, `ready()` wires replication onto its connections and
joins the topic for the meeting's discovery key.

#### `await meeting.ready()`

Open the underlying autobee (and start replicating if a swarm was given).

#### `meeting.key`

The meeting's public key (Buffer). Share it so others can join.

#### `meeting.discoveryKey`

The discovery key — the swarm topic for this meeting.

#### `meeting.id`

`meeting.key` as a hex/z-base-32 string.

#### `meeting.localKey`

This peer's local writer key (Buffer). Send it to the host to be admitted.

#### `meeting.writable`

`true` once this peer has been admitted as a writer.

#### `await meeting.addWriter(key)`

Admit a writer by its `localKey` (Buffer or hex string). Call on a peer that is
already a writer (the host). The documented autobee multiwriter pattern.

#### `await meeting.removeWriter(key)`

Remove a writer.

#### `await meeting.addTranscript(segment | segment[])`

Append one or more transcript segments. A segment is:

```js
{ track, start, end, text, ...extra } // start/end in meeting-absolute ms
```

`start` orders the doc; `track` partitions by party. Extra fields are preserved.
Throws if this peer is not writable.

#### `await meeting.addAudio({ track, start, data })`

Store an audio chunk. `start` is the chunk's meeting-absolute start in ms; `data`
is a Buffer/Uint8Array. Call once per contiguous chunk. Throws if not writable.

Audio travels as raw binary through the oplog (compact-encoded, not base64) and
lands in the view as a binary value. The view is a Hyperbee2, which keeps values
larger than its inline size out of the tree node (pointer-referenced, like
hyperblobs), so large chunks don't bloat the index.

#### `await meeting.setMeta(patch)`

Merge fields into the meeting-level metadata (e.g. `{ title, startedAt, duration }`).
Stored one key per field, so independent fields from different writers don't
clobber each other. Throws if not writable.

#### `const info = await meeting.meta()`

Read the meeting metadata as a plain object (`{}` if none set).

#### `const segments = await meeting.transcript()`

The whole transcript, interleaved across tracks in global time order. On-disk
keys are track-then-time, so this sorts by `start` (ties by `end`, then `track`)
for a deterministic, cross-peer ordering.

#### `const chunks = await meeting.audio(track)`

Audio chunks for a track, ordered by start: `[{ track, start, data }, ...]`
where `data` is the raw audio Buffer.

#### `const stream = meeting.replicate(isInitiator)`

Create a replication stream (delegates to the autobase). Use when managing
replication without a swarm.

#### `await meeting.update()` / `await meeting.updated()`

Trigger / await an apply cycle (delegates to the autobase). Useful after
replication to pull and linearize new data.

#### `await meeting.close()`

Close the meeting (closes the autobee; the injected swarm is left untouched).

## Keys

Everything is stored under one of two namespaces, partitioned by track:

```
transcript/<track>/<paddedStartMs>
audio/<track>/<paddedStartMs>
```

Timestamps are zero-padded so lexicographic order matches numeric order within a
track. Track ids must not contain `/`. Transcript values are JSON; audio values
are raw binary bytes.

## License

Apache-2.0
