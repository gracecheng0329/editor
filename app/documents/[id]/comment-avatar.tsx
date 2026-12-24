import { collaboratorColor } from '@/lib/collaborator-avatars'

type CommentAvatarProps = { name: string; id?: string | null }

export const CommentAvatar = ({ name, id }: CommentAvatarProps) => {
   return (
      <span
         className='comment-avatar'
         style={{ background: collaboratorColor(id || name) }}
         aria-hidden='true'
      >
         {(Array.from(name.trim())[0] ?? '?').toUpperCase()}
      </span>
   )
}
