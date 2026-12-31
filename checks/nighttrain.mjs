import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Duel } from '../public/games/nighttrain/duel.js'

test('views are detached and neither the public event nor the other seat reveals a peek', () => {
  const duel = new Duel(() => 0.9)
  const start = duel.view()
  assert.deepEqual(start, {
    turn: 0, leg: 1, tickets: [3, 3], live: 2, blank: 3, known: null,
    tools: [{ peek: true, ring: true }, { peek: true, ring: true }], winner: null,
  })
  start.tickets[0] = 0
  start.tools[0].peek = false
  assert.deepEqual(duel.act('peek'), { actor: 0, action: 'peek', reload: false })
  assert.equal(duel.view().known, 'live')
  assert.equal(duel.view(1).known, null)
  assert.equal(duel.view().tickets[0], 3)
  const after = duel.view()
  assert.throws(() => duel.view(2))
  assert.throws(() => duel.act('peek'))
  assert.throws(() => duel.act('x'))
  assert.deepEqual(duel.view(), after)
})

test('a private read follows both bells, including deductions about the remaining shells', () => {
  const duel = new Duel(() => 0.9) // live, live, blank, blank, blank
  duel.act('peek')
  assert.deepEqual(duel.act('ring'), { actor: 0, action: 'ring', reload: false })
  assert.throws(() => duel.act('ring'))
  assert.equal(duel.view().known, null)
  assert.deepEqual(duel.act('other'), { actor: 0, action: 'other', target: 1, round: 'live', reload: false })
  assert.equal(duel.view().known, 'blank')
  assert.equal(duel.view(1).known, null)
  duel.act('ring')
  duel.act('self')
  duel.act('other')
  assert.equal(duel.view().turn, 0)
  assert.equal(duel.view().known, 'live')
  assert.equal(duel.view(1).known, null)
  assert.equal(duel.act('other').round, 'live')
  assert.equal(duel.view(1).known, 'blank')
})

test('self blank retains the turn across reloads, opponent blank hands it over', () => {
  for (const final of ['self', 'other']) {
    const duel = new Duel(() => 0.9)
    duel.act('peek')
    duel.act('other')
    duel.act('peek')
    duel.act('other')
    duel.act('ring')
    duel.act('self')
    duel.act('self')
    assert.equal(duel.view().turn, 0)
    assert.equal(duel.act(final).reload, true)
    const next = duel.view()
    assert.equal(next.leg, 2)
    assert.equal(next.turn, final === 'self' ? 0 : 1)
    assert.deepEqual(next.tools, [{ peek: true, ring: true }, { peek: true, ring: true }])
    assert.deepEqual(next.tickets, [2, 2])
    assert.equal(next.known, null)
    assert.equal(duel.view(1).known, null)
  }
})

test('the final ticket ends play even on the last shell, without reloading', () => {
  const duel = new Duel(() => 0.2) // three blanks followed by two live shells
  duel.act('other')
  duel.act('self')
  duel.act('self')
  assert.equal(duel.act('self').round, 'live')
  assert.equal(duel.view().turn, 0)
  assert.throws(() => duel.act('ring'))
  assert.equal(duel.act('other').reload, true)
  for (let i = 0; i < 3; i++) assert.equal(duel.act('self').round, 'blank')
  assert.equal(duel.act('self').reload, false)
  assert.deepEqual(duel.view().tickets, [3, 0])
  assert.equal(duel.view().winner, 0)
  assert.equal(duel.view().leg, 2)
  assert.throws(() => duel.act('other'))
  assert.throws(() => duel.choose())
})

test('the conductor chooses identically until it sees the different chambers for itself', () => {
  const games = [new Duel(() => 0), new Duel(() => 0.9)]
  for (const game of games) {
    game.act('peek')
    game.act('other')
    assert.equal(game.choose(), 'peek')
  }
  assert.deepEqual(games[0].view(1), games[1].view(1))
  for (const game of games) game.act('peek')
  assert.deepEqual(games[0].view(), games[1].view())
  assert.equal(games[0].choose(), 'ring')
  assert.equal(games[1].choose(), 'other')
})

test('seeded duels always finish, with legal actions and accurate private deductions', () => {
  let seed = 137
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  for (let i = 0; i < 500; i++) {
    const duel = new Duel(random)
    let steps = 0
    while (duel.view().winner === null) {
      // Five hits must end the game. The first leg has two, each later leg at least one.
      assert.ok(++steps <= 5 + 3 * 6 + 4 * 4)
      const seats = [duel.view(0), duel.view(1)]
      const event = duel.act(duel.choose())
      if (event.round) {
        for (const seat of seats) if (seat.known) assert.equal(event.round, seat.known)
      } else {
        assert.equal(duel.view().turn, event.actor)
      }
      if (event.reload) {
        const { live, blank } = duel.view()
        assert.ok(live > 0 && blank > 0 && live + blank >= 4 && live + blank <= 6)
      }
    }
    const { tickets, winner } = duel.view()
    assert.equal(tickets[1 - winner], 0)
    assert.ok(tickets[winner] > 0)
  }
})
