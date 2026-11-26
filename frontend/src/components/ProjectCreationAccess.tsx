import React, { useEffect, useState } from 'react';
import { listMyCompanies, listProjects } from '../api/backend';
import { apiRequest } from '../api/client';

type Access = { companyId: number; ready: boolean; reason?: string; canImport?: boolean };

export function useProjectCreationAccess(companyId?: number | null) {
  const [access, setAccess] = useState<Access | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!companyId) return;
    let current = true;
    setAccess(null);
    const check = async (): Promise<Access> => {
      const companies = await listMyCompanies();
      const company = companies.items.find(item => item.id === companyId);
      const membership = company?.my_membership;
      if (!company || !(membership?.is_super_admin || membership?.is_org_leader))
        return { companyId, ready: false, reason: '请联系企业负责人创建项目，或请项目成员邀请你加入。' };
      const ent = company.entitlement;
      const expired = ent?.valid_to && Date.parse(ent.valid_to) < Date.now();
      if (company.status === 'suspended') return { companyId, ready: false, reason: '企业已暂停使用，请联系管理员。' };
      if (company.status === 'pending_license' || company.status === 'readonly' || expired || ent?.features?.project_tree === false)
        return { companyId, ready: false, canImport: membership.is_super_admin, reason: '当前企业需要开通项目授权。请由超级管理员导入有效许可。' };
      if (ent?.quotas?.max_projects != null && (await listProjects(companyId)).total >= ent.quotas.max_projects)
        return { companyId, ready: false, reason: '项目数量已达授权上限，请联系企业管理员调整额度。' };
      return { companyId, ready: true };
    };
    void check().then(result => { if (current) setAccess(result); }).catch(() => {
      if (current) setAccess({ companyId, ready: false, reason: '暂时无法检查创建权限，请重试。' });
    });
    return () => { current = false; };
  }, [companyId, attempt]);
  return { access: access?.companyId === companyId ? access : null, retry: () => setAttempt(value => value + 1) };
}

export function ProjectCreationAccess({ companyId, access, retry }: ReturnType<typeof useProjectCreationAccess> & { companyId: number }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (access?.ready) return null;
  return <section aria-live="polite" className="rounded-lg bg-surface-container p-3 space-y-2 text-sm">
    <p>{access?.reason || '正在检查创建权限…'}</p>
    {access?.canImport && <label className="block text-primary">导入企业许可
      <input type="file" accept=".json,application/json" disabled={busy} className="block w-full" onChange={async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        setBusy(true); setError('');
        try {
          const { license_payload, signature } = JSON.parse(await file.text());
          if (!license_payload || !signature) throw new Error('许可文件缺少授权内容或签名');
          await apiRequest(`/companies/${companyId}/license`, { method: 'POST', body: JSON.stringify({ license_payload, signature }) });
          retry();
        } catch (err) { setError(err instanceof Error ? err.message : '导入失败'); }
        finally { setBusy(false); }
      }} />
    </label>}
    {error && <p role="alert" className="text-error">{error}</p>}
    {access && <button type="button" className="text-primary underline" onClick={retry}>重新检查</button>}
  </section>;
}
