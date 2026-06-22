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

## Implementing this in a real app

This module is the **store** layer of a three-part architecture. If you're
wiring it into real meeting software (and eventually a React/Electron UI), it
helps to keep the parts separate:

| Layer       | Responsibility                                   | Reference |
| ----------- | ------------------------------------------------ | --------- |
| **produce** | transcribe + push to the meeting (one per party) | the qvac-examples meeting harness |
| **store**   | the multiwriter container (this module)          | `hyper-meeting` |
| **consume** | read + render (TUI today, React/Electron later)  | `hyper-meeting-player-cli` |

`hyper-meeting` is deliberately UI- and transport-agnostic: it owns only the
autobee. The corestore and swarm are injected, so it runs unchanged under Bare
or Node, in a worker, or in an Electron main process.

### Roles & data flow

- Every participant runs a `HyperMeeting` over their own corestore and is a
  **writer**. The creator is the host; it admits the others with `addWriter`
  (see [the multiwriter note](#multiwriter) — host-driven admission is reliable,
  optimistic self-add is not).
- Each writer appends its own `addTranscript` / `addAudio`; the host (or any
  writer) sets `setMeta`. Every peer converges on the same view.
- Consumers (a summary service, the player, your UI) open the meeting read-only
  with `{ key }`, never become writers, and call `transcript()` / `audio()` /
  `meta()`.

### Reacting to changes (for a UI)

The view updates as data replicates in. There's no public change event yet; a
consumer calls `await meeting.update()` then re-reads (the CLI polls ~1×/s and
re-renders). For a UI, run the meeting in a long-lived process (Electron main /
a worker) and push fresh snapshots to the renderer on a poll or after each
`update()`. If you want push instead of poll, the underlying autobase already
runs an apply cycle per change — surfacing a `'change'` event from this class is
a small, welcome addition.

### Production notes

- **Writer admission**: the example exchanges writer ids via files for a local
  test. In production, gate `addWriter` behind your own auth/invite flow — the
  host should only admit keys it trusts.
- **Audio storage**: audio rides through the oplog and lands in the bee2 view
  (binary, pointer-referenced — no base64). It is therefore stored twice (writer
  oplog + indexed view); fine for meeting-scale clips. For large/long audio,
  push it in **chunks** (start/stop produces several — the key scheme already
  supports it) and consider a hyperblobs/hyperdrive backing referenced from the
  view if double-storage matters.
- **Time model**: `start`/`end` are meeting-absolute ms; `meta.duration` is the
  meeting length (consumers should derive `max(end)` if it isn't set yet).

### Testing in layers

Test the store **in isolation**, with no swarm and no transcription — use
in-memory/temp corestores and pipe replication directly (this is exactly what
`test/helpers` does):

```js
const a = await create(t)                  // host
const b = await create(t, { key: a.key })  // guest
const done = replicate(a, b)               // pipe streams, no Hyperswarm
await a.addWriter(b.localKey)
await syncUntil([a, b], async () => b.writable)
// ... append, then assert both converge with syncUntil + transcript()
```

This lets you build and verify the data model (multiwriter convergence, key
ordering, audio round-trip, metadata) before any network, transcription, or UI
exists. See the produce and consume projects for the higher layers.

## License

Apache-2.0
