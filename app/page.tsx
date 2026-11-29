import Link from 'next/link'
import { identity } from '@/lib/documents'
import { userDisplayName } from '@/lib/user-display-name'

export const instant = false

type HomePageProps = {
   searchParams: Promise<{
      auth?: string
   }>
}

const HomePage = async ({ searchParams }: HomePageProps) => {
   const { auth } = await searchParams
   let user = null
   let isUnavailable = false
   try {
      const result = await identity()
      user = result.user
   } catch {
      isUnavailable = true
   }
   return (
      <main className='product-page'>
         <nav className='product-nav'>
            <Link href='/' className='product-brand'>
               ◈ Archly
            </Link>
            <Link href='/documents'>我的文件</Link>
         </nav>
         <section className='hero'>
            <p className='eyebrow'>ARCHITECTURE, TOGETHER</p>
            <h1>把想法連成架構。</h1>
            <p>用一份白板整理系統設計，為團隊討論留下清楚的起點。</p>
            {isUnavailable && <p role='alert'>登入服務暫時無法使用，請稍後再試。</p>}
            {!user && auth === 'failed' && (
               <div role='alert' className='notice'>
                  登入未完成，請再試一次。 <a href='/auth/login'>重新登入</a>
               </div>
            )}
            {user ? (
               <p>您好，{userDisplayName(user)}</p>
            ) : (
               <a className='primary-button' href='/auth/login'>
                  使用 GitHub 登入
               </a>
            )}
            <Link className='text-link' href='/documents'>
               前往我的文件 →
            </Link>
         </section>
         <section className='product-features'>
            <div>
               <strong>建立文件</strong>
               <p>為每個架構構想建立私密文件。</p>
            </div>
            <div>
               <strong>整理想法</strong>
               <p>以節點、連線與手繪呈現系統。</p>
            </div>
            <div>
               <strong>共同討論</strong>
               <p>讓團隊圍繞同一份架構展開討論。</p>
            </div>
         </section>
      </main>
   )
}

export default HomePage
