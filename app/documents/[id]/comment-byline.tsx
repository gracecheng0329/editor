const UNITS = [
   ['year', 31_536_000],
   ['month', 2_592_000],
   ['day', 86_400],
   ['hour', 3600],
   ['minute', 60],
] as const

const relativeTime = (value: string) => {
   const seconds = (Date.parse(value) - Date.now()) / 1000
   const unit = UNITS.find(([, size]) => Math.abs(seconds) >= size)
   if (!unit) return '剛剛'
   return new Intl.RelativeTimeFormat('zh-TW').format(Math.round(seconds / unit[1]), unit[0])
}

type CommentBylineProps = { author: string; createdAt: string }

export const CommentByline = ({ author, createdAt }: CommentBylineProps) => {
   return (
      <span className='comment-byline'>
         <strong>{author}</strong>
         <time dateTime={createdAt} title={new Date(createdAt).toLocaleString('zh-TW')}>
            {relativeTime(createdAt)}
         </time>
      </span>
   )
}
