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

test('arbitrary binary bytes round-trip exactly (no base64/JSON corruption)', async function (t) {
  const m = await create(t)

  // Every byte value 0..255 — would break a naive utf8/JSON path.
  const data = b4a.alloc(256)
  for (let i = 0; i < 256; i++) data[i] = i

  await m.addAudio({ track: 'alice', start: 0, data })
  t.ok(await syncUntil([m], async () => (await m.audio('alice')).length === 1))

  const [chunk] = await m.audio('alice')
  t.is(chunk.data.length, 256)
  t.is(b4a.toString(chunk.data, 'hex'), b4a.toString(data, 'hex'), 'bytes preserved exactly')
})

test('a large audio blob round-trips (exceeds bee2 inline size)', async function (t) {
  const m = await create(t)

  // 256 KB — well over bee2's inlineValueSize (1024), so it is stored as a
  // pointer-referenced value rather than inlined in the tree node.
  const big = b4a.alloc(256 * 1024)
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff

  await m.addAudio({ track: 'alice', start: 0, data: big })
  t.ok(await syncUntil([m], async () => (await m.audio('alice')).length === 1))

  const [chunk] = await m.audio('alice')
  t.is(chunk.data.length, big.length, 'full length preserved')
  t.is(b4a.toString(chunk.data.subarray(0, 64), 'hex'), b4a.toString(big.subarray(0, 64), 'hex'))
  t.is(
    b4a.toString(chunk.data.subarray(big.length - 64), 'hex'),
    b4a.toString(big.subarray(big.length - 64), 'hex'),
    'head and tail intact'
  )
})
