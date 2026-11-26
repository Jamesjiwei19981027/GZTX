import { expect, test, type Page } from '@playwright/test'

async function mount(page: Page, body: string) {
  await page.route(url => url.pathname === '/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="root"></main>
  <script type="module">import R from '/@react-refresh';R.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script>
  <script type="module">import React from '/node_modules/.vite/deps/react.js'; import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js'; import '/src/index.css'; localStorage.setItem('access_token','session-for-review');
  const root=ReactDOM.createRoot(document.getElementById('root')); const user={id:'10',name:'审核人'}; ${body}
  </script></body></html>` }))
  await page.goto('/')
}

test('手机审核可预览带鉴权的原件，展示进度冲突并按明确选择覆盖', async ({ page }) => {
  const reviews: unknown[] = []
  let auth = ''
  let adopted = false
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/files/4/download')) {
      auth = route.request().headers().authorization
      return route.fulfill({ contentType: 'text/plain', body: '交付原件' })
    }
    if (path.endsWith('/review')) {
      const body = route.request().postDataJSON()
      reviews.push(body)
      if (!body.force_overwrite) return route.fulfill({ status: 409, json: {
        code: 409, message: '材料提交后事项已有新进度', data: { current_progress: { percent: 85 }, proposed_progress: { percent: 50 } },
      } })
      adopted = true
    }
    const pkg = { id: 8, project_id: 7, node_id: 9, submitter_user_id: 3, status: adopted ? 'adopted' : 'pending_review',
      can_review: !adopted, summary_text: '阶段交付', files: [{ file_id: 4, original_name: '验收记录.txt', download_url: '/api/v1/evidence/files/4/download' }] }
    await route.fulfill({ json: { code: 200, data: path.includes('/evidence/') ? pkg : { items: [] } } })
  })
  await mount(page, `import {MobileEvidencePackageDetailScreen} from '/src/mobile/features/people-axis/MobileEvidenceScreens.tsx';
    root.render(React.createElement(MobileEvidencePackageDetailScreen,{projectId:7,packageId:8,currentUser:user}));`)
  await page.getByRole('button', { name: '预览原件' }).click()
  await expect(page.frameLocator('iframe').locator('body')).toContainText('交付原件')
  expect(auth).toBe('Bearer session-for-review')
  await page.getByRole('button', { name: '确认采纳' }).click()
  const diff = page.getByRole('alertdialog')
  await expect(diff).toContainText('85%')
  await expect(diff).toContainText('50%')
  await diff.getByRole('button', { name: '强制覆盖' }).click()
  await expect(page.getByRole('button', { name: '确认采纳' })).toHaveCount(0)
  expect(reviews).toEqual([{ decision: 'adopted' }, { decision: 'adopted', force_overwrite: true }])
})

test('桌面记录进展取消切换保留附件，确认切换清空旧项目关联并只保存一次', async ({ page }) => {
  const saves: unknown[] = []
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    let data: unknown = {}
    if (path.endsWith('/tree')) {
      const id = path.includes('/7/') ? 9 : 15
      data = { nodes: [{ id, title: '事项' + id, node_type_key: 'work_item' }] }
    } else if (path.endsWith('/files')) data = { file_id: 4 }
    else if (path.endsWith('/suggest')) data = { target: 'report_draft', source: 'rule', reason: '工作记录' }
    else if (route.request().method() === 'POST') saves.push({ path, body: route.request().postDataJSON() })
    await route.fulfill({ json: { code: 200, data } })
  })
  await mount(page, `import {RecordProgressModal} from '/src/components/RecordProgressModal.tsx';
    root.render(React.createElement(RecordProgressModal,{isOpen:true,onClose:()=>root.render(null),companyId:2,projectId:'7',currentUser:user,projects:[{id:'7',name:'原项目'},{id:'8',name:'新项目'}]}));`)
  await page.getByRole('textbox', { name: '进展与事实内容' }).fill('完成审核')
  await page.getByRole('combobox', { name: '选择关联事项' }).selectOption('9')
  await page.locator('input[type=file]').setInputFiles({ name: '原项目资料.txt', mimeType: 'text/plain', buffer: Buffer.from('原件') })
  await expect(page.getByText('原项目资料.txt', { exact: true })).toBeVisible()
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('combobox', { name: '选择所属项目' }).selectOption('8')
  await expect(page.getByRole('combobox', { name: '选择关联事项' })).toHaveValue('9')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('combobox', { name: '选择所属项目' }).selectOption('8')
  await expect(page.getByRole('combobox', { name: '选择关联事项' })).toHaveValue('')
  await expect(page.getByText('原项目资料.txt', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '进展与事实内容' })).toHaveValue('完成审核')
  await page.getByTestId('next-step-button').click()
  await page.getByTestId('confirm-save-button').click()
  await expect(page.getByTestId('record-progress-draft-saved')).toBeVisible()
  await expect(page.getByTestId('confirm-save-button')).toHaveCount(0)
  expect(saves).toEqual([{ path: '/api/v1/projects/8/agent-reports/note-draft', body: { text: '完成审核', file_ids: [] } }])
})
