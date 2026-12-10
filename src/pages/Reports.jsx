import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { Capacitor } from '@capacitor/core';
import AvatarDisplay from '../components/AvatarDisplay';
import ConfirmModal from '../components/ConfirmModal';
import LoadingIndicator from '../components/LoadingIndicator';
import Toast from '../components/Toast';
import { DEFAULT_AVATAR_BACKGROUND, DEFAULT_AVATAR_COLOR } from '../constants/avatarOptions';
import useRefreshSignal from '../hooks/useRefreshSignal';
import { actOnReport, fetchOpenReportCount, fetchReports } from '../services/AdminService';
import { triggerErrorHaptic, triggerLightHaptic, triggerSelectionHaptic, triggerSuccessHaptic } from '../utils/haptics';
import { confirmFor, doneMessage, outcomeLabel, reasonSummary, reporterSummary, reportActions, reportKind } from '../utils/reports';
import { buildProfilePath } from '../utils/urlHelpers';
import './Reports.css';

// The native header has its own back button.
const isNativeIOS = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';

const LONG_TEXT = 420;
const keyOf = (entry) => `${entry.targetType}:${entry.targetId}`;
const ago = (value) => formatDistanceToNow(new Date(value), { addSuffix: true });

// Reported dreams, comments and people, for admins only. The database turns
// everyone else away; this page just sends them back where they came from.
export default function Reports() {
  const navigate = useNavigate();
  const [closed, setClosed] = useState(false);
  const [entries, setEntries] = useState(null);
  const [waiting, setWaiting] = useState(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [toast, setToast] = useState('');
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const thisLoad = latestLoad.current;
    try {
      const [list, count] = await Promise.all([fetchReports({ closed }), fetchOpenReportCount()]);
      // Switching tabs quickly can bring the first tab's answer back last.
      if (thisLoad !== latestLoad.current) return;
      setEntries(list);
      setWaiting(count);
      setProblem('');
    } catch (error) {
      if (thisLoad !== latestLoad.current) return;
      // 42501: not an admin. PGRST202: this database has no reports page yet.
      setProblem(['42501', 'PGRST202'].includes(error?.code) ? 'not-admin' : 'failed');
    }
  }, [closed]);

  useEffect(() => { load(); }, [load]);
  useRefreshSignal(load);

  const showTab = (nextClosed) => {
    if (nextClosed === closed) return;
    void triggerSelectionHaptic();
    setEntries(null);
    setProblem('');
    setClosed(nextClosed);
  };

  const act = async (entry, action) => {
    setConfirm(null);
    setBusy(`${keyOf(entry)}:${action}`);
    try {
      await actOnReport(entry, action);
      void triggerSuccessHaptic();
      setToast(doneMessage(entry, action));
      await load();
    } catch {
      void triggerErrorHaptic();
      setToast("That didn't go through. Check your connection and try again.");
    } finally {
      setBusy('');
    }
  };

  const choose = (entry, action) => {
    const ask = confirmFor(entry, action);
    if (!ask) {
      act(entry, action);
      return;
    }
    void triggerLightHaptic();
    setConfirm({ ...ask, entry, action });
  };

  const toggleExpanded = (key) => setExpanded((prev) => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  if (problem === 'not-admin') return <Navigate to="/settings" replace />;

  const renderEntry = (entry) => {
    const key = keyOf(entry);
    const { person, snapshot = {}, reports = [] } = entry;
    const text = snapshot.content || '';
    const long = text.length > LONG_TEXT;
    const open = expanded.has(key);
    const dreamId = entry.targetType === 'dream' ? entry.targetId : snapshot.dreamId;
    const canOpenDream = entry.exists && !entry.takenDown && dreamId
      && (entry.targetType === 'comment' || (!person?.suspended && ['public', 'anonymous'].includes(entry.visibility)));

    return (
      <li key={key} className="report-entry">
        {person ? (
          <button type="button" className="report-person" onClick={() => navigate(buildProfilePath(person.username, person.id))}>
            <AvatarDisplay
              photoURL={person.photoURL || null}
              avatarIcon={person.avatarIcon}
              avatarBackground={person.avatarBackground || DEFAULT_AVATAR_BACKGROUND}
              avatarColor={person.avatarColor || DEFAULT_AVATAR_COLOR}
              className="report-avatar"
            />
            <span className="report-person-text">
              <span className="report-name">{person.displayName || 'Dreamer'}</span>
              <span className="report-handle">{person.username ? `@${person.username}` : ''}</span>
            </span>
            {person.suspended && <span className="report-flag">Suspended</span>}
          </button>
        ) : (
          <p className="report-handle">This person deleted their account.</p>
        )}

        <p className="report-why">
          <strong>{reasonSummary(reports)}</strong>
          {' '}from {reporterSummary(reports)}, {ago(entry.lastAt)}
        </p>

        <div className="report-copy">
          <p className="report-kind">
            {reportKind(entry)}
            {entry.targetType === 'dream' && entry.visibility === 'anonymous' ? ', posted anonymously' : ''}
            {entry.targetType === 'comment' && snapshot.title ? ` on "${snapshot.title}"` : ''}
          </p>
          {entry.targetType === 'dream' && snapshot.title && <p className="report-title">{snapshot.title}</p>}
          <p className="report-text">
            {text ? (long && !open ? `${text.slice(0, LONG_TEXT).trimEnd()}…` : text) : (entry.targetType === 'user' ? 'No bio.' : 'No text.')}
          </p>
          {long && (
            <button type="button" className="report-link" aria-expanded={open} onClick={() => toggleExpanded(key)}>
              {open ? 'Show less' : 'Show all of it'}
            </button>
          )}
          {canOpenDream && (
            <button type="button" className="report-link" onClick={() => navigate(`/dream/${dreamId}`)}>
              Open the dream
            </button>
          )}
        </div>

        {closed && <p className="report-outcome">{outcomeLabel(entry)}{entry.handledAt ? `, ${ago(entry.handledAt)}` : ''}</p>}
        {!closed && !entry.exists && entry.targetType !== 'user' && <p className="report-outcome">It has already been deleted.</p>}
        {!closed && entry.takenDown && <p className="report-outcome">You already took this down.</p>}

        <div className="report-actions">
          {reportActions(entry, closed).map(({ action, label, danger }) => (
            <button
              key={action}
              type="button"
              className={danger ? 'danger-btn' : 'secondary-btn'}
              disabled={Boolean(busy)}
              onClick={() => choose(entry, action)}
            >
              {busy === `${key}:${action}` ? 'Working…' : label}
            </button>
          ))}
        </div>
      </li>
    );
  };

  return (
    <div className="page-container stream-page reports-page">
      {!isNativeIOS && (
        <button type="button" className="page-back-btn" onClick={() => navigate('/settings')}>
          Settings
        </button>
      )}

      <div className="reports-header">
        <h1>Reports</h1>
        <p className="page-subtitle">The Terms promise an answer within 24 hours.</p>
      </div>

      <div className="tab-bar" role="tablist" aria-label="Reports">
        <button type="button" role="tab" aria-selected={!closed} className={`tab-bar-btn${closed ? '' : ' active'}`} onClick={() => showTab(false)}>
          Waiting{waiting === null ? '' : ` ${waiting}`}
        </button>
        <button type="button" role="tab" aria-selected={closed} className={`tab-bar-btn${closed ? ' active' : ''}`} onClick={() => showTab(true)}>
          Done
        </button>
      </div>

      {problem === 'failed' && (
        <div className="reports-empty">
          <p>Reports didn&apos;t load. Check your connection and try again.</p>
          <button type="button" className="secondary-btn" onClick={load}>Try again</button>
        </div>
      )}
      {!problem && entries === null && (
        <div className="reports-empty loading-slot"><LoadingIndicator label="Loading reports…" size="sm" /></div>
      )}
      {!problem && entries?.length === 0 && (
        <p className="reports-empty">{closed ? 'Reports you deal with show up here.' : 'Nothing is waiting.'}</p>
      )}
      {!problem && entries?.length > 0 && <ul className="reports-list">{entries.map(renderEntry)}</ul>}

      {confirm && (
        <ConfirmModal
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          danger
          onConfirm={() => act(confirm.entry, confirm.action)}
          onCancel={() => setConfirm(null)}
        />
      )}
      <Toast message={toast} onDismiss={() => setToast('')} />
    </div>
  );
}
