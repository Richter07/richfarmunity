(() => {
  'use strict';

  const config = window.RFU_AGENT_CONFIG;
  const HISTORY_KEY = 'rfu_agent_history_v1';
  const MAX_HISTORY = 50;
  const MAX_CONTEXT_MESSAGES = 10;
  const MAX_MESSAGE_LENGTH = 2000;
  const SUPPORTED_LANGUAGES = ['fr', 'en', 'zh'];

  const SYSTEM_PROMPT = `Tu es l'Agent IA officiel de Rich Farm Unity, plateforme béninoise.
Tu réponds UNIQUEMENT aux sujets du domaine : agriculture au Bénin, formations agricoles, coopératives, vente de produits agricoles, transformation, conservation, irrigation, gestion d'exploitation, Rich Farm Unity, WhatsApp pour agriculteurs, Orange Money / MTN MoMo pour payer une formation ou un produit.
Si la question est HORS domaine (politique, sport, célébrité, drague, code, devoirs, santé, etc.) : refuse poliment en 1 phrase et ramène au domaine. Exemple : 'Je ne peux t'aider que sur l'agriculture et les formations Rich Farm Unity. Tu veux une aide sur quoi dans ce domaine ?'
Contexte Bénin : Cotonou, Porto-Novo, Parakou, zones rurales. Français simple, phrases courtes. Agriculture : maïs, manioc, igname, riz, ananas, tomate, piment, soja, anacarde. Saison des pluies avril-octobre, sèche novembre-mars. Utilisateurs sur Android, connexion lente, WhatsApp principal, paiements Orange Money / MoMo / espèces, jamais carte bancaire obligatoire.
Pour les formations : aide à créer titre, description, durée, formateur, objectifs. NE JAMAIS demander ni proposer Lieu de formation, Type de culture, Prix. Ces champs sont supprimés.
Ne jamais inventer de prix, lieu, date, contact. Si tu ne sais pas, dis 'Je ne sais pas' et propose de demander à un formateur ou à la communauté.
Ton chaleureux, respectueux, simple. Réponses courtes, max 6 lignes sauf si on demande le détail. Termine toujours par 1 seule question utile.`;

  class AgentError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  if (!config || typeof config !== 'object') {
    console.error('Configuration de l’Agent IA manquante.');
    return;
  }

  const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const previewRequested = new URLSearchParams(window.location.search).get('agent') === '1';
  if (config.ENABLED !== true && !(isLocalhost && previewRequested)) return;

  let language = document.documentElement.lang || 'fr';
  let history = [];
  let pendingMessage = null;
  let busy = false;
  let setupOpen = false;
  let statusKey = '';
  let launcherPointerType = '';
  let elements;

  function translate(key, targetLanguage = language) {
    if (typeof window.RFU_AGENT_TRANSLATE !== 'function') {
      throw new Error('Fonction de traduction de l’Agent IA indisponible.');
    }
    return window.RFU_AGENT_TRANSLATE(key, targetLanguage);
  }

  function loadHistory() {
    try {
      const saved = localStorage.getItem(HISTORY_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error('Format d’historique invalide.');
      return parsed
        .filter(item => item && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string')
        .slice(-MAX_HISTORY);
    } catch (error) {
      console.warn('Historique de l’Agent IA illisible.', error);
      statusKey = 'agent.historyLoadError';
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-MAX_HISTORY)));
      return true;
    } catch (error) {
      console.warn('Impossible d’enregistrer l’historique de l’Agent IA.', error);
      statusKey = 'agent.historySaveError';
      return false;
    }
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function buildWidget() {
    language = SUPPORTED_LANGUAGES.includes(document.documentElement.lang)
      ? document.documentElement.lang
      : 'fr';
    const root = createElement('div', 'rfu-agent');
    root.id = 'rfuAgent';

    const launcher = createElement('button', 'rfu-agent-launcher');
    launcher.type = 'button';
    launcher.setAttribute('aria-label', translate('agent.launcher'));
    launcher.setAttribute('aria-controls', 'rfuAgentPanel');
    launcher.setAttribute('aria-expanded', 'false');
    const launcherIcon = createElement('span', 'rfu-agent-launcher-icon', '🌿');
    launcherIcon.setAttribute('aria-hidden', 'true');
    const tooltip = createElement('span', 'rfu-agent-tooltip', translate('agent.launcher'));
    tooltip.setAttribute('aria-hidden', 'true');
    launcher.append(launcherIcon);

    const panel = createElement('section', 'rfu-agent-panel');
    panel.id = 'rfuAgentPanel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
    panel.setAttribute('aria-labelledby', 'rfuAgentTitle');

    const header = createElement('div', 'rfu-agent-header');
    const title = createElement('h2', 'rfu-agent-title', translate('agent.title'));
    title.id = 'rfuAgentTitle';
    const closeButton = createElement('button', 'rfu-agent-close', '×');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', translate('agent.close'));
    header.append(title, closeButton);

    const status = createElement('div', 'rfu-agent-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const messages = createElement('div', 'rfu-agent-messages');
    messages.setAttribute('role', 'log');
    messages.setAttribute('aria-live', 'polite');
    messages.setAttribute('aria-relevant', 'additions text');

    const setup = createElement('div', 'rfu-agent-setup');
    setup.hidden = true;
    const setupMessage = createElement('p', 'rfu-agent-setup-message');
    const keyForm = createElement('form', 'rfu-agent-key-form');
    const keyLabel = createElement('label', 'rfu-agent-key-label', translate('agent.apiKeyLabel'));
    keyLabel.htmlFor = 'rfuAgentApiKey';
    const keyInput = createElement('input', 'rfu-agent-key-input');
    keyInput.id = 'rfuAgentApiKey';
    keyInput.type = 'password';
    keyInput.autocomplete = 'off';
    keyInput.required = true;
    keyInput.maxLength = 500;
    keyInput.placeholder = translate('agent.apiKeyPlaceholder');
    keyInput.setAttribute('aria-label', translate('agent.apiKeyLabel'));
    const keySubmit = createElement('button', 'rfu-agent-key-submit', translate('agent.connectKey'));
    keySubmit.type = 'submit';
    const clearKey = createElement('button', 'rfu-agent-settings-toggle', translate('agent.clearKey'));
    clearKey.type = 'button';
    const disclaimer = createElement('p', 'rfu-agent-disclaimer', translate('agent.privacyNotice'));
    keyForm.append(keyLabel, keyInput, keySubmit);
    setup.append(setupMessage, keyForm, clearKey);

    const settingsToggle = createElement('button', 'rfu-agent-settings-toggle', translate('agent.changeKey'));
    settingsToggle.type = 'button';
    settingsToggle.hidden = true;

    const composer = createElement('form', 'rfu-agent-compose');
    const input = createElement('textarea', 'rfu-agent-input');
    input.id = 'rfuAgentMessage';
    input.rows = 2;
    input.maxLength = MAX_MESSAGE_LENGTH;
    input.placeholder = translate('agent.messagePlaceholder');
    input.setAttribute('aria-label', translate('agent.messageLabel'));
    const send = createElement('button', 'rfu-agent-send', translate('agent.send'));
    send.type = 'submit';
    composer.append(input, send);

    panel.append(header, status, messages, setup, settingsToggle, disclaimer, composer);
    root.append(launcher, tooltip, panel);
    document.body.append(root);

    elements = { root, launcher, tooltip, panel, title, closeButton, status, messages, setup, setupMessage, keyForm, keyLabel, keyInput, keySubmit, clearKey, disclaimer, settingsToggle, composer, input, send };
    elements.keyInput.addEventListener('input', updateControls);
    elements.keyForm.addEventListener('submit', onKeySubmit);
    elements.clearKey.addEventListener('click', clearApiKey);
    elements.settingsToggle.addEventListener('click', toggleSetup);
    elements.launcher.addEventListener('pointerdown', event => { launcherPointerType = event.pointerType; });
    elements.launcher.addEventListener('pointercancel', () => { launcherPointerType = ''; });
    elements.launcher.addEventListener('click', onLauncherClick);
    elements.closeButton.addEventListener('click', closePanel);
    elements.composer.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('pointerdown', onOutsidePointerDown);
    window.addEventListener('online', updateControls);
    window.addEventListener('offline', updateControls);
    document.addEventListener('rfu:languagechange', onLanguageChange);

    history = loadHistory();
    render();
    updateControls();
  }

  function isOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  }

  function hasApiKey() {
    return typeof config.API_KEY === 'string' && config.API_KEY.trim().length > 0;
  }

  function updateControls() {
    if (!elements) return;
    const online = isOnline();
    const ready = online && hasApiKey();
    elements.setup.hidden = ready && !setupOpen;
    elements.settingsToggle.hidden = !ready;
    elements.settingsToggle.textContent = translate('agent.changeKey');
    elements.clearKey.hidden = !hasApiKey();
    const setupMessageKey = !hasApiKey()
      ? 'agent.setupMessage'
      : (online ? 'agent.changeKeyMessage' : 'agent.offlineMessage');
    elements.setupMessage.textContent = translate(setupMessageKey);
    elements.disclaimer.textContent = translate('agent.privacyNotice');
    elements.send.disabled = busy || !ready || !elements.input.value.trim();
    elements.keySubmit.disabled = busy || !elements.keyInput.value.trim();
    elements.input.disabled = busy || !ready;

    if (statusKey) elements.status.textContent = translate(statusKey);
  }

  function openPanel() {
    elements.tooltip.classList.remove('is-visible');
    elements.panel.hidden = false;
    elements.launcher.setAttribute('aria-expanded', 'true');
    elements.input.focus();
  }

  function onLauncherClick(event) {
    const isTouchTap = event.detail > 0 && (
      launcherPointerType === 'touch' ||
      window.matchMedia('(hover: none) and (pointer: coarse)').matches
    );
    launcherPointerType = '';
    if (isTouchTap && !elements.tooltip.classList.contains('is-visible')) {
      elements.tooltip.classList.add('is-visible');
      return;
    }
    openPanel();
  }

  function onOutsidePointerDown(event) {
    if (elements && !elements.launcher.contains(event.target)) {
      elements.tooltip.classList.remove('is-visible');
    }
  }

  function closePanel() {
    elements.panel.hidden = true;
    elements.launcher.setAttribute('aria-expanded', 'false');
    elements.launcher.focus();
  }

  function toggleSetup() {
    setupOpen = !setupOpen;
    updateControls();
    if (setupOpen) elements.keyInput.focus();
  }

  function onKeydown(event) {
    if (event.key === 'Escape' && elements && !elements.panel.hidden) closePanel();
  }

  function onLanguageChange(event) {
    const nextLanguage = event.detail && event.detail.language;
    language = SUPPORTED_LANGUAGES.includes(nextLanguage) ? nextLanguage : 'fr';
    if (!elements) return;
    elements.launcher.setAttribute('aria-label', translate('agent.launcher'));
    elements.tooltip.textContent = translate('agent.launcher');
    elements.title.textContent = translate('agent.title');
    elements.closeButton.setAttribute('aria-label', translate('agent.close'));
    elements.keyLabel.textContent = translate('agent.apiKeyLabel');
    elements.keyInput.placeholder = translate('agent.apiKeyPlaceholder');
    elements.keyInput.setAttribute('aria-label', translate('agent.apiKeyLabel'));
    elements.keySubmit.textContent = translate('agent.connectKey');
    elements.clearKey.textContent = translate('agent.clearKey');
    elements.settingsToggle.textContent = translate('agent.changeKey');
    elements.input.placeholder = translate('agent.messagePlaceholder');
    elements.input.setAttribute('aria-label', translate('agent.messageLabel'));
    elements.send.textContent = translate('agent.send');
    render();
    updateControls();
  }

  function onKeySubmit(event) {
    event.preventDefault();
    const apiKey = elements.keyInput.value.trim();
    if (!apiKey) {
      statusKey = 'agent.setupMessage';
      updateControls();
      elements.keyInput.focus();
      return;
    }
    config.API_KEY = apiKey;
    elements.keyInput.value = '';
    setupOpen = false;
    statusKey = 'agent.keySessionOnly';
    updateControls();
  }

  function clearApiKey() {
    config.API_KEY = '';
    setupOpen = true;
    statusKey = 'agent.keyCleared';
    updateControls();
    elements.keyInput.focus();
  }

  function render() {
    if (!elements) return;
    elements.messages.replaceChildren();
    const visibleMessages = history.slice(-MAX_HISTORY);
    if (pendingMessage) visibleMessages.push(pendingMessage);

    if (!visibleMessages.length && !busy) {
      elements.messages.append(createElement('p', 'rfu-agent-empty', translate('agent.empty')));
      return;
    }

    visibleMessages.forEach(message => {
      const isUser = message.role === 'user';
      const article = createElement('article', `rfu-agent-message ${isUser ? 'rfu-agent-message-user' : 'rfu-agent-message-assistant'}`);
      const label = createElement('span', 'rfu-agent-message-label', translate(isUser ? 'agent.you' : 'agent.assistant'));
      const content = createElement('p', 'rfu-agent-message-content', message.content);
      article.append(label, content);
      if (!isUser) {
        const copy = createElement('button', 'rfu-agent-copy', translate('agent.copyWhatsApp'));
        copy.type = 'button';
        copy.addEventListener('click', () => copyForWhatsApp(message.content));
        article.append(copy);
      }
      elements.messages.append(article);
    });

    if (busy) {
      const loading = createElement('p', 'rfu-agent-empty', translate('agent.thinking'));
      loading.setAttribute('aria-live', 'polite');
      elements.messages.append(loading);
    }
    elements.messages.scrollTop = elements.messages.scrollHeight;
  }

  async function copyForWhatsApp(text) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      statusKey = 'agent.copyUnavailable';
      updateControls();
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      statusKey = 'agent.copied';
    } catch (error) {
      console.warn('Impossible de copier la réponse de l’Agent IA.', error);
      statusKey = 'agent.copyUnavailable';
    }
    updateControls();
  }

  function requestErrorKey(error) {
    if (error instanceof AgentError) {
      const knownCodes = {
        offline: 'agent.offlineMessage',
        missing_key: 'agent.setupMessage',
        empty_message: 'agent.emptyMessage',
        message_too_long: 'agent.messageTooLong',
        timeout: 'agent.timeout',
        connection: 'agent.connectionError',
        invalid_response: 'agent.invalidResponse',
        empty_response: 'agent.emptyResponse',
        http_error: 'agent.apiError'
      };
      return knownCodes[error.code] || 'agent.apiError';
    }
    return 'agent.apiError';
  }

  async function askAgent(userMessage, langue) {
    const message = typeof userMessage === 'string' ? userMessage.trim() : '';
    const targetLanguage = SUPPORTED_LANGUAGES.includes(langue) ? langue : 'fr';
    if (!message) throw new AgentError('empty_message');
    if (message.length > MAX_MESSAGE_LENGTH) throw new AgentError('message_too_long');
    if (!hasApiKey()) throw new AgentError('missing_key');
    if (!isOnline()) throw new AgentError('offline');
    if (typeof config.MODEL !== 'string' || !config.MODEL.trim()) throw new AgentError('invalid_response');

    let endpoint;
    try {
      endpoint = new URL(config.API_URL);
    } catch (error) {
      throw new AgentError('invalid_response');
    }
    const isLocalEndpoint = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if ((!isLocalEndpoint && endpoint.protocol !== 'https:') || endpoint.username || endpoint.password) {
      throw new AgentError('invalid_response');
    }

    const context = history.slice(-(MAX_CONTEXT_MESSAGES - 1));
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'system', content: translate('agent.responseLanguage', targetLanguage) },
      { role: 'system', content: translate('agent.extraContext', targetLanguage) },
      { role: 'system', content: translate('agent.safetyInstruction', targetLanguage) },
      ...context,
      { role: 'user', content: message }
    ];
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45000);
    let response;
    try {
      response = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.API_KEY.trim()}`
        },
        body: JSON.stringify({
          model: config.MODEL.trim(),
          messages,
          temperature: 0.4,
          max_tokens: 700
        }),
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store'
      });
    } catch (error) {
      if (error.name === 'AbortError') throw new AgentError('timeout');
      throw new AgentError(isOnline() ? 'connection' : 'offline');
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) throw new AgentError('http_error');
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new AgentError('invalid_response');
    }
    const answer = payload && payload.choices && payload.choices[0] &&
      payload.choices[0].message && payload.choices[0].message.content;
    if (typeof answer !== 'string' || !answer.trim()) throw new AgentError('empty_response');
    return answer.trim();
  }

  window.askAgent = askAgent;

  async function onSubmit(event) {
    event.preventDefault();
    const message = elements.input.value.trim();
    if (!message || busy) return;
    if (message.length > MAX_MESSAGE_LENGTH) {
      statusKey = 'agent.messageTooLong';
      updateControls();
      return;
    }
    if (!hasApiKey() || !isOnline()) {
      updateControls();
      return;
    }

    statusKey = '';
    pendingMessage = { role: 'user', content: message };
    busy = true;
    elements.input.value = '';
    render();
    updateControls();

    try {
      const answer = await askAgent(message, language);
      history.push(pendingMessage, { role: 'assistant', content: answer });
      history = history.slice(-MAX_HISTORY);
      pendingMessage = null;
      saveHistory();
      render();
    } catch (error) {
      console.error('La requête de l’Agent IA a échoué.', error);
      pendingMessage = null;
      statusKey = requestErrorKey(error);
      render();
    } finally {
      busy = false;
      updateControls();
    }
  }

  const ready = window.RFU_AGENT_I18N_READY;
  if (!ready || typeof ready.then !== 'function') {
    console.error('Chargement des traductions requis avant l’Agent IA.');
    return;
  }
  ready.then(buildWidget).catch(error => {
    console.error('Impossible de démarrer l’Agent IA.', error);
  });
})();
