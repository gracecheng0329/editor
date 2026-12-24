import { COLLABORATOR_COLORS } from '@/lib/collaborator-avatars'

type CommentAvatarProps = { name: string; id?: string | null }

export const CommentAvatar = ({ name, id }: CommentAvatarProps) => {
   const hash = Array.from(id || name).reduce((sum, char) => sum + char.charCodeAt(0), 0)
   return (
      <span
         className='comment-avatar'
         style={{ background: COLLABORATOR_COLORS[hash % COLLABORATOR_COLORS.length] }}
         aria-hidden='true'
      >
         {(Array.from(name.trim())[0] ?? '?').toUpperCase()}
      </span>
   )
}
