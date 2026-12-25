import { expect, type Page } from '@playwright/test'

/** The formal canvas on a wide screen has no list button: arm the comment tool, then put it away. */
export const openCommentList = async (page: Page) => {
   const tool = page.getByRole('button', { name: '新增留言 C' })
   await tool.click()
   await expect(tool).toHaveAttribute('aria-pressed', 'true')
   await page.keyboard.press('Escape')
   await expect(tool).toHaveAttribute('aria-pressed', 'false')
}
