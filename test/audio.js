const test = require('brittle')
const b4a = require('b4a')
const { create, syncUntil } = require('./helpers')

test('audio chunks round-trip per track, ordered by start', async function (t) {
  const m = await create(t)

  const chunk1 = b4a.from([1, 2, 3, 4])
  const chunk2 = b4a.from([5, 6, 7, 8, 9])

  // A track may stop and resume, so several chunks at different starts.
  await m.addAudio({ track: 'alice', start: 5000, data: chunk2 })
  await m.addAudio({ track: 'alice', start: 0, data: chunk1 })
  await m.addAudio({ track: 'bob', start: 1000, data: b4a.from([42]) })

  t.ok(
    await syncUntil([m], async () => (await m.audio('alice')).length === 2),
    'alice chunks applied'
  )

  const alice = await m.audio('alice')
  t.is(alice.length, 2)
  t.alike(alice.map((c) => c.start), [0, 5000], 'ordered by start')
  t.is(b4a.toString(alice[0].data, 'hex'), b4a.toString(chunk1, 'hex'))
  t.is(b4a.toString(alice[1].data, 'hex'), b4a.toString(chunk2, 'hex'))

  const bob = await m.audio('bob')
  t.is(bob.length, 1)
  t.is(b4a.toString(bob[0].data, 'hex'), b4a.toString(b4a.from([42]), 'hex'))
})

test('audio and transcript namespaces do not collide', async function (t) {
  const m = await create(t)

  await m.addTranscript({ track: 'alice', start: 0, text: 'spoken' })
  await m.addAudio({ track: 'alice', start: 0, data: b4a.from([1, 2, 3]) })

  t.ok(await syncUntil([m], async () =>
    (await m.transcript()).length === 1 && (await m.audio('alice')).length === 1
  ))

  t.is((await m.transcript())[0].text, 'spoken')
  t.is((await m.audio('alice'))[0].data.length, 3)
})

test('addAudio validates its input', async function (t) {
  const m = await create(t)
  await t.exception(() => m.addAudio({ start: 0, data: b4a.from([1]) }), /track/)
  await t.exception(() => m.addAudio({ track: 'a', data: b4a.from([1]) }), /numeric start/)
  await t.exception(() => m.addAudio({ track: 'a', start: 0 }), /data/)
})
