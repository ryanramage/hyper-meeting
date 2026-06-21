const Corestore = require('corestore')
const HyperMeeting = require('../../index.js')

// Create a meeting backed by a temp corestore, no swarm (tests replicate
// manually via replicate()). Torn down with the test.
async function create (t, opts = {}) {
  const dir = await t.tmp()
  const store = new Corestore(dir)
  const meeting = new HyperMeeting(null, store, opts)
  await meeting.ready()
  t.teardown(() => meeting.close())
  return meeting
}

// Pipe two meetings' replication streams together. Returns a function that
// tears the streams down.
function replicate (a, b) {
  const s1 = a.replicate(true)
  const s2 = b.replicate(false)
  s1.on('error', noop)
  s2.on('error', noop)
  s1.pipe(s2).pipe(s1)
  return function done () {
    s1.destroy()
    s2.destroy()
  }
}

// Pump update() on every meeting until `predicate()` holds (or we give up).
// Deterministic for local piped replication; returns true if it converged.
async function syncUntil (meetings, predicate, { tries = 200, wait = 10 } = {}) {
  for (let i = 0; i < tries; i++) {
    for (const m of meetings) {
      try {
        await m.update()
      } catch {}
    }
    if (await predicate()) return true
    await sleep(wait)
  }
  return false
}

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function noop () {}

module.exports = { create, replicate, syncUntil, sleep }
