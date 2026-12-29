import React, { Suspense, lazy, useEffect, useState } from "react";
import { Sidebar } from "./components/layout/Sidebar";
import { Topbar } from "./components/layout/Topbar";
import { MobileNav } from "./components/layout/MobileNav";
import { TaskInspectorDrawer } from "./components/modals/TaskInspectorDrawer";
import { GlobalModals } from "./components/modals/GlobalModals";
import { WelcomeOnboarding } from "./components/modals/WelcomeOnboarding";
import { ToastStack } from "./components/modals/ToastStack";
import { TodayView } from "./views/TodayView";
import { GlobalMediaBar } from "./components/media/GlobalMediaBar";

const TasksView = lazy(() => import("./views/TasksView").then((m) => ({ default: m.TasksView })));
const CalendarView = lazy(() => import("./views/CalendarView").then((m) => ({ default: m.CalendarView })));
const FocusView = lazy(() => import("./views/FocusView").then((m) => ({ default: m.FocusView })));
const ArenaView = lazy(() => import("./views/ArenaView").then((m) => ({ default: m.ArenaView })));
const ProjectsView = lazy(() => import("./views/ProjectsView").then((m) => ({ default: m.ProjectsView })));
const HabitsView = lazy(() => import("./views/HabitsView").then((m) => ({ default: m.HabitsView })));
const NotesView = lazy(() => import("./views/NotesView").then((m) => ({ default: m.NotesView })));
const AnalyticsView = lazy(() => import("./views/AnalyticsView").then((m) => ({ default: m.AnalyticsView })));
const YouTubeView = lazy(() => import("./views/YouTubeView").then((m) => ({ default: m.YouTubeView })));
const SettingsView = lazy(() => import("./views/SettingsView").then((m) => ({ default: m.SettingsView })));
import { syncNetworkTime } from "./lib/clock";
import { usePlannerStore } from "./store/usePlannerStore";

