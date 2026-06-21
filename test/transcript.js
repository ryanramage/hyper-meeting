const test = require('brittle')
const { create, syncUntil } = require('./helpers')

test('transcript is globally time-ordered across tracks', async function (t) {
  const m = await create(t)

  // Append out of order and interleaved across tracks. On-disk keys are
  // track-then-time, so this only comes out right if transcript() sorts by time.
  await m.addTranscript([
    { track: 'alice', start: 8000, end: 9000, text: 'alice late' },
    { track: 'bob', start: 2500, end: 3000, text: 'bob early' },
    { track: 'alice', start: 500, end: 1000, text: 'alice first' },
    { track: 'bob', start: 6000, end: 6500, text: 'bob middle' }
  ])

  t.ok(
    await syncUntil([m], async () => (await m.transcript()).length === 4),
    'all four segments applied'
  )

  const ordered = (await m.transcript()).map((s) => [s.start, s.track])
  t.alike(ordered, [
    [500, 'alice'],
    [2500, 'bob'],
    [6000, 'bob'],
    [8000, 'alice']
  ], 'segments interleave by absolute time, not by track')
})

test('addTranscript accepts a single segment or an array', async function (t) {
  const m = await create(t)

  await m.addTranscript({ track: 'a', start: 0, text: 'one' })
  await m.addTranscript([
    { track: 'a', start: 1000, text: 'two' },
    { track: 'b', start: 500, text: 'mid' }
  ])

  t.ok(await syncUntil([m], async () => (await m.transcript()).length === 3))

  const texts = (await m.transcript()).map((s) => s.text)
  t.alike(texts, ['one', 'mid', 'two'])
})

test('extra segment fields are preserved', async function (t) {
  const m = await create(t)

  await m.addTranscript({ track: 'a', start: 0, end: 10, text: 'hi', id: 7, append: true })
  t.ok(await syncUntil([m], async () => (await m.transcript()).length === 1))

  const [s] = await m.transcript()
  t.is(s.id, 7)
  t.is(s.append, true)
})
