import assert from 'node:assert/strict'
import test from 'node:test'
import { collaboratorAvatars, collaboratorColors } from '../lib/collaborator-avatars.ts'

const [first, second] = collaboratorColors

test('shows the uppercased first character of the name', () => {
   const avatars = collaboratorAvatars([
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
   const avatars = collaboratorAvatars([
      { id: '1', name: 'grace', color: first },
      { id: '2', name: 'ella', color: first },
   ])
   assert.deepEqual(
      avatars.map((avatar) => avatar.color),
      [first, first],
   )
})

test('gives every same-initial peer a different color, even past the palette size', () => {
   const peers = Array.from({ length: collaboratorColors.length + 3 }, (_, index) => ({
      id: String(index),
      name: index % 2 ? 'ella' : 'Eric',
      color: second,
   }))
   const colors = collaboratorAvatars(peers).map((avatar) => avatar.color)
   assert.equal(new Set(colors).size, peers.length)
})

test('assigns the same colors regardless of list order', () => {
   const peers = [
      { id: 'a', name: 'ella', color: first },
      { id: 'b', name: 'eric', color: first },
   ]
   assert.deepEqual(collaboratorAvatars(peers.toReversed()), collaboratorAvatars(peers))
})
