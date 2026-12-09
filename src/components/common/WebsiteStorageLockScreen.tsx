import React, { useState } from 'react';
import { HardDrive, Lock, KeyRound, Eye, EyeOff, AlertTriangle, CheckCircle2, Phone } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { InstituteLogo } from './InstituteLogo';
import { PortalLockState, unlockPortalWithKey } from '../../utils/portalLock';

interface WebsiteStorageLockScreenProps {
  lockState: PortalLockState;
  onUnlocked: () => void;
}

export const WebsiteStorageLockScreen: React.FC<WebsiteStorageLockScreenProps> = ({
  lockState,
  onUnlocked
}) => {
  const { settings, showToast } = usePortal();
  const [unlockKey, setUnlockKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockKey.trim() || verifying) return;
    setVerifying(true);
    setErrorMsg('');
    try {
      const res = await unlockPortalWithKey(unlockKey.trim());
      if (res.success) {
        setUnlockKey('');
        showToast('Renewal key verified! Website storage plan restored.');
        onUnlocked();
      } else {
        setErrorMsg(res.error || 'Invalid renewal unlock key.');
      }
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col justify-between px-3.5 py-6 sm:px-6 sm:py-8 font-sans">
      <div className="max-w-xl w-full mx-auto my-auto">
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          {/* Top Warning Strip */}
          <div className="bg-red-50 border-b border-red-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-red-800">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>Service Paused — Cloud Storage Quota Exceeded</span>
            </div>
            <span className="text-[11px] font-mono font-bold text-red-700 shrink-0">
              100% FULL
            </span>
          </div>

          <div className="p-4 sm:p-8 space-y-5 sm:space-y-6">
            {/* Institute Identity */}
            <div className="flex items-center gap-3">
              <InstituteLogo
                className="w-10 h-10 rounded-lg shrink-0"
                imgClassName="w-10 h-10 object-contain rounded-lg"
                fallbackType="grid"
              />
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {settings?.instituteName || 'Gyansai Maths IIT Center'}
                </div>
                <div className="text-[11px] font-mono text-slate-500 uppercase tracking-wider truncate">
                  Portal &amp; Cloud Storage Notice
                </div>
              </div>
            </div>

            {/* Headline & Explanation */}
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight leading-snug">
                {lockState.title}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {lockState.message}
              </p>
            </div>

            {/* 100% Full Storage Gauge */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                  <HardDrive className="w-4 h-4 text-red-600 shrink-0" />
                  <span>Allocated Storage Capacity</span>
                </span>
                <span className="font-mono tabular-nums font-bold text-red-700">
                  {lockState.storageUsedLabel || '1 TB of 1 TB Used (100% Full)'}
                </span>
              </div>
              <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                <div className="h-full w-full bg-red-600 rounded-full" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-slate-500">
                <span>0 B available</span>
                <span>Renewal required to resume access</span>
              </div>
            </div>

            {/* Support Contact Info */}
            {lockState.supportContact && (
              <div className="flex items-start gap-2.5 text-xs text-slate-600 bg-blue-50/60 border border-blue-100 rounded-lg px-3.5 sm:px-4 py-3">
                <Phone className="w-4 h-4 text-[#002FA7] shrink-0 mt-0.5" />
                <div className="min-w-0 break-words">
                  <span className="font-semibold text-slate-800">Renewal Support: </span>
                  <span>{lockState.supportContact}</span>
                </div>
              </div>
            )}

            {/* Renewal / API Unlock Key Form */}
            <form onSubmit={handleUnlockSubmit} className="pt-4 border-t border-slate-100 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <label className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#002FA7]" />
                  <span>Renewal Unlock Key</span>
                </label>
                <span className="text-[11px] text-slate-400 font-mono">
                  Authorized Restoration
                </span>
              </div>

              {errorMsg && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {errorMsg}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={unlockKey}
                    onChange={e => {
                      setUnlockKey(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="Enter renewal unlock key (e.g. SM-XXXX-XXXX-XXXX)"
                    autoComplete="off"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg text-base sm:text-xs font-mono text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(prev => !prev)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-700 cursor-pointer touch-manipulation"
                    aria-label={showKey ? 'Hide key' : 'Show key'}
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={verifying || !unlockKey.trim()}
                  className="w-full sm:w-auto px-5 py-2.5 bg-[#002FA7] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap disabled:opacity-50 touch-manipulation"
                >
                  {verifying ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 animate-pulse" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Unlock Website</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      <footer className="max-w-xl w-full mx-auto mt-6 text-center text-[11px] text-slate-400">
        Project made by <strong className="font-semibold text-slate-600">Salar Media</strong> · Developer:{' '}
        <strong className="font-semibold text-slate-600">Advait Padhye</strong>
      </footer>
    </div>
  );
};
