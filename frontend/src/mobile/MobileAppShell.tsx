import React from 'react';
import { NativeRuntimeProvider } from './runtime/NativeRuntimeProvider';
import { MobileNavigationProvider, useMobileNavigation } from './navigation/MobileNavigationProvider';
import { MobileRouteOutlet, MobileRouteOutletSharedProps } from './navigation/MobileRouteOutlet';
import { MobileTabBar } from './ui/MobileTabBar';
import { mapLegacyViewToMobileRoute } from './navigation/mobileRoutes';
import { readDeepLink, writeDeepLink } from '../utils/deepLink';
import { subscribePushOpen } from '../push/nativePush';
import { readyPushTarget } from '../push/pushTarget';

export interface MobileAppShellProps extends MobileRouteOutletSharedProps {
  unreadMessagesCount?: number;
  pushReady?: boolean;
}

const MobileAppShellInner: React.FC<MobileAppShellProps> = (props) => {
  const { currentTab, switchTab, push } = useMobileNavigation();
  const [pendingPush, setPendingPush] = React.useState<Record<string, unknown> | null>(null);
  React.useEffect(() => subscribePushOpen(setPendingPush), []);
  React.useEffect(() => {
    if (!pendingPush) return;
    const target = readyPushTarget(pendingPush, props.projects.map(project => project.id), props.pushReady !== false);
    if (!target) return;
    const projectId = target.params?.projectId;
    if (projectId) {
      const project = props.projects.find(item => String(item.id) === projectId);
      if (project) props.onSelectProject(project);
    }
    setPendingPush(null);
    push(target);
  }, [pendingPush, push, props.projects, props.onSelectProject, props.pushReady]);

  const badges = {
    messages: props.unreadMessagesCount && props.unreadMessagesCount > 0 ? props.unreadMessagesCount : undefined,
  };

  return (
    <div className="mobile-shell relative w-full h-[100dvh] flex flex-col overflow-hidden bg-[#F2F2F7] dark:bg-black text-slate-900 dark:text-slate-100">
      {/* 核心页面路由 Outlet */}
      <MobileRouteOutlet {...props} />

      {/* 5 个主导航 TabBar */}
      <MobileTabBar
        currentTab={currentTab}
        onSelectTab={switchTab}
        badges={badges}
      />
    </div>
  );
};

export const MobileAppShell: React.FC<MobileAppShellProps> = (props) => {
  const [initialRoute] = React.useState(() => {
    const link = readDeepLink();
    if (!link.view && link.projectId && !link.taskId) return {
      tab: 'work' as const, screen: 'project-overview', presentation: 'page' as const, params: { projectId: link.projectId }, title: '项目概览',
    };
    return mapLegacyViewToMobileRoute(link.view, { taskId: link.taskId, projectId: link.projectId });
  });
  return (
    <NativeRuntimeProvider>
      <MobileNavigationProvider initialTab={initialRoute.tab} initialRoute={initialRoute}
        onHistoryReturn={programmatic => {
          const link = readDeepLink();
          if (programmatic) {
            // 收起选择器时保留刚选定的项目，并让刷新恢复这一选择。
            writeDeepLink({...link, projectId: props.currentProject.id});
          } else {
            const previous = props.projects.find(project => project.id === (link.projectId || 'all'));
            if (previous && previous.id !== props.currentProject.id) props.onSelectProject(previous);
          }
        }}>
        <MobileAppShellInner {...props} />
      </MobileNavigationProvider>
    </NativeRuntimeProvider>
  );
};
