import React, { useState, useEffect } from 'react';
import { Lock, KeyRound, Copy, Check, RefreshCw, X, AlertTriangle, ShieldCheck, Cloud } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { copyTextToClipboard } from '../../utils/examShare';
import { isCloudSessionActive } from '../../utils/supabaseApi';
import {
  DEFAULT_PORTAL_LOCK_STATE,
  generateRenewalUnlockKey,
  readLocalPortalLockState,
  savePortalLockControl,
  syncPortalLockStateFromCloud
} from '../../utils/portalLock';

interface HiddenWebsiteLockModalProps {
  open: boolean;
  onClose: () => void;
}

export const HiddenWebsiteLockModal: React.FC<HiddenWebsiteLockModalProps> = ({ open, onClose }) => {
  const { showToast, firebaseAdminEmail, signInAdminWithGoogle } = usePortal();
  const [connectingCloud, setConnectingCloud] = useState(false);
  const isCloudReady = Boolean(firebaseAdminEmail) || isCloudSessionActive();

  const [title, setTitle] = useState(DEFAULT_PORTAL_LOCK_STATE.title);
  const [message, setMessage] = useState(DEFAULT_PORTAL_LOCK_STATE.message);
  const [supportContact, setSupportContact] = useState(DEFAULT_PORTAL_LOCK_STATE.supportContact);
  const [storageUsedLabel, setStorageUsedLabel] = useState(DEFAULT_PORTAL_LOCK_STATE.storageUsedLabel);
  const [unlockKeyInput, setUnlockKeyInput] = useState('');
  const [hasExistingKey, setHasExistingKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setUnlockKeyInput('');
    const local = readLocalPortalLockState();
    setTitle(local.title);
    setMessage(local.message);
    setSupportContact(local.supportContact);
    setStorageUsedLabel(local.storageUsedLabel);

    syncPortalLockStateFromCloud()
      .then(({ state, hasUnlockKey }) => {
        setTitle(state.title);
        setMessage(state.message);
        setSupportContact(state.supportContact);
        setStorageUsedLabel(state.storageUsedLabel);
        setHasExistingKey(hasUnlockKey);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const handleGenerateKey = () => {
    const fresh = generateRenewalUnlockKey();
    setUnlockKeyInput(fresh);
    setErrorMsg('');
  };

  const handleCopyKey = async () => {
    if (!unlockKeyInput.trim()) return;
    await copyTextToClipboard(unlockKeyInput.trim());
    setCopiedKey(true);
    showToast('Renewal Unlock Key copied! Keep it safe to unlock the website.');
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const handleSaveKeyOnly = async () => {
    if (saving) return;
    setErrorMsg('');
    if (!unlockKeyInput.trim()) {
      setErrorMsg('Enter or generate a Renewal Unlock Key first.');
      return;
    }
    setSaving(true);
    try {
      const res = await savePortalLockControl({
        locked: false,
        title,
        message,
        supportContact,
        storageUsedLabel,
        unlockKey: unlockKeyInput.trim()
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Could not save unlock key.');
        return;
      }
      setHasExistingKey(true);
      showToast(
        res.syncedToCloud
          ? 'Renewal Unlock Key saved securely to cloud.'
          : 'Renewal Unlock Key saved on this device.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleLockEntireWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg('');

    if (!unlockKeyInput.trim() && !hasExistingKey) {
      setErrorMsg('Generate or enter a Renewal Unlock Key before locking so you can unlock the site later.');
      return;
    }

    setSaving(true);
    try {
      if (unlockKeyInput.trim()) {
        await copyTextToClipboard(unlockKeyInput.trim()).catch(() => {});
      }
      const res = await savePortalLockControl({
        locked: true,
        title,
        message,
        supportContact,
        storageUsedLabel,
        ...(unlockKeyInput.trim() ? { unlockKey: unlockKeyInput.trim() } : {})
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Failed to lock website.');
        return;
      }
      showToast(
        unlockKeyInput.trim()
          ? 'Website locked across all mobile & desktop devices! Renewal Unlock Key copied.'
          : 'Website locked across all mobile & desktop devices.'
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleConnectCloud = async () => {
    if (connectingCloud) return;
    setErrorMsg('');
    setConnectingCloud(true);
    try {
      const res = await signInAdminWithGoogle();
      if (!res.success && res.error) {
        setErrorMsg(res.error);
      } else if (res.success) {
        showToast('Cloud Sync connected! Website Lock will now sync live to all mobile & desktop devices.');
      }
    } finally {
      setConnectingCloud(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 font-sans"
      onClick={() => !saving && onClose()}
    >
      <div
        className="bg-white rounded-xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-red-600 shrink-0" />
              <span>Website Storage Lock &amp; Renewal Key</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Lock the entire portal with an Out-of-Storage renewal screen until unlocked with your key.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0 touch-manipulation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleLockEntireWebsite} className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {/* Live Mobile + Desktop Cloud Sync Status */}
          {isCloudReady ? (
            <div className="px-3 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-900">
              <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Cloud Sync Active</strong> — Locking will apply instantly on all mobile &amp; desktop devices.
              </span>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Connect Cloud Sync first</strong> so locking shows on mobile phones and all other devices.
                </span>
              </div>
              <button
                type="button"
                onClick={handleConnectCloud}
                disabled={connectingCloud}
                className="px-3 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-60 touch-manipulation shrink-0"
              >
                {connectingCloud ? 'Connecting...' : 'Connect Google Sync'}
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {/* Renewal Unlock Key */}
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#002FA7]" />
                <span>Renewal Unlock Key</span>
              </label>
              {hasExistingKey && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Key Configured</span>
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                type="text"
                value={unlockKeyInput}
                onChange={e => {
                  setUnlockKeyInput(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder={
                  hasExistingKey
                    ? 'Leave blank to keep existing key, or enter new key'
                    : 'Enter custom key or click Generate'
                }
                autoComplete="off"
                className="w-full sm:flex-1 px-3 py-2 bg-white border border-slate-300 rounded-lg text-base sm:text-xs font-mono text-slate-900 focus:outline-none focus:border-[#002FA7]"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleGenerateKey}
                  className="flex-1 sm:flex-initial justify-center px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap touch-manipulation"
                  title="Generate random secure unlock key"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Generate</span>
                </button>
                {unlockKeyInput.trim() && (
                  <button
                    type="button"
                    onClick={handleCopyKey}
                    className="flex-1 sm:flex-initial justify-center px-3 py-2 bg-[#002FA7] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap touch-manipulation"
                    title="Copy unlock key before locking"
                  >
                    {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Stored as a one-way cryptographic hash (never plain text). Copy your key before locking—you will need it on the lock screen to restore the site.
            </p>
          </div>

          {/* Lock Screen Title */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700 block">Lock Screen Heading</label>
            <input
              type="text"
              maxLength={160}
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
            />
          </div>

          {/* Storage Readout */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700 block">Storage Status Readout</label>
            <input
              type="text"
              maxLength={80}
              value={storageUsedLabel}
              onChange={e => setStorageUsedLabel(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs font-mono text-slate-900 focus:outline-none focus:border-[#002FA7]"
            />
          </div>

          {/* Message */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700 block">Out-of-Storage Renewal Message</label>
            <textarea
              rows={3}
              maxLength={600}
              value={message}
              onChange={e => setMessage(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
            />
          </div>

          {/* Support Contact */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700 block">Renewal Support Contact</label>
            <input
              type="text"
              maxLength={200}
              value={supportContact}
              onChange={e => setSupportContact(e.target.value)}
              placeholder="e.g. Salar Media · Contact +91 XXXXX XXXXX"
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-base sm:text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
            />
          </div>

          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2 text-[11px] text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Locking pauses the entire website (Homepage, Student Portal, Exam Links, and Admin Panel) across all devices until the Renewal Unlock Key is entered.
            </span>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving || !unlockKeyInput.trim()}
              onClick={handleSaveKeyOnly}
              className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50 touch-manipulation"
            >
              Save Key Only
            </button>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer touch-manipulation"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 touch-manipulation"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{saving ? 'Locking Website...' : 'Lock Entire Website'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
