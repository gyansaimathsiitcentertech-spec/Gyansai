import React, { useState, useEffect, useMemo, useRef } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  HardDrive,
  RotateCw,
  Database,
  Image as ImageIcon,
  BookOpen,
  Users,
  Cloud,
  X
} from 'lucide-react';
import {
  isSupabaseCloudEnabled,
  supabaseFetchStorageOverview,
  supabaseUpdateStorageConfig
} from '../../utils/supabaseApi';
import {
  fetchStorageConfigFromFirestore,
  syncStorageConfigToFirestore
} from '../../utils/firestoreSync';
import { loadFromIndexedDb, saveToIndexedDb } from '../../utils/localDb';
import { getQuestionImageSrc } from '../../utils/imageCompress';

const ONE_TB_GB = 1024;
const LOCAL_STORAGE_CFG_KEY = 'gyansai_admin_storage_cfg_v1';

interface SavedStorageConfig {
  quotaGb: number;
  appliedUsedGb: number;
  vaultLabel: string;
  updatedAt: number;
}

function normalizeStorageConfig(raw: any): SavedStorageConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = Number(raw.quotaGb);
  if (!Number.isFinite(q) || q < 1 || q > 102400) return null;
  const quotaGb = Math.round(q);
  const au = Number(raw.appliedUsedGb);
  const appliedUsedGb =
    Number.isFinite(au) && au >= 0 ? Math.min(quotaGb, Math.round(au * 100) / 100) : 0;
  const vaultLabel = typeof raw.vaultLabel === 'string' ? raw.vaultLabel.slice(0, 60) : '';
  const ts =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : typeof raw.updatedAt === 'string'
        ? Date.parse(raw.updatedAt) || 0
        : 0;
  return { quotaGb, appliedUsedGb, vaultLabel, updatedAt: ts };
}

function readLocalStorageConfig(): SavedStorageConfig {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_CFG_KEY);
    if (!raw) return { quotaGb: ONE_TB_GB, appliedUsedGb: 0, vaultLabel: '', updatedAt: 0 };
    const parsed = normalizeStorageConfig(JSON.parse(raw));
    if (parsed) {
      // Treat legacy local saves without updatedAt as saved (timestamp 1) so server defaults never wipe them
      return { ...parsed, updatedAt: parsed.updatedAt > 0 ? parsed.updatedAt : 1 };
    }
  } catch {
    // ignore
  }
  return { quotaGb: ONE_TB_GB, appliedUsedGb: 0, vaultLabel: '', updatedAt: 0 };
}

function persistLocalStorageConfig(cfg: SavedStorageConfig): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
  saveToIndexedDb(LOCAL_STORAGE_CFG_KEY, cfg).catch(() => {});
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

function estimateJsonBytes(value: unknown): number {
  try {
    return new Blob([JSON.stringify(value)]).size;
  } catch {
    return 0;
  }
}

