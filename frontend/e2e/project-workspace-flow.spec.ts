import { expect, test, type Page } from '@playwright/test';
import { mockWorkspaceApi, useWorkspaceSession, workspaceUser, companyId } from './helpers/workspace-api';

async function projectFixture(page: Page) {
  await useWorkspaceSession(page);
  await mockWorkspaceApi(page, { superAdmin: true });
  let licensed = false;
  let created = false;
  const project = { id: 981, company_id: companyId, name: '验收项目', pm_user_id: workspaceUser.id, status: 'active' };
  const tasks: Record<string, unknown>[] = [];
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/api/v1'.length);
    const method = route.request().method();
    let data: unknown;
    if (path === '/companies/mine') data = {items:[{id:companyId, name:'验收企业', status:licensed?'active':'pending_license', my_membership:{is_super_admin:true}}]};
    else if (path === `/companies/${companyId}/license`) { licensed = true; data = {status:'active'}; }
    else if (path === '/projects' && method === 'POST') { created = true; data = project; }
    else if (path === '/projects') data = {items:created?[project]:[],total:created?1:0};
    else if (path === '/projects/981') data = project;
    else if (path === '/projects/981/members') data = {items:[{user_id:workspaceUser.id, nickname:workspaceUser.nickname, role:'pm'}]};
    else if (path === '/projects/981/my-permissions') data = {role:'pm', is_pm:true,can_invite:true,can_edit_all:true,owned_node_ids:[]};
    else if (path === '/projects/981/onboarding') return route.fulfill({status:404,json:{code:40400,message:'旧版接口'}});
    else if (path === '/projects/981/tasks' || (path === '/tasks' && method === 'GET')) data = {items:tasks,total:tasks.length};
    else if (path === '/tasks' && method === 'POST') {
      const input = route.request().postDataJSON();
      expect(input.project_id).toBe(981);
      expect(input.linked_readonly).toBe(false);
      data = { ...input, id:124, status:'pending', user_id:workspaceUser.id };
      tasks.push(data as Record<string, unknown>);
    } else return route.fallback();
    await route.fulfill({json:{code:200, data}});
  });
}

for (const mobile of [false, true]) {
  test(`${mobile ? '手机网页' : '桌面'}导入许可后建项目、原位新建待办并刷新`, async ({page}) => {
    await projectFixture(page);
    await page.setViewportSize({width: mobile ? 390 : 1440, height:900});
    await page.goto('/');
    await expect(page.getByText('正在从后端同步…', {exact:true})).toHaveCount(0);
    await page.getByRole('button', {name:mobile ? '项目列表' : '全部项目', exact:true}).first().click();
    await page.getByRole('button',{name:/新建项目/}).first().click();
    const name = page.getByPlaceholder(mobile?'输入项目全名':/Q3/);
    await name.fill('验收项目');
    await expect(page.getByText(/当前企业需要开通项目授权/)).toBeVisible();
    await page.locator('input[type=file]').setInputFiles({name:'许可.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({license_payload:'test-payload',signature:'test-signature'}))});
    await page.getByRole('button',{name: mobile?'立即创建项目':'创建', exact:true}).click();
    await expect(page.getByText('玩转项目 6 步', {exact:false})).toBeVisible();
    await page.getByRole('button',{name:'+ 新建待办',exact:true}).click();
    const form = mobile ? page.locator('form').filter({has:page.getByPlaceholder(/准备项目月度/)}) : page.getByRole('dialog');
    await form.locator('input[type=text], input:not([type])').first().fill('首条项目待办');
    await form.locator('button[type=submit]').click();
    const list = page.getByRole('region',{name:'项目任务待办',exact:true});
    await expect(list.getByRole('button',{name:/首条项目待办/})).toBeVisible();
    await expect(page).toHaveURL(/projectId=981/);
    await page.reload();
    await expect(list.getByRole('button',{name:/首条项目待办/})).toBeVisible();
    if (mobile) {
      await page.getByRole('button',{name:'去搭人轴',exact:true}).click();
      await page.evaluate(() => history.back());
      await expect(list).toBeVisible();
    }
  });
}

test('工作区换账号后立即卸载旧项目', async ({page}) => {
  await useWorkspaceSession(page); await mockWorkspaceApi(page);
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/?view=dashboard&projectId=73');
  await expect(page.getByRole('heading', {name:'邀请验收项目'}).first()).toBeVisible();
  await page.route('**/api/v1/projects?**', route => route.fulfill({json:{code:200,data:{items:[],total:0}}}));
  await page.evaluate(() => {
    const oldValue = localStorage.getItem('access_token');
    localStorage.setItem('access_token','second-test-account');
    window.dispatchEvent(new StorageEvent('storage',{key:'access_token',oldValue,newValue:'second-test-account',storageArea:localStorage}));
  });
  await expect(page.getByRole('heading',{name:'邀请验收项目'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'全部项目',exact:true})).toBeVisible();
  await expect(page).not.toHaveURL(/projectId=73/);
});

test('私聊切换联系人隔离文字与附件，失败可重试', async ({page}) => {
  await useWorkspaceSession(page); await mockWorkspaceApi(page);
  await page.route('**/companies/*/conversations', route => route.fulfill({json:{code:200,data:{items:[
    {id:11,title:'甲',members:[]},{id:12,title:'乙',members:[]},
  ]}}}));
  const sent: {body:string; file_ids:number[]}[] = [];
  await page.route('**/conversations/12/messages', async route => {
    sent.push(route.request().postDataJSON());
    await route.fulfill(sent.length === 1 ? {status:503,json:{message:'请重试'}} : {json:{code:200,data:{id:72}}});
  });
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/?view=messages');
  await page.getByRole('button',{name:/私信与提及/}).click();
  await page.getByTestId('direct-conversation-11').click();
  const input = page.getByPlaceholder('输入消息…');
  await input.fill('给甲的草稿');
  await page.locator('input[type=file]').setInputFiles({name:'甲的附件.txt',mimeType:'text/plain',buffer:Buffer.from('甲')});
  await page.getByTestId('direct-conversation-12').click();
  await expect(input).toHaveValue('');
  await expect(page.getByText('甲的附件.txt')).toHaveCount(0);
  await input.fill('给乙的消息');
  await input.press('Enter');
  await expect(page.getByRole('alert')).toContainText('请重试');
  await expect(input).toHaveValue('给乙的消息');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  expect(sent.map(item => item.body)).toEqual(['给乙的消息','给乙的消息']);
  expect(sent.every(item => !item.file_ids?.length)).toBe(true);
  await page.getByTestId('direct-conversation-11').click();
  await expect(input).toHaveValue('给甲的草稿');
  await expect(page.getByText('甲的附件.txt')).toBeVisible();
});

test('项目引导按服务端事实恢复，跳过后可继续', async ({page}) => {
  await useWorkspaceSession(page);
  await mockWorkspaceApi(page, {superAdmin:true});
  await page.route('**/projects/73/onboarding', route => route.fulfill({json:{code:200,data:{steps:{
    has_task:true, has_member:false, has_root:true, has_responsibility:false,
    has_reviewed_evidence:true, has_published_report:false,
  }}}}));
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/?projectId=73');
  const guide = page.locator('details').filter({has:page.getByText(/玩转项目 6 步/)});
  await expect(guide.locator('summary')).toContainText('3 / 6');
  await expect(guide.getByLabel('已完成')).toHaveCount(3);
  await guide.getByText('暂时跳过').click();
  await page.reload();
  await page.getByRole('button',{name:'继续项目引导'}).click();
  await expect(guide.locator('summary')).toContainText('3 / 6');
});
