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
import { SettingsView } from "./views/SettingsView";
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
  const setHabitModalOpen = usePlannerStore((s) => s.setHabitModalOpen);
  const closeProjectModal = usePlannerStore((s) => s.closeProjectModal);
  const setGoalModalOpen = usePlannerStore((s) => s.setGoalModalOpen);
  const setShutdownModalOpen = usePlannerStore((s) => s.setShutdownModalOpen);
  const undo = usePlannerStore((s) => s.undo);

  useEffect(() => {
    boot();
  }, [boot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      const inField = tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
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
        setHabitModalOpen(false);
        closeProjectModal();
        setGoalModalOpen(false);
        setShutdownModalOpen(false);
        return;
      }
      if (inField) return;
      const k = e.key.toLowerCase();
      if (k === "n") {
        e.preventDefault();
        openTaskModal();
      } else if (k === "b") {
        e.preventDefault();
        openBlockModal({ dateKey: selectedDate });
      } else if (k === "a") {
        e.preventDefault();
        autoScheduleDay(selectedDate);
      } else if ((e.ctrlKey || e.metaKey) && k === "z") {
        if (usePlannerStore.getState().undoStack.length > 0) {
          e.preventDefault();
          undo();
        }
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
    setHabitModalOpen,
    closeProjectModal,
    setGoalModalOpen,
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
      <ToastStack />
    </div>
  );
};

export default App;