export const App: React.FC = () => {
  const boot = usePlannerStore((s) => s.boot);
  const ready = usePlannerStore((s) => s.ready);
  const route = usePlannerStore((s) => s.route);
  const zenMode = usePlannerStore((s) => s.timer.zenMode);
  const selectedDate = usePlannerStore((s) => s.data.selectedDate);
  const setCmdOpen = usePlannerStore((s) => s.setCmdOpen);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const openTaskModal = usePlannerStore((s) => s.openTaskModal);
  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const autoScheduleDay = usePlannerStore((s) => s.autoScheduleDay);
  const setInspectorTaskId = usePlannerStore((s) => s.setInspectorTaskId);
  const closeTaskModal = usePlannerStore((s) => s.closeTaskModal);
  const closeBlockModal = usePlannerStore((s) => s.closeBlockModal);
  const closeHabitModal = usePlannerStore((s) => s.closeHabitModal);
  const closeProjectModal = usePlannerStore((s) => s.closeProjectModal);
  const closeGoalModal = usePlannerStore((s) => s.closeGoalModal);
  const setShutdownModalOpen = usePlannerStore((s) => s.setShutdownModalOpen);
  const checkDayAndClock = usePlannerStore((s) => s.checkDayAndClock);
  const tickTimer = usePlannerStore((s) => s.tickTimer);
  const undo = usePlannerStore((s) => s.undo);

  const [ytKeepAlive, setYtKeepAlive] = useState<boolean>(() => route === "youtube");
  useEffect(() => {
    if (route === "youtube" && !ytKeepAlive) setYtKeepAlive(true);
  }, [route, ytKeepAlive]);

  useEffect(() => {
    boot();
  }, [boot]);

  // Idle preload of top lazy tabs after boot -> 0ms instant tab switching!
  useEffect(() => {
    if (!ready) return;
    const warmChunks = () => {
      import("./views/TasksView").catch(() => {});
      import("./views/SettingsView").catch(() => {});
      import("./views/CalendarView").catch(() => {});
      import("./views/YouTubeView").catch(() => {});
      import("./views/AnalyticsView").catch(() => {});
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === "function") {
      const id = ric(warmChunks, { timeout: 2200 });
      return () => {
        const cancel = (window as unknown as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback;
        if (typeof cancel === "function") cancel(id);
      };
    }
    const tid = window.setTimeout(warmChunks, 1600);
    return () => window.clearTimeout(tid);
  }, [ready]);

  // Automatic midnight rollover, network time re-sync, and tab-return catch-up
  useEffect(() => {
    const dayCheckId = window.setInterval(() => checkDayAndClock(false), 30000);
    const netSyncId = window.setInterval(() => {
      syncNetworkTime().then(() => checkDayAndClock(false));
    }, 30 * 60 * 1000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tickTimer();
        checkDayAndClock(false);
      }
    };
    const onOnline = () => {
      syncNetworkTime().then(() => checkDayAndClock(false));
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(dayCheckId);
      window.clearInterval(netSyncId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [checkDayAndClock, tickTimer]);

  // Global keyboard shortcuts using physical e.code so they work on BOTH Persian (fa) and English keyboards!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      const inField = tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && (e.code === "KeyK" || e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setCmdOpen(true);
        return;
      }
      if (e.key === "Escape") {
        setCmdOpen(false);
        setAuthModalOpen(false);
        setInspectorTaskId(null);
        closeTaskModal();
        closeBlockModal();
        closeHabitModal();
        closeProjectModal();
        closeGoalModal();
        setShutdownModalOpen(false);
        return;
      }
      if (inField) return;
      if (e.ctrlKey || e.metaKey) {
        if (e.code === "KeyZ" || e.key.toLowerCase() === "z") {
          if (usePlannerStore.getState().undoStack.length > 0) {
            e.preventDefault();
            undo();
          }
        }
        return;
      }
      if (e.altKey) return;

      if (usePlannerStore.getState().route === "youtube") return;
      if (e.code === "KeyN") {
        e.preventDefault();
        openTaskModal();
      } else if (e.code === "KeyB") {
        e.preventDefault();
        openBlockModal({ dateKey: selectedDate });
      } else if (e.code === "KeyA") {
        e.preventDefault();
        autoScheduleDay(selectedDate);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedDate,
    setCmdOpen,
    setAuthModalOpen,
    openTaskModal,
    openBlockModal,
    autoScheduleDay,
    setInspectorTaskId,
    closeTaskModal,
    closeBlockModal,
    closeHabitModal,
    closeProjectModal,
    closeGoalModal,
    setShutdownModalOpen,
    undo,
  ]);

  const renderView = () => {
    switch (route) {
      case "today": return <TodayView />;
      case "tasks": return <TasksView />;
      case "calendar": return <CalendarView />;
      case "focus": return <FocusView />;
      case "arena": return <ArenaView />;
      case "projects": return <ProjectsView />;
      case "habits": return <HabitsView />;
      case "notes": return <NotesView />;
      case "analytics": return <AnalyticsView />;
      case "youtube": return null;
      case "settings": return <SettingsView />;
      default: return <TodayView />;
    }
  };

  if (!ready) {
    return (
      <div className="h-dvh w-full flex items-center justify-center bg-app text-ink-2 text-sm">
        در حال آماده‌سازی فضای کاری...
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-app text-ink-1">
      {!zenMode && <Sidebar />}

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {!zenMode && <Topbar />}
        <main id="sb-main-scroll" className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 lg:px-7 lg:py-6 pb-24 lg:pb-12">
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center text-xs text-ink-3">
                در حال بارگذاری بخش...
              </div>
            }
          >
            {renderView()}
          </Suspense>
          {/* Isolated Keep-Alive Suspense: lazy-loading any other tab NEVER pauses or unmounts background playback! */}
          {ytKeepAlive && (
            <Suspense fallback={null}>
              <YouTubeView isHiddenRoute={route !== "youtube"} />
            </Suspense>
          )}
        </main>
      </div>

      {!zenMode && <MobileNav />}
      <TaskInspectorDrawer />
      <GlobalModals />
      <WelcomeOnboarding />
      <GlobalMediaBar />
      <ToastStack />
    </div>
  );
};

export default App;
