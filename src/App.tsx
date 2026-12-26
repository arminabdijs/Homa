import React, { useEffect } from "react";
import { Sidebar } from "./components/layout/Sidebar";
import { Topbar } from "./components/layout/Topbar";
import { MobileNav } from "./components/layout/MobileNav";
import { TaskInspectorDrawer } from "./components/modals/TaskInspectorDrawer";
import { GlobalModals } from "./components/modals/GlobalModals";
import { WelcomeOnboarding } from "./components/modals/WelcomeOnboarding";
import { ToastStack } from "./components/modals/ToastStack";
import { TodayView } from "./views/TodayView";
import { TasksView } from "./views/TasksView";
import { CalendarView } from "./views/CalendarView";
import { FocusView } from "./views/FocusView";
import { ProjectsView } from "./views/ProjectsView";
import { HabitsView } from "./views/HabitsView";
import { NotesView } from "./views/NotesView";
import { AnalyticsView } from "./views/AnalyticsView";
import { YouTubeView } from "./views/YouTubeView";
import { GlobalMediaBar } from "./components/media/GlobalMediaBar";
import { SettingsView } from "./views/SettingsView";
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

  useEffect(() => {
    boot();
  }, [boot]);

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
      case "projects": return <ProjectsView />;
      case "habits": return <HabitsView />;
      case "notes": return <NotesView />;
      case "analytics": return <AnalyticsView />;
      case "youtube": return <YouTubeView />;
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
        <main className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 lg:px-7 lg:py-6 pb-24 lg:pb-12">
          {renderView()}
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
