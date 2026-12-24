export const collaboratorColors = ['#4f46e5', '#be185d', '#047857', '#b45309', '#0369a1', '#7e22ce']

type Collaborator = { id: string; name: string; color: string }

/**
 * Peers keep their canvas cursor color unless another peer with the same initial already has it.
 * Colors are claimed in id order, so presence updates that reorder the list don't swap them.
 */
export const collaboratorAvatars = (peers: Collaborator[]) => {
   const takenByInitial = new Map<string, Set<string>>()
   return [...peers]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((peer) => {
         const initial = (Array.from(peer.name.trim())[0] ?? '?').toUpperCase()
         const taken = takenByInitial.get(initial) ?? new Set<string>()
         const color = [peer.color, ...collaboratorColors].find((option) => !taken.has(option))
         // Past the palette size, step around the hue wheel so avatars stay distinct.
         const avatar = { ...peer, initial, color: color ?? `hsl(${taken.size * 47} 70% 32%)` }
         takenByInitial.set(initial, taken.add(avatar.color))
         return avatar
      })
}
