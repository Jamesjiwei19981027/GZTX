import { test, expect } from '@playwright/test';

const harness = (body: string) => `<!doctype html><html><body><div id="root"></div>
<script type="module">import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>(type)=>type; window.__vite_plugin_react_preamble_installed__=true;</script>
<script type="module">
import React from '/node_modules/.vite/deps/react.js';
import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
import { MobileNavigationProvider } from '/src/mobile/navigation/MobileNavigationProvider.tsx';
import { MyReportEditor } from '/src/mobile/features/reports/MyReportEditor.tsx';
import { MyAgentScreen } from '/src/mobile/features/reports/MyAgentScreen.tsx';
import { MobileEvidenceSubmitScreen } from '/src/mobile/features/people-axis/MobileEvidenceScreens.tsx';
const user = {id:'7',name:'测试员工',role:'Member'};
const projects = [{id:'1',name:'项目 A',active:true},{id:'2',name:'项目 B',active:true}];
${body}
</script></body></html>`;

test('multi-file evidence uses real upload IDs and caption without a category field', async ({ page }) => {
  const uploads: string[] = [];
  let submitted: any;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = {};
    if (path.endsWith('/evidence/files')) {
      const body = route.request().postData() || '';
      expect(body).toContain('name="project_id"\r\n\r\n1');
      expect(body).toContain('name="company_id"\r\n\r\n3');
      uploads.push(body);
      data = { file_id: 100 + uploads.length };
    } else if (route.request().method() === 'POST') {
      submitted = route.request().postDataJSON();
      data = { id: 55 };
    } else data = { id: 9, title: '测试事项' };
    await route.fulfill({ json: { code: 200, data } });
  });
  await page.route((url) => url.pathname === '/', (route) => route.fulfill({ contentType: 'text/html', body: harness(`ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(MobileEvidenceSubmitScreen,{user,currentUser:user,projectId:1,companyId:3,nodeId:9}));`) }));
  await page.goto('/');
  await expect(page.getByText('材料类型')).toHaveCount(0);
  await page.locator('textarea').fill('本周验收材料与结论');
  await page.getByLabel('材料附件',{exact:true}).setInputFiles([
    { name: '结论.pdf', mimeType: 'application/pdf', buffer: Buffer.from('first') },
    { name: '清单.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('second') },
  ]);
  await expect(page.getByText('清单.docx')).toBeVisible();
  await page.getByRole('button', { name: '提交材料', exact: true }).click();
  await expect.poll(() => submitted).toEqual({ summary_text: '本周验收材料与结论', evidence_kind: 'document', file_ids: [101, 102] });
});

test('switching AI chat projects clears messages and ignores a previous project reply', async ({ page }) => {
  let finishReply: (() => void) | undefined;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = { items: [] };
    if (path.endsWith('/agents/chat')) {
      expect(route.request().postDataJSON().project_id).toBe(1);
      await new Promise<void>((resolve) => { finishReply = resolve; });
      data = { reply: '项目 A 的迟到回复' };
    }
    await route.fulfill({ json: { code: 200, data } });
  });
  await page.route((url) => url.pathname === '/', (route) => route.fulfill({ contentType: 'text/html', body: harness(`
function App(){const [project,setProject]=React.useState(projects[0]);return React.createElement(MobileNavigationProvider,null,React.createElement(MyAgentScreen,{user,currentProject:project,projects,onSelectProject:setProject,companyId:3,initialViewMode:'chat',projectMembers:[]}));}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App));`) }));
  await page.goto('/');
  await page.getByPlaceholder('输入项目进展与工作事实…').fill('项目 A 的事实');
  // 输入框 Enter 为换行，Ctrl/Cmd+Enter 或发送按钮才提交
  await page.getByRole('button', { name: '发送项目进展', exact: true }).click();
  await expect.poll(() => Boolean(finishReply)).toBe(true);
  await page.getByLabel('汇报项目', { exact: true }).selectOption('2');
  await expect(page.getByText('项目 A 的事实', { exact: true })).toHaveCount(0);
  finishReply?.();
  await expect(page.getByText('项目 A 的迟到回复')).toHaveCount(0);
  await expect(page.getByPlaceholder('输入项目进展与工作事实…')).toHaveValue('');
});

