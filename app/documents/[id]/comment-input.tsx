import type { ComponentProps, ReactNode } from 'react'

type CommentInputProps = ComponentProps<'textarea'> & {
   /** One line with the actions beside the text, instead of under it. */
   isCompact?: boolean
   actions: ReactNode
   /** Pickers that open between the text and the actions. */
   children?: ReactNode
}

/** The box a comment is typed into, for both new messages and edits. */
export const CommentInput = ({
   isCompact = false,
   actions,
   children,
   ...textareaProps
}: CommentInputProps) => (
   <div className={`comment-input ${isCompact ? 'is-compact' : ''}`}>
      <textarea rows={1} {...textareaProps} />
      {children}
      <div className='comment-input-actions'>{actions}</div>
   </div>
)
