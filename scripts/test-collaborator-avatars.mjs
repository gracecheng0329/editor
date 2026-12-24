import assert from 'node:assert/strict'
import test from 'node:test'
import {
   assignCollaboratorAvatars,
   COLLABORATOR_COLORS,
   collaboratorColor,
} from '../lib/collaborator-avatars.ts'

const [first, second] = COLLABORATOR_COLORS

test('shows the uppercased first character of the name', () => {
   const avatars = assignCollaboratorAvatars([
      { id: '1', name: 'gracecheng', color: first },
      { id: '2', name: 'ella000', color: first },
      { id: '3', name: '王小明', color: first },
   ])
   assert.deepEqual(
      avatars.map((avatar) => avatar.initial),
      ['G', 'E', '王'],
   )
})

test('keeps the cursor color when initials differ', () => {
   const avatars = assignCollaboratorAvatars([
      { id: '1', name: 'grace', color: first },
      { id: '2', name: 'ella', color: first },
   ])
   assert.deepEqual(
      avatars.map((avatar) => avatar.color),
      [first, first],
   )
})

test('gives every same-initial peer a different color, even past the palette size', () => {
   const peers = Array.from({ length: COLLABORATOR_COLORS.length + 3 }, (_, index) => ({
      id: String(index),
      name: index % 2 ? 'ella' : 'Eric',
      color: second,
   }))
   const colors = assignCollaboratorAvatars(peers).map((avatar) => avatar.color)
   assert.equal(new Set(colors).size, peers.length)
})

test('keeps colors when a reconnect gives a peer a new presence id', () => {
   const before = [
      { id: 'presence-a', name: 'ella', color: first },
      { id: 'presence-b', name: 'eric', color: first },
   ]
   const after = [{ ...before[0], id: 'presence-z' }, before[1]]
   assert.deepEqual(
      assignCollaboratorAvatars(after).map((avatar) => avatar.color),
      assignCollaboratorAvatars(before).map((avatar) => avatar.color),
   )
})

test('gives an account one stable palette color', () => {
   assert.equal(collaboratorColor('a'), COLLABORATOR_COLORS['a'.charCodeAt(0) % 6])
   assert.equal(collaboratorColor('ab'), COLLABORATOR_COLORS[(97 * 31 + 98) % 6])
})
