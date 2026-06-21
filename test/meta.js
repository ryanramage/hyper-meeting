const test = require('brittle')
const { create, replicate, syncUntil } = require('./helpers')

test('meta starts empty and merges patches', async function (t) {
  const m = await create(t)

  t.alike(await m.meta(), {}, 'empty by default')

  await m.setMeta({ title: 'Standup', startedAt: 1718900000000 })
  t.ok(await syncUntil([m], async () => (await m.meta()).title === 'Standup'))

  await m.setMeta({ duration: 90000 })
  t.ok(await syncUntil([m], async () => (await m.meta()).duration === 90000))

  t.alike(await m.meta(), {
    title: 'Standup',
    startedAt: 1718900000000,
    duration: 90000
  }, 'fields merge; later patches do not clobber earlier ones')
})

test('setMeta validates input and requires writability', async function (t) {
  const host = await create(t)
  await t.exception(() => host.setMeta('nope'), /object/)

  const guest = await create(t, { key: host.key })
  await t.exception(() => guest.setMeta({ title: 'x' }), /not writable/)
})

test('meta replicates to other peers', async function (t) {
  const host = await create(t)
  const guest = await create(t, { key: host.key })

  const done = replicate(host, guest)
  t.teardown(done)

  await host.setMeta({ title: 'Weekly', startedAt: 42 })

  t.ok(
    await syncUntil([host, guest], async () => (await guest.meta()).title === 'Weekly'),
    'guest sees host metadata'
  )
  t.is((await guest.meta()).startedAt, 42)
})
