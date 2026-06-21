const test = require('brittle')
const Corestore = require('corestore')
const HyperMeeting = require('../index.js')
const { create, syncUntil } = require('./helpers')

test('constructor requires a corestore', function (t) {
  t.exception(() => new HyperMeeting(null, null), /corestore is required/)
})

test('ready exposes key, discoveryKey and writability for the host', async function (t) {
  const m = await create(t)

  t.ok(m.key, 'has a bee key')
  t.ok(m.discoveryKey, 'has a discovery key')
  t.ok(m.localKey, 'has a local writer key')
  t.is(m.writable, true, 'host is writable immediately')
})

test('a second meeting can be opened against an existing key', async function (t) {
  const host = await create(t)
  const guest = await create(t, { key: host.key })

  t.alike(guest.key, host.key, 'guest joined the host key')
  t.is(guest.writable, false, 'guest is not a writer until admitted')
})

test('addTranscript validates its input', async function (t) {
  const m = await create(t)

  await t.exception(() => m.addTranscript({ start: 0, text: 'x' }), /track/)
  await t.exception(() => m.addTranscript({ track: 'a/b', start: 0, text: 'x' }), /must not contain/)
  await t.exception(() => m.addTranscript({ track: 'a', text: 'x' }), /numeric start/)
  await t.exception(() => m.addTranscript({ track: 'a', start: 0 }), /text/)
})

test('single writer: a segment round-trips into the transcript', async function (t) {
  const m = await create(t)

  await m.addTranscript({ track: 'alice', start: 0, end: 1000, text: 'hello world' })

  t.ok(
    await syncUntil([m], async () => (await m.transcript()).length === 1),
    'segment applied to the view'
  )

  const rows = await m.transcript()
  t.is(rows.length, 1)
  t.is(rows[0].track, 'alice')
  t.is(rows[0].text, 'hello world')
  t.is(rows[0].start, 0)
  t.is(rows[0].end, 1000)
})