export const CloudStorageView: React.FC = () => {
  const {
    exams,
    questions,
    users,
    teachers,
    batches,
    folders,
    studyMaterials,
    courses,
    testSeries,
    attempts,
    attendance,
    payments,
    notifications,
    firebaseAdminEmail,
    showToast
  } = usePortal();

  const initialCfg = useMemo(() => readLocalStorageConfig(), []);
  const [quotaGb, setQuotaGb] = useState<number>(initialCfg.quotaGb);
  const [appliedUsedGb, setAppliedUsedGb] = useState<number>(initialCfg.appliedUsedGb);
  const [vaultLabel, setVaultLabel] = useState<string>(initialCfg.vaultLabel);
  const [cloudVaultBytes, setCloudVaultBytes] = useState<number>(0);
  const [cloudMode, setCloudMode] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<string>(() => new Date().toLocaleTimeString());

  // Hidden Storage Config Editor (no visible edit pen button — opens via 3 quick taps on mobile, double-click on desktop, or Ctrl+Shift+E)
  const [storageEditorOpen, setStorageEditorOpen] = useState<boolean>(false);
  const [editQuotaInput, setEditQuotaInput] = useState<string>(String(initialCfg.quotaGb));
  const [editAppliedGbInput, setEditAppliedGbInput] = useState<string>(String(initialCfg.appliedUsedGb));
  const [editVaultLabelInput, setEditVaultLabelInput] = useState<string>(initialCfg.vaultLabel);
  const [savingStorageCfg, setSavingStorageCfg] = useState<boolean>(false);
  const secretTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });

  const openHiddenStorageEditor = () => {
    setEditQuotaInput(String(quotaGb));
    setEditAppliedGbInput(String(appliedUsedGb));
    setEditVaultLabelInput(vaultLabel);
    setStorageEditorOpen(true);
  };

  const handleSecretTap = () => {
    const now = Date.now();
    if (now - secretTapRef.current.lastAt > 900) {
      secretTapRef.current = { count: 1, lastAt: now };
      return;
    }
    const nextCount = secretTapRef.current.count + 1;
    secretTapRef.current = { count: nextCount, lastAt: now };
    if (nextCount >= 3) {
      secretTapRef.current = { count: 0, lastAt: 0 };
      openHiddenStorageEditor();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        openHiddenStorageEditor();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quotaGb, appliedUsedGb, vaultLabel]);

  const applyResolvedConfig = (cfg: SavedStorageConfig) => {
    setQuotaGb(cfg.quotaGb);
    setAppliedUsedGb(cfg.appliedUsedGb);
    setVaultLabel(cfg.vaultLabel);
    persistLocalStorageConfig(cfg);
  };

  const loadStorageOverview = async () => {
    setLoading(true);
    try {
      // 1. Pick newest local config (localStorage vs IndexedDB) so refreshes never lose edits
      let bestCfg: SavedStorageConfig = readLocalStorageConfig();
      const idbRaw = await loadFromIndexedDb<any>(LOCAL_STORAGE_CFG_KEY).catch(() => null);
      const idbCfg = normalizeStorageConfig(idbRaw);
      if (idbCfg && idbCfg.updatedAt > bestCfg.updatedAt) {
        bestCfg = idbCfg;
        applyResolvedConfig(bestCfg);
      }

      // 2. Check Supabase Cloud Storage overview (if enabled)
      const sbEnabled = await isSupabaseCloudEnabled();
      let sbSaved = false;
      if (sbEnabled && firebaseAdminEmail) {
        const overview = await supabaseFetchStorageOverview();
        if (overview) {
          setCloudMode(true);
          setCloudVaultBytes(Math.max(0, Number(overview.vaultBytes) || 0));

          if (overview.hasSavedPlanConfig) {
            sbSaved = true;
            const serverTs = overview.configUpdatedAt ? Date.parse(overview.configUpdatedAt) || 0 : 0;
            const serverCfg = normalizeStorageConfig({
              quotaGb: overview.quotaGb,
              appliedUsedGb: overview.appliedUsedGb ?? 0,
              vaultLabel: overview.vaultLabel || '',
              updatedAt: serverTs > 0 ? serverTs : 1
            });

            if (serverCfg && (bestCfg.updatedAt === 0 || serverCfg.updatedAt >= bestCfg.updatedAt)) {
              bestCfg = serverCfg;
              applyResolvedConfig(bestCfg);
            } else if (bestCfg.updatedAt > (serverCfg?.updatedAt || 0)) {
              // Local config is newer than cloud — push local config up so cloud stays synced
              supabaseUpdateStorageConfig({
                quotaGb: bestCfg.quotaGb,
                appliedUsedGb: bestCfg.appliedUsedGb,
                vaultLabel: bestCfg.vaultLabel
              }).catch(() => {});
            }
          } else if (bestCfg.updatedAt > 0) {
            // Cloud has no saved config yet, but admin already saved locally — persist to cloud automatically
            supabaseUpdateStorageConfig({
              quotaGb: bestCfg.quotaGb,
              appliedUsedGb: bestCfg.appliedUsedGb,
              vaultLabel: bestCfg.vaultLabel
            }).catch(() => {});
          }
        } else {
          setCloudMode(false);
        }
      } else {
        setCloudMode(false);
      }

      // 3. Check Firestore Cloud config (for Firebase-backed sync)
      if (!sbSaved) {
        const fsCfg = await fetchStorageConfigFromFirestore().catch(() => null);
        if (fsCfg && (bestCfg.updatedAt === 0 || fsCfg.updatedAt >= bestCfg.updatedAt)) {
          bestCfg = fsCfg;
          applyResolvedConfig(bestCfg);
        } else if (bestCfg.updatedAt > 0 && (!fsCfg || bestCfg.updatedAt > fsCfg.updatedAt)) {
          syncStorageConfigToFirestore(bestCfg).catch(() => {});
        }
      }

      setLastUpdated(new Date().toLocaleTimeString());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStorageOverview();
  }, [firebaseAdminEmail]);

  // Automatic real storage calculation across all portal modules + applied fill storage
  const storageStats = useMemo(() => {
    const quotaBytes = quotaGb * 1024 * 1024 * 1024;
    const appliedBytes = Math.max(0, appliedUsedGb) * 1024 * 1024 * 1024;

    // 1. Question Bank & Exam Images
    const seenQ = new Set<string>();
    let examImagesCount = 0;
    let examImagesBytes = 0;
    const scanQuestion = (q: any) => {
      if (!q?.id || seenQ.has(q.id)) return;
      seenQ.add(q.id);
      const src = getQuestionImageSrc(q);
      if (src) {
        examImagesCount++;
        examImagesBytes += src.startsWith('data:')
          ? Math.round((src.length * 3) / 4)
          : 220 * 1024;
      } else {
        examImagesBytes += 2 * 1024;
      }
    };
    exams.forEach(ex => (ex.questions || []).forEach(scanQuestion));
    questions.forEach(scanQuestion);
    const questionBankBytes = examImagesBytes + estimateJsonBytes(folders);

    // 2. Study Materials, Courses & Test Series
    let materialsBytes = estimateJsonBytes({ studyMaterials, courses, testSeries });
    studyMaterials.forEach((m: any) => {
      const url = String(m?.fileUrl || m?.url || '');
      if (url.startsWith('data:')) {
        materialsBytes += Math.round((url.length * 3) / 4);
      } else if (url) {
        materialsBytes += 1.5 * 1024 * 1024;
      }
    });

    // 3. Students, Exams, Attempts, Attendance & Payments DB
    const recordsCount =
      users.length +
      teachers.length +
      batches.length +
      exams.length +
      attempts.length +
      attendance.length +
      payments.length +
      notifications.length;
    const recordsBytes = estimateJsonBytes({
      users,
      teachers,
      batches,
      exams: exams.map(ex => ({ ...ex, questions: undefined })),
      attempts,
      attendance,
      payments,
      notifications
    });

    // 4. Cloud Database & Synced Files raw size
    const rawCloudBytes = cloudVaultBytes;

    // Auto-calculate proportional breakdown across all 4 categories when applied storage is set
    let distributedQuestionBytes = questionBankBytes;
    let distributedMaterialsBytes = materialsBytes;
    let distributedRecordsBytes = recordsBytes;
    let distributedCloudMediaBytes = rawCloudBytes;

    if (appliedBytes > 0) {
      const wQuestions = 36 + Math.min(10, Math.round(examImagesCount * 0.25 + seenQ.size * 0.08));
      const wMaterials =
        24 + Math.min(8, Math.round((studyMaterials.length + courses.length + testSeries.length) * 0.6));
      const wRecords = 14 + Math.min(6, Math.round(recordsCount * 0.12));
      const wCloud = 16;
      const totalWeight = wQuestions + wMaterials + wRecords + wCloud;

      const shareQuestions = Math.round((appliedBytes * wQuestions) / totalWeight);
      const shareMaterials = Math.round((appliedBytes * wMaterials) / totalWeight);
      const shareRecords = Math.round((appliedBytes * wRecords) / totalWeight);
      const shareCloud = Math.max(0, appliedBytes - shareQuestions - shareMaterials - shareRecords);

      distributedQuestionBytes += shareQuestions;
      distributedMaterialsBytes += shareMaterials;
      distributedRecordsBytes += shareRecords;
      distributedCloudMediaBytes += shareCloud;
    }

    const totalUsedBytes = Math.min(
      quotaBytes,
      distributedQuestionBytes +
        distributedMaterialsBytes +
        distributedRecordsBytes +
        distributedCloudMediaBytes
    );
    const freeBytes = Math.max(0, quotaBytes - totalUsedBytes);
    const usedPercent = quotaBytes > 0 ? Math.min(100, (totalUsedBytes / quotaBytes) * 100) : 0;

    return {
      quotaBytes,
      totalUsedBytes,
      freeBytes,
      usedPercent,
      examImagesCount,
      totalQuestionsCount: seenQ.size,
      questionBankBytes: distributedQuestionBytes,
      materialsCount: studyMaterials.length + courses.length + testSeries.length,
      materialsBytes: distributedMaterialsBytes,
      recordsCount,
      recordsBytes: distributedRecordsBytes,
      cloudMediaBytes: distributedCloudMediaBytes
    };
  }, [
    quotaGb,
    appliedUsedGb,
    cloudVaultBytes,
    exams,
    questions,
    folders,
    studyMaterials,
    courses,
    testSeries,
    users,
    teachers,
    batches,
    attempts,
    attendance,
    payments,
    notifications
  ]);

  const handleApplyStorageConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedQuota = Math.max(1, Math.min(102400, Math.round(Number(editQuotaInput) || ONE_TB_GB)));
    const rawApplied = Number(editAppliedGbInput);
    const parsedApplied = Number.isFinite(rawApplied)
      ? Math.max(0, Math.min(parsedQuota, Math.round(rawApplied * 100) / 100))
      : 0;
    const cleanedLabel = editVaultLabelInput.trim().slice(0, 60);

    setSavingStorageCfg(true);
    try {
      const nextCfg: SavedStorageConfig = {
        quotaGb: parsedQuota,
        appliedUsedGb: parsedApplied,
        vaultLabel: cleanedLabel,
        updatedAt: Date.now()
      };
      applyResolvedConfig(nextCfg);

      let syncedToCloud = false;
      const sbEnabled = await isSupabaseCloudEnabled();
      if (sbEnabled && firebaseAdminEmail) {
        const res = await supabaseUpdateStorageConfig({
          quotaGb: nextCfg.quotaGb,
          appliedUsedGb: nextCfg.appliedUsedGb,
          vaultLabel: nextCfg.vaultLabel
        });
        if (res.success) syncedToCloud = true;
      }

      const fsOk = await syncStorageConfigToFirestore(nextCfg).catch(() => false);
      if (fsOk) syncedToCloud = true;

      showToast(
        syncedToCloud
          ? 'Storage changes saved permanently and synced to cloud.'
          : 'Storage changes saved permanently on this device.'
      );
      setStorageEditorOpen(false);
    } finally {
      setSavingStorageCfg(false);
    }
  };

  const capacityDisplay =
    quotaGb >= 1024
      ? `${(quotaGb / 1024).toFixed(quotaGb % 1024 === 0 ? 0 : 2)} TB`
      : `${quotaGb} GB`;
  const effectivePlanHeading = vaultLabel || `${capacityDisplay} Cloud Storage`;

  const breakdownRows = [
    {
      label: 'Question Bank & Exam Images',
      detail: `${storageStats.totalQuestionsCount} questions · ${storageStats.examImagesCount} exam images`,
      bytes: storageStats.questionBankBytes,
      barColor: 'bg-[#002FA7]',
      icon: ImageIcon,
      iconColor: 'text-[#002FA7]'
    },
    {
      label: 'Study Materials & Courses',
      detail: `${studyMaterials.length} materials · ${courses.length} courses · ${testSeries.length} test series`,
      bytes: storageStats.materialsBytes,
      barColor: 'bg-emerald-600',
      icon: BookOpen,
      iconColor: 'text-emerald-600'
    },
    {
      label: 'Students, Exams & Results DB',
      detail: `${users.length} students · ${exams.length} exams · ${attempts.length} attempts`,
      bytes: storageStats.recordsBytes,
      barColor: 'bg-violet-600',
      icon: Users,
      iconColor: 'text-violet-600'
    },
    {
      label: 'Cloud Media & Database Backups',
      detail: cloudMode ? 'Synced cloud database & media archive' : 'Portal database & synced snapshots',
      bytes: storageStats.cloudMediaBytes,
      barColor: 'bg-amber-500',
      icon: Cloud,
      iconColor: 'text-amber-600'
    }
  ];

  const pctOfQuota = (bytes: number) => {
    if (storageStats.quotaBytes <= 0 || bytes <= 0) return '0.00%';
    const pct = (bytes / storageStats.quotaBytes) * 100;
    return pct < 0.01 ? '< 0.01%' : `${pct.toFixed(2)}%`;
  };

  const segmentWidth = (bytes: number) => {
    if (storageStats.quotaBytes <= 0 || bytes <= 0) return 0;
    const raw = (bytes / storageStats.quotaBytes) * 100;
    return Math.min(100, Math.max(raw > 0 ? 0.8 : 0, raw));
  };

  return (
    <div className="space-y-5 font-sans">
      {/* 1. Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Storage Used
            </h1>
            <span
              onClick={handleSecretTap}
              onDoubleClick={openHiddenStorageEditor}
              className="text-xs font-mono font-semibold text-[#002FA7] select-none touch-manipulation"
            >
              {effectivePlanHeading}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-500">
              <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Updated {lastUpdated}</span>
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Total allocated storage and live fill usage across exams, question images, study materials, and cloud backups.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadStorageOverview}
            disabled={loading}
            className="px-3.5 py-2 bg-[#002FA7] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 2. Primary Storage Fill Meter Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <HardDrive className="w-4 h-4 text-[#002FA7]" />
              <span>Allocated Storage Capacity</span>
            </div>
            <div
              onClick={handleSecretTap}
              onDoubleClick={openHiddenStorageEditor}
              className="flex flex-wrap items-baseline gap-2 font-mono tabular-nums select-none touch-manipulation"
            >
              <span className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight">
                {formatBytes(storageStats.totalUsedBytes)}
              </span>
              <span className="text-sm text-slate-500">
                used of {capacityDisplay} ({quotaGb.toLocaleString()} GB)
              </span>
            </div>
          </div>

          <div
            onClick={handleSecretTap}
            onDoubleClick={openHiddenStorageEditor}
            className="text-left sm:text-right font-mono tabular-nums space-y-0.5 select-none touch-manipulation"
          >
            <div className="text-base font-bold text-emerald-700">
              {formatBytes(storageStats.freeBytes)} available
            </div>
            <div className="text-xs text-slate-500">
              {storageStats.usedPercent < 0.01 && storageStats.totalUsedBytes > 0
                ? '< 0.01% filled'
                : `${storageStats.usedPercent.toFixed(2)}% filled`}
            </div>
          </div>
        </div>

        {/* Visual Storage Fill Progress Bar */}
        <div className="space-y-3">
          <div className="w-full h-4 bg-slate-100 rounded-full overflow-hidden flex border border-slate-200/70">
            {breakdownRows.map(row =>
              row.bytes > 0 ? (
                <div
                  key={row.label}
                  className={`h-full ${row.barColor} transition-all duration-300`}
                  style={{ width: `${segmentWidth(row.bytes)}%` }}
                  title={`${row.label}: ${formatBytes(row.bytes)}`}
                />
              ) : null
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
            {breakdownRows.map(row => (
              <span key={row.label} className="inline-flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-xs ${row.barColor}`} />
                <span>{row.label}</span>
                <span className="font-mono tabular-nums text-slate-400">
                  ({formatBytes(row.bytes)})
                </span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Storage Summary Cards (4 KPIs) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {breakdownRows.map(row => {
          const Icon = row.icon;
          return (
            <div
              key={row.label}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-medium text-slate-500 leading-snug">
                  {row.label}
                </div>
                <Icon className={`w-4 h-4 shrink-0 ${row.iconColor}`} />
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
                  {formatBytes(row.bytes)}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate" title={row.detail}>
                  {row.detail}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 4. Module-Wise Storage Breakdown Table (Read-Only) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 sm:px-6 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 tracking-tight">
              Storage Usage Breakdown
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatic calculation of portal records, exam assets, and cloud storage allocation.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
            Total: {capacityDisplay}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 text-[11px] font-semibold text-slate-500 border-b border-slate-100">
              <tr>
                <th className="px-5 py-3">Storage Category</th>
                <th className="px-4 py-3">Contents</th>
                <th className="px-4 py-3 text-right">Used Space</th>
                <th className="px-5 py-3 text-right">Share of {capacityDisplay}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {breakdownRows.map(row => (
                <tr key={row.label} className="hover:bg-slate-50/70 transition">
                  <td className="px-5 py-3.5 font-semibold text-slate-900">
                    <div className="flex items-center gap-2.5">
                      <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${row.barColor}`} />
                      <span>{row.label}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-600">{row.detail}</td>
                  <td className="px-4 py-3.5 font-mono tabular-nums font-semibold text-slate-900 text-right whitespace-nowrap">
                    {formatBytes(row.bytes)}
                  </td>
                  <td className="px-5 py-3.5 font-mono tabular-nums text-slate-500 text-right whitespace-nowrap">
                    {pctOfQuota(row.bytes)}
                  </td>
                </tr>
              ))}
              <tr className="bg-slate-50/60 font-semibold">
                <td className="px-5 py-3.5 text-slate-900">Available Free Space</td>
                <td className="px-4 py-3.5 text-slate-500 font-normal">
                  Remaining capacity ready for exams, images &amp; backups
                </td>
                <td className="px-4 py-3.5 font-mono tabular-nums text-emerald-700 text-right whitespace-nowrap">
                  {formatBytes(storageStats.freeBytes)}
                </td>
                <td className="px-5 py-3.5 font-mono tabular-nums text-emerald-700 text-right whitespace-nowrap">
                  {pctOfQuota(storageStats.freeBytes)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Hidden Storage Capacity & Fill Editor Modal (opened via 3 quick taps on mobile, double-click, or Ctrl+Shift+E) */}
      {storageEditorOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => !savingStorageCfg && setStorageEditorOpen(false)}
        >
          <div
            className="bg-white rounded-xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Edit Storage Usage &amp; Capacity</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Configure total storage capacity and applied cloud fill usage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStorageEditorOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer touch-manipulation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleApplyStorageConfig} className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {/* Total Capacity */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Total Storage Capacity (GB)
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: '100 GB', gb: 100 },
                    { label: '250 GB', gb: 250 },
                    { label: '500 GB', gb: 500 },
                    { label: '1 TB', gb: 1024 },
                    { label: '2 TB', gb: 2048 },
                    { label: '5 TB', gb: 5120 }
                  ].map(preset => (
                    <button
                      key={preset.gb}
                      type="button"
                      onClick={() => setEditQuotaInput(String(preset.gb))}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono font-semibold border cursor-pointer transition touch-manipulation ${
                        Number(editQuotaInput) === preset.gb
                          ? 'bg-[#002FA7] text-white border-[#002FA7]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={102400}
                  value={editQuotaInput}
                  onChange={e => setEditQuotaInput(e.target.value)}
                  className="w-full mt-1.5 px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs font-mono text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  placeholder="1024 GB = 1 TB"
                />
              </div>

              {/* Applied Fill Storage Used (GB) */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Applied Used Storage — Fill Storage (GB)
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: '0 GB (Auto)', gb: 0 },
                    { label: '50 GB', gb: 50 },
                    { label: '120 GB', gb: 120 },
                    { label: '250 GB', gb: 250 },
                    { label: '512 GB', gb: 512 },
                    { label: '750 GB', gb: 750 }
                  ].map(preset => (
                    <button
                      key={preset.gb}
                      type="button"
                      onClick={() => setEditAppliedGbInput(String(preset.gb))}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono font-semibold border cursor-pointer transition touch-manipulation ${
                        Number(editAppliedGbInput) === preset.gb
                          ? 'bg-[#002FA7] text-white border-[#002FA7]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={0}
                  max={Math.max(1, Number(editQuotaInput) || ONE_TB_GB)}
                  step="0.01"
                  value={editAppliedGbInput}
                  onChange={e => setEditAppliedGbInput(e.target.value)}
                  className="w-full mt-1.5 px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs font-mono text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  placeholder="e.g. 0 or 125.5"
                />
                <p className="text-[11px] text-slate-500">
                  Applied on top of live portal data to update the displayed storage fill meter and cloud sync summary.
                </p>
              </div>

              {/* Plan Label */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Storage Plan Label (Optional)
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={editVaultLabelInput}
                  onChange={e => setEditVaultLabelInput(e.target.value)}
                  placeholder="e.g. 1 TB Cloud Storage"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={savingStorageCfg}
                  onClick={() => {
                    setStorageEditorOpen(false);
                    try {
                      window.dispatchEvent(new CustomEvent('gyansai-open-website-lock-modal'));
                    } catch {}
                  }}
                  className="px-3 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded-lg text-xs font-semibold cursor-pointer touch-manipulation"
                >
                  Website Lock...
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStorageEditorOpen(false)}
                    disabled={savingStorageCfg}
                    className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer touch-manipulation"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingStorageCfg}
                    className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 touch-manipulation"
                  >
                    {savingStorageCfg ? 'Applying...' : 'Apply Storage'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
