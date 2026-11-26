import { expect, test } from '@playwright/test'
import { mockWorkspaceApi, useWorkspaceSession } from './helpers/workspace-api'

test('桌面项目待办保留失败的输入并在成功时提交时刻和提醒', async ({page}) => {
  await page.setViewportSize({width:1440,height:900})
  await useWorkspaceSession(page)
  await mockWorkspaceApi(page)
  let attempts = 0
  let payload: Record<string, any> = {}
  await page.route('**/api/v1/tasks', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    payload = route.request().postDataJSON()
    attempts++
    if (attempts === 1) return route.fulfill({status:409,json:{detail:'请重新保存'}})
    return route.fulfill({json:{code:200,data:{...payload,id:101}}})
  })
  await page.goto('/')
  await page.getByTitle('完整创建任务').click()
  const modal = page.getByRole('dialog',{name:'创建新任务'})
  await modal.getByPlaceholder('需要做些什么？').fill('核对客户交付')
  await modal.getByLabel('归属项目').selectOption('73')
  await modal.locator('input[type=date]').fill('2026-12-02')
  await modal.getByLabel('截止时刻').fill('06:30')
  await modal.getByLabel('提醒时间').selectOption('15')
  await modal.locator('button[type=submit]').click()
  await expect(modal.getByRole('alert').first()).toBeVisible()
  await expect(modal.getByPlaceholder('需要做些什么？')).toHaveValue('核对客户交付')
  await modal.locator('button[type=submit]').click()
  await expect(modal).toHaveCount(0)
  expect(payload.project_id).toBe(73)
  expect(payload.linked_readonly).toBe(false)
  expect(Date.parse(payload.due_date) - Date.parse(payload.reminders[0].remind_at)).toBe(15 * 60_000)
})

test('手机日历在周与月之间切换并可连续翻页', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  await useWorkspaceSession(page)
  await mockWorkspaceApi(page)
  await page.goto('/?view=calendar')
  await page.getByRole('button',{name:'周视图',exact:true}).click()
  await expect(page.getByRole('button',{name:'下周',exact:true})).toBeVisible()
  await expect(page.locator('.grid.grid-cols-7 button')).toHaveCount(7)
  await page.getByRole('button',{name:'下周',exact:true}).click()
  await page.getByRole('button',{name:'月视图',exact:true}).click()
  await page.getByRole('button',{name:'下月',exact:true}).click()
  expect(await page.locator('.grid.grid-cols-7 button').count()).toBeGreaterThan(27)
})
