const test = require('brittle')
const b4a = require('b4a')
const { create, replicate, syncUntil } = require('./helpers')

test('host admits a writer, both converge on the same ordered transcript', async function (t) {
  const host = await create(t) // creates the meeting
  const guest = await create(t, { key: host.key }) // joins it

  const done = replicate(host, guest)
  t.teardown(done)

  // Host explicitly admits the guest as a writer (the reliable autobee pattern).
  await host.addWriter(guest.localKey)
  t.ok(
    await syncUntil([host, guest], async () => guest.writable),
    'guest became writable after admission'
  )

  // Each peer contributes its own track, interleaved in time.
  await host.addTranscript({ track: 'alice', start: 0, end: 1000, text: 'hello' })
  await guest.addTranscript({ track: 'bob', start: 500, end: 1500, text: 'hi there' })
  await host.addTranscript({ track: 'alice', start: 2000, end: 2500, text: 'bye' })

  const want = [
    [0, 'alice'],
    [500, 'bob'],
    [2000, 'alice']
  ]

  t.ok(
    await syncUntil([host, guest], async () =>
      (await host.transcript()).length === 3 && (await guest.transcript()).length === 3
    ),
    'both peers converged on 3 segments'
  )

  const onHost = (await host.transcript()).map((s) => [s.start, s.track])
  const onGuest = (await guest.transcript()).map((s) => [s.start, s.track])

  t.alike(onHost, want, 'host sees the globally ordered transcript')
  t.alike(onGuest, want, 'guest sees an identical transcript')
})

test('a guest\'s audio blob replicates to the host intact', async function (t) {
  const host = await create(t)
  const guest = await create(t, { key: host.key })

  const done = replicate(host, guest)
  t.teardown(done)

  await host.addWriter(guest.localKey)
  t.ok(await syncUntil([host, guest], async () => guest.writable), 'guest admitted')

  // 64 KB of arbitrary bytes — exercises binary transport + bee2 large values.
  const blob = b4a.alloc(64 * 1024)
  for (let i = 0; i < blob.length; i++) blob[i] = (i * 17 + 3) & 0xff
  await guest.addAudio({ track: 'bob', start: 0, data: blob })

  t.ok(
    await syncUntil([host, guest], async () => (await host.audio('bob')).length === 1),
    'host received the guest audio chunk'
  )

  const [chunk] = await host.audio('bob')
  t.is(chunk.data.length, blob.length)
  t.is(b4a.toString(chunk.data, 'hex'), b4a.toString(blob, 'hex'), 'blob identical on the host')
})

test('a peer that is not a writer cannot append', async function (t) {
  const host = await create(t)
  const guest = await create(t, { key: host.key })

  // guest was never admitted — addTranscript fails fast with a clean error
  t.is(guest.writable, false)
  await t.exception(
    () => guest.addTranscript({ track: 'bob', start: 0, text: 'nope' }),
    /not writable/
  )
})

test('a late writer catches up to the existing transcript', async function (t) {
  const host = await create(t)

  // host records before anyone joins
  await host.addTranscript({ track: 'alice', start: 0, text: 'before' })
  t.ok(await syncUntil([host], async () => (await host.transcript()).length === 1))

  const guest = await create(t, { key: host.key })
  const done = replicate(host, guest)
  t.teardown(done)

  await host.addWriter(guest.localKey)
  t.ok(await syncUntil([host, guest], async () => guest.writable), 'guest admitted')

  await guest.addTranscript({ track: 'bob', start: 500, text: 'after' })

  t.ok(
    await syncUntil([host, guest], async () =>
      (await guest.transcript()).length === 2 && (await host.transcript()).length === 2
    ),
    'both peers hold both segments'
  )

  t.alike((await guest.transcript()).map((s) => s.text), ['before', 'after'])
})
