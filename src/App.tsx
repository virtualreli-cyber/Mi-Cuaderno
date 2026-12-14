import React, { useEffect, useMemo, useState } from 'react';
import {
  ModalDockProvider,
  useHasBlockingTouchModal,
  useModalDockWidth,
} from './components/common/Modal';
import { usePreventGlobalBrowserZoom } from './components/common/ZoomControls';
import { GradebookGrid } from './components/grid/GradebookGrid';
import { Sidebar } from './components/layout/Sidebar';
import { TabStrip } from './components/layout/TabStrip';
import { TopBar } from './components/layout/TopBar';
import { useDeviceProfile } from './hooks/useDeviceProfile';
import { useIOSViewportStabilizer } from './hooks/useIOSViewportStabilizer';
import { LomloeModal } from './components/lomloe/LomloeModal';
import { AuthModal, ViewSettingsModal } from './components/modals/AuthAndViewModals';
import { VaultLockScreen } from './components/modals/VaultLockScreen';
import { BackupModal } from './components/modals/BackupModal';
import { BookModal } from './components/modals/BookModal';
import { BulkStudentModal } from './components/modals/BulkStudentModal';
import { CellEditModal } from './components/modals/CellEditModal';
import { ColumnModal } from './components/modals/ColumnModal';
import { CopyColumnsModal } from './components/modals/CopyColumnsModal';
import { FolderModal } from './components/modals/FolderModal';
import { GlobalSearchModal } from './components/modals/GlobalSearchModal';
import { PlickersImportModal } from './components/modals/PlickersImportModal';
import { RubricBuilderModal, RubricGraderModal } from './components/modals/RubricModals';
import { StudentGroupsModal } from './components/modals/StudentGroupsModal';
import { StudentModal } from './components/modals/StudentModal';
import { TabModal } from './components/modals/TabModal';
import { TemplateApplyModal } from './components/modals/TemplateApplyModal';
import { PendingCenterView } from './components/pending/PendingCenterView';
import {
  CoverDashboardView,
  type ReportLaunchIntent,
} from './components/dashboard/CoverDashboardView';
import { ReportsCenterView } from './components/reports/ReportsCenterView';
import { GradebookProvider, useGradebook } from './context/GradebookContext';
import {
  collectClassTabPendingSummary,
  getActiveTabPendingCountForBook,
  type ClassPendingFilterMode,
} from './engine/classPendingFilter';
import { organizeStudentsForGrid } from './engine/gradeMath';
import { collectPendingItems } from './engine/pendingItems';
import {
  subscribeEducamosCloudBridgeAuth,
  subscribeEducamosSyncConfirmations,
  subscribeFirebaseEducamosConfirmations,
  type EducamosSyncConfirmation,
} from './services/educamosBridge';
import type {
  ClassBook,
  ColumnEntity,
  ColumnType,
  FolderEntity,
  StudentEntity,
  TabEntity,
} from './types/gradebook';

