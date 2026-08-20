const DEFAULT_STORAGE_KEY = 'pdf-review-active-session-id-v1';

function shortHash(value) {
  return typeof value === 'string' && value.length >= 8 ? value.slice(0, 8) : 'inconnu';
}

function sessionStatusLabel(status) {
  return ({active: 'active', closed: 'fermée', archived: 'archivée'})[status] || status;
}

export function reviewSessionStaleReasons(session, currentInputs) {
  if (!session || !currentInputs) return [];
  const reasons = [];
  if (session.pdf.sha256 !== currentInputs.pdf.sha256 || session.pdf.pageCount !== currentInputs.pdf.pageCount) {
    reasons.push('Le PDF courant ne correspond plus à cette session.');
  }
  if (
    session.source.sourceMapSha256 !== currentInputs.source.sourceMapSha256
    || session.source.sourceMapVersion !== currentInputs.source.sourceMapVersion
  ) {
    reasons.push('La source map courante ne correspond plus à cette session.');
  }
  return reasons;
}

export function createReviewSessionsController(options) {
  const root = options.root;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch?.bind(globalThis);
  const storage = options.storage ?? globalThis.localStorage;
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const pageCount = Number(options.pageCount);
  const apiBase = options.apiBase ?? '/__review';
  if (!root) throw new Error('Review session controls require a root element.');
  if (typeof fetchImpl !== 'function') throw new Error('Review session controls require fetch.');
  if (!Number.isInteger(pageCount) || pageCount <= 0) throw new Error('Review session controls require a positive page count.');

  const elements = {
    select: root.querySelector('[data-review-session-select]'),
    createToggle: root.querySelector('[data-review-session-create-toggle]'),
    createForm: root.querySelector('[data-review-session-create-form]'),
    title: root.querySelector('[data-review-session-title]'),
    createCancel: root.querySelector('[data-review-session-create-cancel]'),
    action: root.querySelector('[data-review-session-action]'),
    refresh: root.querySelector('[data-review-session-refresh]'),
    details: root.querySelector('[data-review-session-details]'),
    warning: root.querySelector('[data-review-session-warning]'),
    status: root.querySelector('[data-review-session-status]'),
  };
  if (Object.values(elements).some((element) => !element)) {
    throw new Error('Review session controls are incomplete.');
  }

  let sessions = [];
  let counts = new Map();
  let currentInputs = null;
  let activeSessionId = null;
  let available = false;
  let loading = false;

  function selectedSession() {
    return sessions.find((session) => session.id === activeSessionId) ?? null;
  }

  function emitSelection() {
    const view = root.ownerDocument?.defaultView;
    if (view?.CustomEvent) {
      root.dispatchEvent(new view.CustomEvent('pdf-review-session-changed', {
        bubbles: true,
        detail: {session: selectedSession()},
      }));
    }
  }

  function rememberSelection() {
    try {
      if (activeSessionId) storage?.setItem(storageKey, activeSessionId);
      else storage?.removeItem(storageKey);
    } catch {
      // Session selection remains usable when browser storage is unavailable.
    }
  }

  function readRememberedSelection() {
    try {
      return storage?.getItem(storageKey) ?? null;
    } catch {
      return null;
    }
  }

  function setStatus(message, tone = '') {
    elements.status.textContent = message;
    elements.status.classList.toggle('danger', tone === 'danger');
    elements.status.classList.toggle('ok', tone === 'ok');
  }

  function setBusy(value) {
    loading = value;
    for (const element of [elements.select, elements.createToggle, elements.action, elements.refresh]) {
      element.disabled = value || !available;
    }
    elements.title.disabled = value;
  }

  async function request(path, init) {
    const response = await fetchImpl(`${apiBase}${path}`, init);
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // A non-JSON response is treated as an unavailable Review API.
    }
    if (!response.ok) {
      const error = new Error(payload?.error?.message || `Review API request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return payload?.data;
  }

  function render() {
    elements.select.replaceChildren();
    if (!sessions.length) {
      const option = root.ownerDocument.createElement('option');
      option.value = '';
      option.textContent = 'Aucune session';
      elements.select.append(option);
      elements.select.value = '';
    } else {
      for (const session of sessions) {
        const option = root.ownerDocument.createElement('option');
        option.value = session.id;
        option.textContent = `${session.title} · ${sessionStatusLabel(session.status)} · ${counts.get(session.id) ?? 0} annotation(s)`;
        elements.select.append(option);
      }
      elements.select.value = activeSessionId ?? '';
    }

    const session = selectedSession();
    if (!session) {
      elements.details.textContent = available
        ? 'Créez une session pour rattacher la revue au PDF et aux sources courantes.'
        : 'Le Review Core est indisponible. Annotation et Chat restent utilisables.';
      elements.warning.hidden = true;
      elements.warning.textContent = '';
      elements.action.hidden = true;
      return;
    }

    const count = counts.get(session.id) ?? 0;
    elements.details.textContent = [
      `${sessionStatusLabel(session.status)} · ${count} annotation(s)`,
      `PDF ${shortHash(session.pdf.sha256)} · ${session.pdf.pageCount} pages`,
      `source map v${session.source.sourceMapVersion} ${shortHash(session.source.sourceMapSha256)}`,
      `commit ${shortHash(session.source.gitCommit)}`,
    ].join(' · ');
    const reasons = reviewSessionStaleReasons(session, currentInputs);
    elements.warning.hidden = reasons.length === 0;
    elements.warning.textContent = reasons.join(' ');
    elements.action.hidden = session.status === 'archived';
    elements.action.textContent = session.status === 'closed' ? 'Reprendre' : 'Fermer';
    elements.action.dataset.action = session.status === 'closed' ? 'resume' : 'close';
    elements.action.disabled = loading || !available || session.status === 'archived';
  }

  async function load() {
    setStatus('Chargement des sessions…');
    available = true;
    setBusy(true);
    try {
      const [inputs, loadedSessions] = await Promise.all([
        request(`/inputs?pageCount=${encodeURIComponent(pageCount)}`),
        request('/sessions'),
      ]);
      currentInputs = inputs;
      sessions = [...loadedSessions].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
      const annotationLists = await Promise.all(sessions.map((session) =>
        request(`/sessions/${encodeURIComponent(session.id)}/annotations`)));
      counts = new Map(sessions.map((session, index) => [session.id, annotationLists[index].length]));
      const remembered = readRememberedSelection();
      const previous = activeSessionId;
      activeSessionId = sessions.some(({id}) => id === remembered)
        ? remembered
        : sessions.some(({id}) => id === previous)
          ? previous
          : sessions.find(({status}) => status === 'active')?.id ?? sessions[0]?.id ?? null;
      rememberSelection();
      available = true;
      setStatus(sessions.length ? 'Sessions synchronisées.' : 'Aucune session enregistrée.', 'ok');
      render();
      if (previous !== activeSessionId) emitSelection();
    } catch (error) {
      available = false;
      sessions = [];
      counts = new Map();
      currentInputs = null;
      activeSessionId = null;
      setStatus(error?.status === 404 || error?.status === 503
        ? 'Review Core indisponible — vos brouillons locaux sont conservés.'
        : 'Impossible de charger les sessions de revue.', 'danger');
      render();
    } finally {
      setBusy(false);
      render();
    }
  }

  async function create(title) {
    const normalizedTitle = String(title || '').trim();
    if (!normalizedTitle) return;
    setBusy(true);
    setStatus('Création de la session…');
    try {
      const outcome = await request('/sessions', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({title: normalizedTitle, pageCount}),
      });
      activeSessionId = outcome.record.id;
      rememberSelection();
      elements.title.value = '';
      elements.createForm.hidden = true;
      await load();
    } catch (error) {
      setStatus(error?.message || 'La session n’a pas pu être créée.', 'danger');
      setBusy(false);
      render();
    }
  }

  async function transition(action) {
    const session = selectedSession();
    if (!session || !['close', 'resume'].includes(action)) return;
    setBusy(true);
    setStatus(action === 'close' ? 'Fermeture de la session…' : 'Reprise de la session…');
    try {
      await request(`/sessions/${encodeURIComponent(session.id)}/actions`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({action}),
      });
      await load();
    } catch (error) {
      setStatus(error?.message || 'La session n’a pas pu être mise à jour.', 'danger');
      setBusy(false);
      render();
    }
  }

  elements.select.addEventListener('change', () => {
    activeSessionId = elements.select.value || null;
    rememberSelection();
    render();
    emitSelection();
  });
  elements.createToggle.addEventListener('click', () => {
    elements.createForm.hidden = false;
    elements.title.focus();
  });
  elements.createCancel.addEventListener('click', () => {
    elements.createForm.hidden = true;
    elements.title.value = '';
  });
  elements.createForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void create(elements.title.value);
  });
  elements.action.addEventListener('click', () => void transition(elements.action.dataset.action));
  elements.refresh.addEventListener('click', () => void load());

  render();
  return {
    load,
    create,
    transition,
    getActiveSession: selectedSession,
    getState: () => ({available, loading, activeSessionId, sessions: [...sessions], currentInputs}),
  };
}