test('switching report projects restores only that project draft and discards stale generation', async ({ page }) => {
  let finishGeneration: (() => void) | undefined;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = { items: [] };
    if (path.endsWith('/reports/generate')) {
      await new Promise<void>((resolve) => { finishGeneration = resolve; });
      data = { id: 90, project_id: 1, summary_text: '项目 A 迟到的草稿', sources: [] };
    }
    await route.fulfill({ json: { code: 200, data } });
  });
  await page.route((url) => url.pathname === '/', (route) => route.fulfill({ contentType: 'text/html', body: harness(`
function App(){const [project,setProject]=React.useState(projects[0]);return React.createElement(MobileNavigationProvider,null,React.createElement(MyReportEditor,{user,currentProject:project,projects,onSelectProject:setProject,projectMembers:[]}));}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App));`) }));
  await page.goto('/');
  await page.locator('textarea').first().fill('项目 A 的工作进展');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '重新生成' }).click();
  await expect.poll(() => Boolean(finishGeneration)).toBe(true);
  await page.getByLabel('汇报项目', { exact: true }).selectOption('2');
  await expect(page.locator('textarea').first()).toHaveValue('');
  await page.locator('textarea').first().fill('项目 B 的工作进展');
  finishGeneration?.();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('wt_ai_report_draft_7_2') || '{}').summary)).toBe('项目 B 的工作进展');
  await page.getByLabel('汇报项目', { exact: true }).selectOption('1');
  await expect(page.locator('textarea').first()).toHaveValue('项目 A 的工作进展');
  await expect(page.getByText('项目 A 迟到的草稿')).toHaveCount(0);
});

test('a knowledge conversation reuses its session, restores history and keeps a failed answer out of reports', async ({page}) => {
  const bodies: Array<{session_id?: number; context_note_id?: number}> = [];
  let reads = 0;
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/agents/chat')) {
      bodies.push(route.request().postDataJSON());
      if (bodies.length === 2) return route.fulfill({status: 503, json: {code:503, message:'助手暂时不可用'}});
      return route.fulfill({json:{code:200, data:{session_id:55, reply:'已查到原件'}}});
    }
    if (url.pathname.endsWith('/agents/sessions/55/messages')) {
      reads++;
      return route.fulfill({json:{code:200, data:{items:[{id:9, role:'assistant', content:'已查到原件'}]}}});
    }
    return route.fulfill({json:{code:200, data:{items:[]}}});
  });
  await page.route(url => url.pathname === '/', route => route.fulfill({contentType:'text/html', body:harness(
    "ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(MobileNavigationProvider,null,React.createElement(MyAgentScreen,{user,currentProject:projects[0],projects,companyId:3,contextNoteId:8,initialViewMode:'chat',projectMembers:[]})));"
  )}));
  await page.goto('/');
  const input = page.getByPlaceholder('输入项目进展与工作事实…');
  const send = page.getByRole('button',{name:'发送项目进展', exact:true});
  await input.fill('核对这条笔记'); await send.click();
  await expect(page.getByText('已查到原件',{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByText('已查到原件',{exact:true})).toBeVisible();
  expect(reads).toBe(1);
  await input.fill('继续查看依据'); await send.click();
  await expect(input).toHaveValue('继续查看依据');
  expect(bodies[0]).toMatchObject({context_note_id:8});
  expect(bodies[1]).toMatchObject({context_note_id:8,session_id:55});
  await expect(page.getByRole('button',{name:'加入汇报草稿'})).toHaveCount(1);
});

test('a delayed server draft preserves typed text and revision submission carries its original id and version', async ({page}) => {
  let finish: (()=>void) | undefined;
  let sent: Record<string, unknown> | undefined;
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/reports/my')) {
      await new Promise<void>(resolve => { finish = resolve; });
      return route.fulfill({json:{code:200,data:{items:[{id:77,version:4,status:'revision_required',author_user_id:7,project_id:1,summary_text:'旧稿事实'}]}}});
    }
    if (url.pathname.endsWith('/reports/77/submit')) {
      sent = route.request().postDataJSON();
      return route.fulfill({json:{code:200,data:{id:77,project_id:1,status:'submitted'}}});
    }
    return route.fulfill({json:{code:200,data:{items:[]}}});
  });
  await page.route(url => url.pathname === '/', route => route.fulfill({contentType:'text/html',body:harness(
    "ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(MobileNavigationProvider,null,React.createElement(MyReportEditor,{user,currentProject:projects[0],projects,projectMembers:[]})));"
  )}));
  await page.goto('/');
  const body = page.getByRole('textbox',{name:'已完成汇报内容'});
  await body.fill('保留刚输入的文字');
  await expect.poll(()=>Boolean(finish)).toBe(true); finish();
  await expect(page.getByText('服务端草稿与当前编辑内容不同')).toBeVisible();
  await expect(body).toHaveValue('保留刚输入的文字');
  await page.getByRole('button',{name:'保留我的编辑内容'}).click();
  await page.getByRole('button',{name:'确认提交', exact:true}).click();
  await expect.poll(()=>sent).toMatchObject({summary:'保留刚输入的文字',expected_version:4});
});