const CuadernoShell: React.FC = () => {
  usePreventGlobalBrowserZoom();
  useIOSViewportStabilizer();
  const device = useDeviceProfile();
  const {
    workspace,
    activeBook,
    activeTab,
    globalTabKey,
    isTemplateMode,
    user,
    vaultStatus,
    syncConflicts,
    selectClass,
    setColumnEducamosStatus,
    markCellEducamosUpdated,
  } = useGradebook();
  const dockedWidth = useModalDockWidth();
  const hasBlockingTouchModal = useHasBlockingTouchModal();
  const [searchQuery, setSearchQuery] = useState('');
  const [classPendingFilter, setClassPendingFilter] = useState<ClassPendingFilterMode>('NONE');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mainView, setMainView] = useState<'GRID' | 'PENDING' | 'COVER' | 'REPORTS'>('GRID');
  const [reportIntent, setReportIntent] = useState<ReportLaunchIntent | null>(null);
  const showPendingView = mainView === 'PENDING';
  const showCoverView = mainView === 'COVER';
  const showReportsView = mainView === 'REPORTS';

  const openReports = (intent?: ReportLaunchIntent) => {
    setReportIntent(intent ?? null);
    setMainView('REPORTS');
  };
  const [educamosSyncToast, setEducamosSyncToast] = useState<string | null>(null);
  const processedEducamosConfIdsRef = React.useRef<Set<string>>(new Set());

  // Link local Chrome/Crest extension with Firebase RTDB so pending queues sync across Spaces
  useEffect(() => {
    return subscribeEducamosCloudBridgeAuth(user);
  }, [user]);

  useEffect(() => {
    let toastTimer: number | null = null;
    const handleConfirmations = (incoming: EducamosSyncConfirmation[]) => {
      const confirmations = incoming.filter((c) => {
        if (processedEducamosConfIdsRef.current.has(c.confirmationId)) return false;
        processedEducamosConfIdsRef.current.add(c.confirmationId);
        return true;
      });
      if (confirmations.length === 0) return;

      let syncedCols = 0;
      let syncedCells = 0;
      for (const conf of confirmations) {
        if (conf.allStudentsSynced) {
          setColumnEducamosStatus(conf.columnId, 'DONE', conf.bookId);
          syncedCols += 1;
        } else {
          for (const studentId of conf.syncedStudentIds) {
            markCellEducamosUpdated(studentId, conf.columnId, conf.bookId);
            syncedCells += 1;
          }
        }
      }
      const msg =
        confirmations.length === 1 && confirmations[0].columnTitle
          ? `Educamos sincronizado: «${confirmations[0].columnTitle}»${
              confirmations[0].bookName ? ` (${confirmations[0].bookName})` : ''
            }`
          : `Educamos sincronizado: ${
              syncedCols > 0 ? `${syncedCols} col.` : ''
            }${syncedCols > 0 && syncedCells > 0 ? ' · ' : ''}${
              syncedCells > 0 ? `${syncedCells} celdas` : ''
            }`;
      setEducamosSyncToast(msg);
      if (toastTimer) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => setEducamosSyncToast(null), 4000);
    };

    const unsubExt = subscribeEducamosSyncConfirmations(handleConfirmations);
    const unsubCloud = subscribeFirebaseEducamosConfirmations(user?.uid, handleConfirmations);
    return () => {
      unsubExt();
      unsubCloud();
      if (toastTimer) window.clearTimeout(toastTimer);
    };
  }, [user?.uid, setColumnEducamosStatus, markCellEducamosUpdated]);

  const pendingSummary = useMemo(
    () =>
      collectPendingItems(workspace, {
        syncConflictsCount: syncConflicts.length,
      }),
    [workspace, syncConflicts.length]
  );

  const classPendingSummary = useMemo(
    () =>
      collectClassTabPendingSummary(
        activeBook,
        activeTab,
        workspace.rubrics,
        classPendingFilter
      ),
    [activeBook, activeTab, workspace.rubrics, classPendingFilter]
  );

  const activeTabPendingCountByBookId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const cls of workspace.classes) {
      if (cls.isTemplate) continue;
      map[cls.id] = getActiveTabPendingCountForBook(
        cls,
        workspace.activeTabByBook,
        workspace.rubrics,
        {
          isCurrentActiveClass: !isTemplateMode && activeBook?.id === cls.id,
          globalTabKey,
        }
      );
    }
    return map;
  }, [workspace.classes, workspace.activeTabByBook, workspace.rubrics, isTemplateMode, activeBook?.id, globalTabKey]);

  useEffect(() => {
    if (!device.isOverlaySidebar && drawerOpen) {
      setDrawerOpen(false);
    }
  }, [device.isOverlaySidebar, drawerOpen]);

  // Modal states
  const [bookModal, setBookModal] = useState<{
    open: boolean;
    kind: 'CLASS' | 'TEMPLATE';
    editing: ClassBook | null;
  }>({ open: false, kind: 'CLASS', editing: null });

  const [templateApplyTarget, setTemplateApplyTarget] = useState<ClassBook | null>(null);
  const [editingTab, setEditingTab] = useState<TabEntity | null>(null);
  const [folderModal, setFolderModal] = useState<{
    tabId: string;
    folder: FolderEntity;
  } | null>(null);

  const [colModal, setColModal] = useState<{
    open: boolean;
    editing: ColumnEntity | null;
    presetType: ColumnType;
    presetFolderId?: string | null;
  }>({ open: false, editing: null, presetType: 'NUMERIC', presetFolderId: null });

  const [studentModal, setStudentModal] = useState<{
    open: boolean;
    editing: StudentEntity | null;
  }>({ open: false, editing: null });

  const [cellModalTarget, setCellModalTarget] = useState<{
    student: StudentEntity;
    column: ColumnEntity;
    bookId?: string;
  } | null>(null);

  const [rubricGraderTarget, setRubricGraderTarget] = useState<{
    student: StudentEntity | null;
    column: ColumnEntity;
    groupBatch?: { groupName: string; studentIds: string[] } | null;
    bookId?: string;
    students?: StudentEntity[];
  } | null>(null);

  const [showRubricBuilder, setShowRubricBuilder] = useState(false);
  const [showLomloeModal, setShowLomloeModal] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showViewModal, setShowViewModal] = useState(false);
  const [showBulkStudentModal, setShowBulkStudentModal] = useState(false);
  const [groupsModalState, setGroupsModalState] = useState<{
    open: boolean;
    initialGroupName?: string | null;
  }>({ open: false, initialGroupName: null });
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showGlobalSearchModal, setShowGlobalSearchModal] = useState(false);
  const [showPlickersModal, setShowPlickersModal] = useState(false);

  useEffect(() => {
    const onGlobalSearchShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowGlobalSearchModal((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalSearchShortcut);
    return () => window.removeEventListener('keydown', onGlobalSearchShortcut);
  }, []);
  const [copyColumnsModal, setCopyColumnsModal] = useState<{
    open: boolean;
    columnIds: string[];
  }>({ open: false, columnIds: [] });

  const sortedStudents = useMemo(() => {
    if (!activeBook) return [];
    return organizeStudentsForGrid(activeBook, activeTab, '').visibleStudents;
  }, [activeBook, activeTab]);

  // Live synced references so modals stay up-to-date while open
  const liveTab =
    editingTab && activeBook
      ? activeBook.tabs.find((t) => t.id === editingTab.id) ?? editingTab
      : null;

  const liveFolder =
    folderModal && activeBook
      ? activeBook.tabs
          .find((t) => t.id === folderModal.tabId)
          ?.folders.find((f) => f.id === folderModal.folder.id) ?? folderModal.folder
      : null;

  const liveCol =
    colModal.editing && activeBook
      ? activeBook.tabs
          .flatMap((t) => t.columns)
          .find((c) => c.id === colModal.editing!.id) ?? colModal.editing
      : null;

  // Zero-Knowledge E2EE Gate: never mount any student data in DOM while locked or checking
  if (vaultStatus !== 'UNLOCKED') {
    return <VaultLockScreen />;
  }

  return (
    <>
      <div
        inert={hasBlockingTouchModal || undefined}
        aria-hidden={hasBlockingTouchModal || undefined}
        className="h-full w-full overflow-hidden flex flex-col bg-slate-50 text-slate-900"
      >
        <TopBar
          searchQuery={searchQuery}
          onChangeSearch={setSearchQuery}
          drawerOpen={drawerOpen}
          onToggleDrawer={() => setDrawerOpen((v) => !v)}
          showPendingView={showPendingView}
          showCoverView={showCoverView}
          showReportsView={showReportsView}
          pendingImmediateCount={pendingSummary.counts.immediateTotal}
          pendingEducamosCount={pendingSummary.counts.educamos}
          pendingCountByBookId={activeTabPendingCountByBookId}
          onTogglePendingView={() =>
            setMainView((prev) => (prev === 'PENDING' ? 'GRID' : 'PENDING'))
          }
          onToggleCoverView={() =>
            setMainView((prev) => (prev === 'COVER' ? 'GRID' : 'COVER'))
          }
          onToggleReportsView={() => {
            if (showReportsView) {
              setMainView('GRID');
            } else {
              openReports();
            }
          }}
          onCloseSpecialViews={() => setMainView('GRID')}
          onOpenAuth={() => setShowAuthModal(true)}
          onOpenViewSettings={() => setShowViewModal(true)}
          onOpenLomloeManager={() => setShowLomloeModal(true)}
          onOpenBackup={() => setShowBackupModal(true)}
          onOpenGlobalSearch={() => setShowGlobalSearchModal(true)}
        />

      <div
        className="flex-1 flex min-h-0 overflow-hidden transition-[padding] duration-75"
        style={dockedWidth > 0 ? { paddingRight: dockedWidth } : undefined}
      >
        <Sidebar
          drawerOpen={drawerOpen}
          onCloseDrawer={() => setDrawerOpen(false)}
          showPendingView={showPendingView}
          showCoverView={showCoverView}
          showReportsView={showReportsView}
          pendingImmediateCount={pendingSummary.counts.immediateTotal}
          pendingEducamosCount={pendingSummary.counts.educamos}
          pendingCountByBookId={activeTabPendingCountByBookId}
          onOpenPendingView={() => setMainView('PENDING')}
          onOpenCoverView={() => setMainView('COVER')}
          onOpenReportsView={() => openReports()}
          onCloseSpecialViews={() => setMainView('GRID')}
          onOpenNewBook={(kind) => setBookModal({ open: true, kind, editing: null })}
          onEditBook={(book) =>
            setBookModal({
              open: true,
              kind: book.isTemplate ? 'TEMPLATE' : 'CLASS',
              editing: book,
            })
          }
          onOpenTemplateApply={(tpl) => setTemplateApplyTarget(tpl)}
          onOpenRubricBuilder={() => setShowRubricBuilder(true)}
          onOpenLomloeManager={() => setShowLomloeModal(true)}
        />

        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {showPendingView ? (
            <PendingCenterView
              onBackToBook={() => setMainView('GRID')}
              onOpenCellModal={(student, column, bookId) =>
                setCellModalTarget({ student, column, bookId })
              }
              onOpenRubricGrader={(student, column, bookId, students) =>
                setRubricGraderTarget({
                  student,
                  column,
                  bookId,
                  students,
                  groupBatch: null,
                })
              }
              onOpenLomloeManager={() => setShowLomloeModal(true)}
              onOpenAuth={() => setShowAuthModal(true)}
            />
          ) : showCoverView ? (
            <CoverDashboardView
              pendingImmediateCount={pendingSummary.counts.immediateTotal}
              pendingEducamosCount={pendingSummary.counts.educamos}
              pendingCountByBookId={activeTabPendingCountByBookId}
              onOpenClass={(bookId) => {
                selectClass(bookId);
                setMainView('GRID');
              }}
              onBackToActiveBook={() => setMainView('GRID')}
              onOpenPendingView={() => setMainView('PENDING')}
              onOpenReports={(intent) => openReports(intent)}
            />
          ) : showReportsView ? (
            <ReportsCenterView
              initialIntent={reportIntent}
              onBackToBook={() => setMainView('GRID')}
              onOpenCover={() => setMainView('COVER')}
            />
          ) : (
            <>
              <TabStrip
                onEditTab={(tab) => setEditingTab(tab)}
                onOpenTemplateCopy={(tpl) => setTemplateApplyTarget(tpl)}
                classPendingFilter={classPendingFilter}
                classPendingCount={classPendingSummary.counts.allCells}
                onChangeClassPendingFilter={setClassPendingFilter}
              />

              <main className="flex-1 flex flex-col min-h-0">
                <GradebookGrid
                  searchQuery={searchQuery}
                  classPendingFilter={classPendingFilter}
                  classPendingSummary={classPendingSummary}
                  onChangeClassPendingFilter={setClassPendingFilter}
                  onEditStudent={(st) => setStudentModal({ open: true, editing: st })}
                  onNewStudent={() => setStudentModal({ open: true, editing: null })}
                  onOpenBulkStudents={() => setShowBulkStudentModal(true)}
                  onOpenGroupsManager={(initialGroupName) =>
                    setGroupsModalState({ open: true, initialGroupName: initialGroupName ?? null })
                  }
                  onEditColumn={(col) =>
                    setColModal({ open: true, editing: col, presetType: col.type, presetFolderId: null })
                  }
                  onNewColumn={(preset = 'NUMERIC', folderId = null) =>
                    setColModal({
                      open: true,
                      editing: null,
                      presetType: preset,
                      presetFolderId: folderId,
                    })
                  }
                  onEditFolder={(tabId, folder) => setFolderModal({ tabId, folder })}
                  onCopyColumnsToClass={(columnIds) =>
                    setCopyColumnsModal({ open: true, columnIds })
                  }
                  onOpenCellModal={(student, column) => setCellModalTarget({ student, column })}
                  onOpenRubricGrader={(student, column, groupBatch) =>
                    setRubricGraderTarget({ student, column, groupBatch: groupBatch ?? null })
                  }
                  onOpenLomloeManager={() => setShowLomloeModal(true)}
                  onOpenPlickersImport={() => setShowPlickersModal(true)}
                />
              </main>
            </>
          )}
        </div>
      </div>
      </div>

      {/* Modals */}
      <BookModal
        open={bookModal.open}
        kind={bookModal.kind}
        editingBook={bookModal.editing}
        onClose={() => setBookModal((prev) => ({ ...prev, open: false }))}
      />

      <TemplateApplyModal
        open={Boolean(templateApplyTarget)}
        template={templateApplyTarget}
        onClose={() => setTemplateApplyTarget(null)}
      />

      <CopyColumnsModal
        open={copyColumnsModal.open}
        sourceBook={activeBook}
        activeTabId={activeTab?.id ?? null}
        initialColumnIds={copyColumnsModal.columnIds}
        onClose={() => setCopyColumnsModal({ open: false, columnIds: [] })}
      />

      <TabModal
        open={Boolean(liveTab)}
        tab={liveTab}
        onClose={() => setEditingTab(null)}
      />

      {folderModal && (
        <FolderModal
          open={Boolean(liveFolder)}
          tabId={folderModal.tabId}
          folder={liveFolder}
          onClose={() => setFolderModal(null)}
        />
      )}

      <ColumnModal
        open={colModal.open}
        editingColumn={liveCol}
        presetType={colModal.presetType}
        presetFolderId={colModal.presetFolderId}
        onClose={() => setColModal((prev) => ({ ...prev, open: false }))}
        onOpenRubricBuilder={() => setShowRubricBuilder(true)}
      />

      <StudentModal
        open={studentModal.open}
        editingStudent={studentModal.editing}
        onClose={() => setStudentModal((prev) => ({ ...prev, open: false }))}
        onOpenBulkStudents={() => setShowBulkStudentModal(true)}
        onOpenStudentReport={(studentId, bookId) =>
          openReports({ scope: 'STUDENT', bookId, studentId })
        }
      />

      <BulkStudentModal
        open={showBulkStudentModal}
        onClose={() => setShowBulkStudentModal(false)}
      />

      <StudentGroupsModal
        open={groupsModalState.open}
        initialGroupName={groupsModalState.initialGroupName}
        onClose={() => setGroupsModalState({ open: false, initialGroupName: null })}
      />

      <BackupModal
        open={showBackupModal}
        onClose={() => setShowBackupModal(false)}
      />

      <GlobalSearchModal
        open={showGlobalSearchModal}
        onClose={() => setShowGlobalSearchModal(false)}
        onAfterNavigate={() => {
          setMainView('GRID');
          setSearchQuery('');
        }}
      />

      <PlickersImportModal
        open={showPlickersModal}
        onClose={() => setShowPlickersModal(false)}
      />

      <CellEditModal
        open={Boolean(cellModalTarget)}
        student={cellModalTarget?.student ?? null}
        column={cellModalTarget?.column ?? null}
        bookId={cellModalTarget?.bookId}
        onClose={() => setCellModalTarget(null)}
      />

      <RubricGraderModal
        open={Boolean(rubricGraderTarget)}
        column={rubricGraderTarget?.column ?? null}
        students={rubricGraderTarget?.students ?? sortedStudents}
        initialStudentId={rubricGraderTarget?.student?.id ?? null}
        groupBatch={rubricGraderTarget?.groupBatch ?? null}
        bookId={rubricGraderTarget?.bookId}
        onClose={() => setRubricGraderTarget(null)}
      />

      <RubricBuilderModal
        open={showRubricBuilder}
        onClose={() => setShowRubricBuilder(false)}
      />

      <LomloeModal
        isOpen={showLomloeModal}
        onClose={() => setShowLomloeModal(false)}
      />

      <AuthModal open={showAuthModal} onClose={() => setShowAuthModal(false)} />
      <ViewSettingsModal
        open={showViewModal}
        onClose={() => setShowViewModal(false)}
        onOpenBackup={() => setShowBackupModal(true)}
      />

      {educamosSyncToast && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[120] px-4 py-2 rounded-2xl bg-emerald-700 text-white text-xs font-bold shadow-xl border border-emerald-500/40 pointer-events-none"
        >
          {educamosSyncToast}
        </div>
      )}
    </>
  );
};

export function App() {
  return (
    <GradebookProvider>
      <ModalDockProvider>
        <CuadernoShell />
      </ModalDockProvider>
    </GradebookProvider>
  );
}

export default App;
