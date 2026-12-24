type Collaborator = { id: string; name: string; color: string }

export const COLLABORATOR_COLORS = [
   '#4f46e5',
   '#be185d',
   '#047857',
   '#b45309',
   '#0369a1',
   '#7e22ce',
]

/**
 * Peers keep their canvas cursor color unless an earlier peer with the same initial has it.
 * Colors are claimed in list order: tldraw lists peers by user id, which survives reconnects,
 * unlike the presence record id in `peer.id`.
 */
export const assignCollaboratorAvatars = (peers: Collaborator[]) => {
   const takenByInitial = new Map<string, Set<string>>()
   return peers.map((peer) => {
      const initial = (Array.from(peer.name.trim())[0] ?? '?').toUpperCase()
      const taken = takenByInitial.get(initial) ?? new Set<string>()
      const color = [peer.color, ...COLLABORATOR_COLORS].find((option) => !taken.has(option))
      // Past the palette size, step around the hue wheel so avatars stay distinct.
      const avatar = { ...peer, initial, color: color ?? `hsl(${taken.size * 47} 70% 32%)` }
      takenByInitial.set(initial, taken.add(avatar.color))
      return avatar
   })
}
