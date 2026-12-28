const editor = document.querySelector('#editor');
const titleInput = document.querySelector('#documentTitle');
const documentList = document.querySelector('#documentList');
const toast = document.querySelector('#toast');
const saveState = document.querySelector('#saveState');
const dictationStatus = document.querySelector('#dictationStatus');
const voiceSelect = document.querySelector('#voiceSelect');
const ttsModelSelect = document.querySelector('#ttsModelSelect');
const kokoroVoiceSelect = document.querySelector('#kokoroVoiceSelect');
const readAloudButton = document.querySelector('#readAloudButton');
const stopReadingButton = document.querySelector('#stopReadingButton');
const storageKey = 'plume-local-documents-v1';
const ttsModelStorageKey = 'plume-tts-model-v1';
const systemVoicePrefix = 'local-system:';
const suggestedVoiceText = 'Bonjour et bienvenue. Je vais vous lire ce texte d’une voix claire et naturelle. Prenons le temps de bien articuler chaque mot, sans nous presser. Aujourd’hui, le ciel est calme et lumineux.';
const savedTtsModel = localStorage.getItem(ttsModelStorageKey);
const supportedTtsModels = ['pocket', 'qwen', 'chatterbox-turbo', 'chatterbox-nano', 'kokoro'];
ttsModelSelect.value = supportedTtsModels.includes(savedTtsModel) ? savedTtsModel : 'pocket';
if (savedTtsModel === 'gemini') localStorage.setItem(ttsModelStorageKey, 'pocket');
let documents = [];
let voiceProfiles = [];
let systemVoices = [];
let voiceSelectionInitialized = false;
let lastLocalVoiceId = '';
let activeId = null;
let saveTimer = null;
let toastTimer = null;
let selectedSaveFormat = 'plumelocal';
const savedFileHandles = new Map();
let whisperReady = false;
let aiReady = false;
let chatterboxReady = false;
let kokoroReady = false;
let recorder = null;
let microphoneStream = null;
let insertionRange = null;
let dictationActive = false;
let dictationTimer = null;
let nextAudioSegment = 0;
let nextTranscriptSegment = 0;
let pendingTranscriptions = 0;
let dictationFinalizing = false;
let transcriptSegments = new Map();
let transcriptPieces = [];
let pendingDictationSpan = null;
let pendingDictationSpace = null;
let voiceRecorder = null;
let voiceStream = null;
let voiceChunks = [];
let voiceSampleBlob = null;
let voicePreviewUrl = null;
let voiceRecordingTimer = null;
let voiceRecordingStartedAt = 0;
let speakingAudio = null;
let speakingUrl = null;
let speechRequest = null;
let systemSpeechActive = false;

function makeId() {
  return window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
}

function cleanTitle(value) {
  return value.trim() || 'Sans titre';
}

function readDocuments() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(saved) ? saved.filter(item => item && item.id && typeof item.content === 'string') : [];
  } catch {
    return [];
  }
}

function writeDocuments() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(documents));
    saveState.textContent = 'Enregistré sur cet appareil';
  } catch {
    saveState.textContent = 'Stockage local indisponible';
    showToast('Le navigateur ne peut pas enregistrer davantage de documents.', true);
  }
}

function currentDocument() {
  return documents.find(item => item.id === activeId);
}

function saveCurrentDocument() {
  const item = currentDocument();
  if (!item) return;
  item.title = cleanTitle(titleInput.value);
  item.content = editor.innerHTML;
  item.updatedAt = Date.now();
  writeDocuments();
  updateDocumentDetails();
  renderDocumentList();
}

function setDocumentOpen(isOpen) {
  titleInput.disabled = !isOpen;
  editor.contentEditable = String(isOpen);
  document.querySelectorAll('#saveButton, #saveMenuToggle, #exportButton, #closeDocumentButton, #printButton, #improveButton, #improveSelectionButton, #translationLanguageSelect, #translateButton, #translateSelectionButton, #dictateButton, .toolbar select, .toolbar button')
    .forEach(button => { button.disabled = !isOpen; });
  updateVoiceActions();
}

async function saveToDisk(format = selectedSaveFormat) {
  if (!currentDocument()) {
    showToast('Ouvrez ou créez un document avant de l’enregistrer.', true);
    return false;
  }
  saveCurrentDocument();
  selectedSaveFormat = format;
  const title = cleanTitle(titleInput.value);
  const baseName = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '') || 'Sans titre';
  const isWord = format === 'docx';
  const extension = isWord ? '.docx' : '.plumelocal';
  let blob;
  if (isWord) {
    saveState.textContent = 'Création du document Word…';
    try {
      const response = await fetch('/api/export/docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, content: editor.innerHTML })
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Échec de la création du document Word.');
      }
      blob = await response.blob();
    } catch (error) {
      saveState.textContent = 'Enregistré sur cet appareil';
      showToast(error.message, true);
      return false;
    }
  } else {
    const data = { format: 'PlumeLocal', version: 1, title, content: editor.innerHTML, savedAt: new Date().toISOString() };
    blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/vnd.plumelocal+json' });
  }

  try {
    if (window.showSaveFilePicker) {
      let handle = savedFileHandles.get(format);
      if (!handle) {
        const mime = isWord
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/vnd.plumelocal+json';
        handle = await window.showSaveFilePicker({
          suggestedName: baseName + extension,
          types: [{ description: isWord ? 'Document Microsoft Word' : 'Document Plume', accept: { [mime]: [extension] } }]
        });
      }
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      savedFileHandles.set(format, handle);
      saveState.textContent = 'Enregistré sur le disque';
      showToast('Enregistré : ' + baseName + extension);
    } else {
      downloadBlob(blob, baseName + extension);
      saveState.textContent = 'Téléchargement prêt';
      showToast('Fichier prêt : ' + baseName + extension);
    }
    return true;
  } catch (error) {
    if (error.name === 'AbortError') return false;
    saveState.textContent = 'Enregistré sur cet appareil';
    showToast('Échec de l’enregistrement sur le disque : ' + error.message, true);
    return false;
  }
}

function toggleSaveMenu(force) {
  const menu = document.querySelector('#saveMenu');
  const isOpen = force === undefined ? menu.hidden : force;
  menu.hidden = !isOpen;
  document.querySelector('#saveMenuToggle').setAttribute('aria-expanded', String(isOpen));
}

function scheduleSave() {
  saveState.textContent = 'Enregistrement…';
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveCurrentDocument, 350);
}

function renderDocumentList() {
  documentList.replaceChildren();
  [...documents].sort((a, b) => b.updatedAt - a.updatedAt).forEach(item => {
    const entry = document.createElement('div');
    entry.className = 'document-entry' + (item.id === activeId ? ' active' : '');
    const glyph = document.createElement('span');
    glyph.className = 'document-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = '▤';
    const copy = document.createElement('span');
    copy.className = 'document-entry-copy';
    const name = document.createElement('span');
    name.className = 'document-entry-title';
    name.textContent = cleanTitle(item.title);
    const date = document.createElement('span');
    date.className = 'document-entry-date';
    date.textContent = new Date(item.updatedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    copy.append(name, date);
    const openButton = document.createElement('button');
    openButton.className = 'document-open-button';
    openButton.type = 'button';
    openButton.setAttribute('aria-current', item.id === activeId ? 'page' : 'false');
    openButton.append(glyph, copy);
    openButton.addEventListener('click', () => openDocument(item.id));
    const deleteButton = document.createElement('button');
    deleteButton.className = 'document-delete-button';
    deleteButton.type = 'button';
    deleteButton.textContent = '×';
    deleteButton.title = 'Supprimer « ' + cleanTitle(item.title) + ' »';
    deleteButton.setAttribute('aria-label', 'Supprimer le document « ' + cleanTitle(item.title) + ' »');
    deleteButton.addEventListener('click', () => deleteDocument(item.id));
    entry.append(openButton, deleteButton);
    documentList.append(entry);
  });
}

function deleteDocument(id) {
  const item = documents.find(entry => entry.id === id);
  if (!item) return;
  const title = cleanTitle(id === activeId ? titleInput.value : item.title);
  if (!window.confirm('Supprimer définitivement le document « ' + title + ' » de cet ordinateur ?')) return;

  if (id === activeId) {
    window.clearTimeout(saveTimer);
    stopSpeech();
  }
  documents = documents.filter(entry => entry.id !== id);
  writeDocuments();

  if (id === activeId) {
    activeId = null;
    const nextDocument = [...documents].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (nextDocument) {
      openDocument(nextDocument.id);
      return;
    }
    clearOpenDocumentView();
  }
  renderDocumentList();
}

function openDocument(id) {
  if (id === activeId) {
    closeDocumentsPanel();
    return;
  }
  stopSpeech();
  saveCurrentDocument();
  const item = documents.find(entry => entry.id === id);
  if (!item) return;
  activeId = id;
  titleInput.value = cleanTitle(item.title);
  editor.innerHTML = item.content || '<p><br></p>';
  setDocumentOpen(true);
  updateDocumentDetails();
  renderDocumentList();
  closeDocumentsPanel();
}

function createDocument(title = 'Sans titre', content = '<p><br></p>') {
  stopSpeech();
  saveCurrentDocument();
  const item = { id: makeId(), title: cleanTitle(title), content, updatedAt: Date.now() };
  documents.push(item);
  activeId = item.id;
  titleInput.value = item.title;
  editor.innerHTML = content;
  setDocumentOpen(true);
  updateDocumentDetails();
  writeDocuments();
  renderDocumentList();
  closeDocumentsPanel();
  editor.focus();
}

function closeDocumentsPanel() {
  const panel = document.querySelector('#documentPanel');
  panel.classList.remove('is-open');
  const toggle = document.querySelector('#documentPanelToggle');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.textContent = 'Documents';
}

function clearOpenDocumentView() {
  activeId = null;
  titleInput.value = '';
  titleInput.placeholder = 'Sans titre';
  editor.innerHTML = '<p><br></p>';
  setDocumentOpen(false);
  saveState.textContent = 'Aucun document ouvert';
  updateDocumentDetails();
  renderDocumentList();
}

function closeCurrentDocument() {
  if (!currentDocument()) return;
  if (!window.confirm('Fermer le document en cours ? Il restera dans votre espace et pourra être rouvert.')) return;
  stopSpeech();
  window.clearTimeout(saveTimer);
  saveCurrentDocument();
  clearOpenDocumentView();
}

async function quitPlume() {
  try {
    const response = await fetch('/api/quit', { method: 'POST' });
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Impossible de quitter Plume.');
    }
    document.body.innerHTML = '<main class="quit-screen"><h1>Plume est fermé</h1><p>Vous pouvez fermer cet onglet.</p></main>';
    window.close();
  } catch (error) {
    showToast(error.message, true);
  }
}

function updateDocumentDetails() {
  const title = cleanTitle(titleInput.value);
  document.querySelector('#breadcrumbTitle').textContent = title;
  const text = editor.innerText || '';
  const words = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
  document.querySelector('#wordCount').textContent = words.length + (words.length === 1 ? ' mot' : ' mots');
  document.querySelector('#readingTime').textContent = Math.max(1, Math.ceil(words.length / 220)) + ' min de lecture';
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle('is-error', isError);
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3300);
}

async function getStatus() {
  const connection = document.querySelector('#connectionStatus');
  const connectionText = document.querySelector('#connectionText');
  const modelIndicator = document.querySelector('#modelIndicator');
  try {
    const response = await fetch('/api/status');
    const status = await response.json();
    aiReady = status.ollama_online && status.model_ready;
    whisperReady = status.whisper_ready;
    chatterboxReady = status.chatterbox_tts_ready;
    kokoroReady = status.kokoro_tts_ready;
    const selectedTtsReady = ttsModelSelect.value === 'kokoro'
      ? kokoroReady
      : ttsModelSelect.value.startsWith('chatterbox-')
        ? chatterboxReady
        : ttsModelSelect.value === 'qwen' ? status.qwen_tts_ready : status.pocket_tts_ready;
    const playbackStatus = document.querySelector('#voicePlaybackStatus');
    if (!selectedTtsReady) {
      playbackStatus.textContent = ttsModelSelect.value === 'kokoro'
        ? 'Lancez InstallerKokoro.bat pour installer Kokoro dans son environnement isolé.'
        : ttsModelSelect.value.startsWith('chatterbox-')
          ? 'Lancez InstallerChatterbox.bat pour installer Chatterbox dans son environnement isolé.'
          : 'Lancez InstallerPlume.bat pour installer les moteurs vocaux locaux.';
    } else if (ttsModelSelect.value === 'kokoro') {
      playbackStatus.textContent = 'Kokoro utilise des voix prédéfinies en français et dans d’autres langues. Choisissez la voix adaptée au texte.';
    } else if (ttsModelSelect.value.startsWith('chatterbox-')) {
      playbackStatus.textContent = 'Chatterbox est conçu pour lire l’anglais. Utilisez un échantillon vocal de plus de 5 secondes.';
    } else if (playbackStatus.textContent.startsWith('Lancez InstallerPlume.bat') ||
      playbackStatus.textContent.startsWith('Lancez InstallerChatterbox.bat') ||
      playbackStatus.textContent.startsWith('Lancez InstallerKokoro.bat') ||
      playbackStatus.textContent.startsWith('Kokoro utilise des voix prédéfinies') ||
      playbackStatus.textContent.startsWith('Chatterbox est conçu')) {
      playbackStatus.textContent = 'Choisissez une voix enregistrée ou une voix locale rapide.';
    }
    updateVoiceActions();
    document.querySelector('#modelName').textContent = status.model.replace(':', ' · ').replace(/(^|[- ])([a-z])/g, (match, gap, letter) => gap + letter.toUpperCase());
    document.querySelector('#modelDetail').textContent = aiReady ? 'Modèle local prêt' : status.ollama_online ? 'Modèle à installer dans Ollama' : 'Ollama non démarré';
    modelIndicator.classList.toggle('is-ready', aiReady);
    modelIndicator.classList.toggle('is-warning', !aiReady);
    connection.classList.toggle('is-ready', aiReady && whisperReady);
    connection.classList.toggle('is-warning', !aiReady || !whisperReady);
    connectionText.textContent = aiReady ? (whisperReady ? 'IA locales prêtes' : 'IA texte prête · Whisper à installer') : (status.ollama_online ? 'Modèle Ollama introuvable' : 'Ollama non démarré');
    dictationStatus.textContent = whisperReady ? 'Dictée française, traitée sur cet ordinateur' : 'Whisper à installer pour activer la dictée locale';
  } catch {
    connection.classList.add('is-warning');
    connectionText.textContent = 'Serveur local inaccessible';
    dictationStatus.textContent = 'Serveur local inaccessible';
  }
}

async function improveText(useSelection) {
  const selection = window.getSelection();
  const range = useSelection && selection && !selection.isCollapsed && editor.contains(selection.anchorNode)
    ? selection.getRangeAt(0).cloneRange()
    : null;
  if (useSelection && !range) {
    showToast('Sélectionnez d’abord un passage dans le document.', true);
    return;
  }
  const source = range ? range.toString() : editor.innerText.trim();
  if (!source) {
    showToast('Le document est vide.', true);
    return;
  }
  const button = document.querySelector(useSelection ? '#improveSelectionButton' : '#improveButton');
  const originalMarkup = button.innerHTML;
  button.disabled = true;
  button.textContent = 'Révision locale en cours…';
  try {
    const response = await fetch('/api/improve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: source,
        tone: document.querySelector('#toneSelect').value,
        goal: document.querySelector('#goalSelect').value,
        instructions: document.querySelector('#instructions').value
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'La révision a échoué.');
    if (range) insertTextAtRange(range, result.text);
    else editor.innerHTML = textToHtml(result.text);
    scheduleSave();
    showToast('Texte révisé avec le modèle local.');
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
    button.innerHTML = originalMarkup;
  }
}

async function translateText(useSelection) {
  const selection = window.getSelection();
  const range = useSelection && selection && !selection.isCollapsed && editor.contains(selection.anchorNode)
    ? selection.getRangeAt(0).cloneRange()
    : null;
  if (useSelection && !range) {
    showToast('Sélectionnez d’abord un passage dans le document.', true);
    return;
  }
  const source = range ? range.toString() : editor.innerText.trim();
  if (!source) {
    showToast('Le document est vide.', true);
    return;
  }
  const documentId = activeId;
  const originalContent = editor.innerHTML;
  const button = document.querySelector(useSelection ? '#translateSelectionButton' : '#translateButton');
  const originalMarkup = button.innerHTML;
  button.disabled = true;
  button.textContent = 'Traduction locale en cours…';
  try {
    const response = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: source,
        language: document.querySelector('#translationLanguageSelect').value
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'La traduction a échoué.');
    if (activeId !== documentId || editor.innerHTML !== originalContent) {
      throw new Error('Le document a changé pendant la traduction. Le résultat n’a pas été appliqué.');
    }
    if (range) insertTextAtRange(range, result.text);
    else editor.innerHTML = textToHtml(result.text);
    scheduleSave();
    showToast('Texte traduit avec le modèle local.');
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
    button.innerHTML = originalMarkup;
  }
}

function textToHtml(text) {
  return text.split(/\n{2,}/).map(paragraph => '<p>' + escapeHtml(paragraph).replace(/\n/g, '<br>') + '</p>').join('') || '<p><br></p>';
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function insertTextAtRange(range, text) {
  let targetRange = range;
  const container = targetRange.commonAncestorContainer;
  if (!editor.contains(container.nodeType === Node.ELEMENT_NODE ? container : container.parentNode)) {
    targetRange = document.createRange();
    targetRange.selectNodeContents(editor);
    targetRange.collapse(false);
  }
  targetRange.deleteContents();
  const fragment = document.createDocumentFragment();
  const lines = text.split('\n');
  let lastNode = null;
  lines.forEach((line, index) => {
    if (index) {
      lastNode = document.createElement('br');
      fragment.append(lastNode);
    }
    if (line) {
      lastNode = document.createTextNode(line);
      fragment.append(lastNode);
    }
  });
  if (!lastNode) {
    lastNode = document.createTextNode('');
    fragment.append(lastNode);
  }
  targetRange.insertNode(fragment);
  const selection = window.getSelection();
  const caret = document.createRange();
  caret.setStartAfter(lastNode);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  editor.focus();
}

function exportText() {
  saveCurrentDocument();
  const title = cleanTitle(titleInput.value);
  const blob = new Blob([title + '\n\n' + editor.innerText], { type: 'text/plain;charset=utf-8' });
  downloadBlob(blob, title + '.txt');
  showToast('Document téléchargé en .txt.');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function openFile(file) {
  if (!file) return;
  const title = file.name.replace(/\.(plumelocal|docx|txt|md|html?)$/i, '') || 'Sans titre';
  let content;
  if (/\.plumelocal$/i.test(file.name)) {
    const source = await file.text();
    const saved = JSON.parse(source);
    if (saved.format !== 'PlumeLocal' || typeof saved.content !== 'string') {
      throw new Error('Ce fichier Plume est invalide.');
    }
    createDocument(cleanTitle(saved.title || title), sanitizeDocumentHtml(saved.content));
    showToast('Document Plume ouvert.');
    return;
  } else if (/\.docx$/i.test(file.name)) {
    const formData = new FormData();
    formData.append('file', file, file.name);
    const response = await fetch('/api/import/docx', { method: 'POST', body: formData });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Impossible d’ouvrir ce document Word.');
    if (typeof result.content !== 'string') throw new Error('Le document Word ne contient aucun texte lisible.');
    content = sanitizeDocumentHtml(result.content);
  } else if (/\.html?$/i.test(file.name)) {
    const source = await file.text();
    const parsed = new DOMParser().parseFromString(source, 'text/html');
    content = textToHtml(parsed.body.innerText || parsed.body.textContent || '');
  } else {
    const source = await file.text();
    content = textToHtml(source.replace(/^\uFEFF/, ''));
  }
  createDocument(title, content);
  showToast(/\.docx$/i.test(file.name) ? 'Document Word ouvert depuis cet appareil.' : 'Document ouvert depuis cet appareil.');
}

function sanitizeDocumentHtml(source) {
  const parsed = new DOMParser().parseFromString(source, 'text/html');
  parsed.querySelectorAll('script,style,iframe,object,embed,link,meta,form,img,video,audio,source').forEach(node => node.remove());
  parsed.body.querySelectorAll('*').forEach(node => {
    [...node.attributes].forEach(attribute => {
      if (/^on/i.test(attribute.name) || attribute.name === 'srcdoc') {
        node.removeAttribute(attribute.name);
      }
      if (attribute.name === 'style') {
        const alignment = attribute.value.match(/^\s*text-align\s*:\s*(left|center|right|justify)\s*;?\s*$/i);
        if (alignment) node.setAttribute('style', 'text-align: ' + alignment[1].toLowerCase());
        else node.removeAttribute('style');
      }
      if (['href', 'src'].includes(attribute.name) && /^\s*(javascript|vbscript|data):/i.test(attribute.value)) {
        node.removeAttribute(attribute.name);
      }
    });
  });
  return parsed.body.innerHTML || '<p><br></p>';
}

function selectedRange() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.anchorNode || !editor.contains(selection.anchorNode)) return null;
  return selection.getRangeAt(0).cloneRange();
}

function placeCaretAtEnd() {
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return range;
}

async function startDictation() {
  if (!window.MediaRecorder || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('L’enregistrement audio n’est pas disponible dans ce navigateur.', true);
    return;
  }
  dictationActive = true;
  try {
    insertionRange = selectedRange() || placeCaretAtEnd();
    microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!dictationActive) {
      microphoneStream.getTracks().forEach(track => track.stop());
      microphoneStream = null;
      return;
    }
    nextAudioSegment = 0;
    nextTranscriptSegment = 0;
    pendingTranscriptions = 0;
    dictationFinalizing = false;
    transcriptSegments = new Map();
    transcriptPieces = [];
    const insertion = insertPendingDictation(insertionRange, '');
    pendingDictationSpan = insertion.span;
    pendingDictationSpace = insertion.trailingSpace;
    startAudioSegment();
    const button = document.querySelector('#dictateButton');
    button.classList.add('is-recording');
    button.setAttribute('aria-pressed', 'true');
    document.querySelector('#dictateLabel').textContent = 'Terminer';
    dictationStatus.textContent = 'Enregistrement en cours · transcription toutes les 5 s';
  } catch (error) {
    dictationActive = false;
    if (microphoneStream) microphoneStream.getTracks().forEach(track => track.stop());
    microphoneStream = null;
    const button = document.querySelector('#dictateButton');
    button.classList.remove('is-recording');
    button.setAttribute('aria-pressed', 'false');
    document.querySelector('#dictateLabel').textContent = 'Dicter';
    showToast('Microphone indisponible : ' + error.message, true);
  }
}

function stopDictation() {
  dictationActive = false;
  window.clearTimeout(dictationTimer);
  dictationTimer = null;
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  else {
    if (microphoneStream) microphoneStream.getTracks().forEach(track => track.stop());
    microphoneStream = null;
    finalizeDictationIfReady();
  }
  const button = document.querySelector('#dictateButton');
  button.classList.remove('is-recording');
  button.setAttribute('aria-pressed', 'false');
  button.disabled = true;
  document.querySelector('#dictateLabel').textContent = 'Dicter';
  dictationStatus.textContent = 'Transcription du dernier segment…';
}

function startAudioSegment() {
  if (!dictationActive || !microphoneStream) return;
  const segmentNumber = nextAudioSegment++;
  const chunks = [];
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  const segmentRecorder = new MediaRecorder(microphoneStream, mimeType ? { mimeType } : undefined);
  recorder = segmentRecorder;
  segmentRecorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  segmentRecorder.onstop = () => {
    if (recorder === segmentRecorder) recorder = null;
    const audio = new Blob(chunks, { type: segmentRecorder.mimeType || 'audio/webm' });
    if (audio.size) transcribeAudioSegment(audio, segmentNumber);
    if (dictationActive) {
      startAudioSegment();
    } else {
      if (microphoneStream) microphoneStream.getTracks().forEach(track => track.stop());
      microphoneStream = null;
      finalizeDictationIfReady();
    }
  };
  segmentRecorder.start();
  dictationTimer = window.setTimeout(() => {
    if (dictationActive && recorder === segmentRecorder && segmentRecorder.state === 'recording') {
      segmentRecorder.stop();
    }
  }, 5000);
}

async function transcribeAudioSegment(audio, segmentNumber) {
  pendingTranscriptions++;
  try {
    const form = new FormData();
    const extension = audio.type.includes('mp4') ? 'mp4' : 'webm';
    form.append('audio', audio, 'recording.' + extension);
    const response = await fetch('/api/transcribe', { method: 'POST', body: form });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'La transcription a échoué.');
    transcriptSegments.set(segmentNumber, result.text || '');
    flushTranscriptSegments();
  } catch (error) {
    transcriptSegments.set(segmentNumber, '');
    flushTranscriptSegments();
    showToast(error.message, true);
  } finally {
    pendingTranscriptions--;
    finalizeDictationIfReady();
  }
}

function flushTranscriptSegments() {
  let changed = false;
  while (transcriptSegments.has(nextTranscriptSegment)) {
    const text = transcriptSegments.get(nextTranscriptSegment).trim();
    if (text && pendingDictationSpan && pendingDictationSpan.isConnected) {
      if (transcriptPieces.length) pendingDictationSpan.append(document.createTextNode(' '));
      pendingDictationSpan.append(document.createTextNode(text));
      transcriptPieces.push(text);
      changed = true;
    }
    transcriptSegments.delete(nextTranscriptSegment++);
  }
  if (changed) {
    updateDocumentDetails();
    scheduleSave();
    dictationStatus.textContent = dictationActive
      ? 'Transcription mise à jour · ' + transcriptPieces.length + ' segment(s)'
      : 'Transcription insérée.';
  }
}

function finalizeDictationIfReady() {
  if (dictationActive || recorder || pendingTranscriptions || dictationFinalizing) return;
  dictationFinalizing = true;
  const button = document.querySelector('#dictateButton');
  button.disabled = false;
  if (microphoneStream) microphoneStream.getTracks().forEach(track => track.stop());
  microphoneStream = null;
  window.clearTimeout(dictationTimer);
  dictationTimer = null;
  const text = transcriptPieces.join(' ').trim();
  if (!text) {
    if (pendingDictationSpan) pendingDictationSpan.remove();
    if (pendingDictationSpace) pendingDictationSpace.remove();
    dictationStatus.textContent = 'Aucune parole détectée.';
  } else {
    updateDocumentDetails();
    scheduleSave();
    dictationStatus.textContent = 'Transcription terminée.';
    if (document.querySelector('#smartDictation').checked && pendingDictationSpan && pendingDictationSpan.isConnected && pendingDictationSpan.textContent === text) {
      polishDictationInBackground(text, pendingDictationSpan);
    }
  }
  recorder = null;
  insertionRange = null;
  pendingDictationSpan = null;
  pendingDictationSpace = null;
}

async function polishDictationInBackground(text, pendingText) {
  await getStatus();
  if (!aiReady) return;
  dictationStatus.textContent = 'Retouche intelligente en arrière-plan…';
  try {
    const polishResponse = await fetch('/api/improve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        tone: 'Clair et naturel',
        goal: 'Transcription intelligente : ponctuer et corriger la transcription sans changer le sens ni ajouter d’information',
        instructions: 'Garde tous les éléments prononcés. Corrige seulement les hésitations inutiles, la ponctuation et les erreurs manifestes de transcription.'
      })
    });
    const polished = await polishResponse.json();
    if (!polishResponse.ok) throw new Error(polished.error || 'Retouche indisponible.');
    if (polished.text && pendingText.isConnected && pendingText.textContent === text) {
      pendingText.replaceWith(document.createTextNode(polished.text));
      scheduleSave();
      dictationStatus.textContent = 'Dictée transcrite et retouchée localement.';
    } else {
      dictationStatus.textContent = 'La dictée a été modifiée; retouche non appliquée.';
    }
  } catch {
    dictationStatus.textContent = 'Transcription insérée; retouche IA indisponible.';
    showToast('Transcription conservée; retouche IA indisponible.', true);
  }
}

function insertPendingDictation(range, text) {
  let targetRange = range;
  if (!editor.innerText.trim()) {
    editor.innerHTML = '<p></p>';
    targetRange = document.createRange();
    targetRange.selectNodeContents(editor.firstElementChild);
    targetRange.collapse(false);
  } else {
    const container = targetRange.commonAncestorContainer;
    if (!editor.contains(container.nodeType === Node.ELEMENT_NODE ? container : container.parentNode)) {
      targetRange = document.createRange();
      targetRange.selectNodeContents(editor);
      targetRange.collapse(false);
    }
  }
  targetRange.deleteContents();
  const pendingText = document.createElement('span');
  pendingText.textContent = text;
  const trailingSpace = document.createTextNode(' ');
  const fragment = document.createDocumentFragment();
  fragment.append(pendingText, trailingSpace);
  targetRange.insertNode(fragment);
  const selection = window.getSelection();
  const caret = document.createRange();
  caret.setStartAfter(trailingSpace);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  editor.focus();
  return { span: pendingText, trailingSpace };
}

function updateVoiceActions() {
  const selectedProfile = selectedVoiceProfile();
  const hasSystemVoice = systemVoices.some(voice => systemVoiceValue(voice) === voiceSelect.value);
  const usesKokoro = ttsModelSelect.value === 'kokoro';
  const chatterboxUnavailable = !hasSystemVoice && ttsModelSelect.value.startsWith('chatterbox-') && !chatterboxReady;
  document.querySelector('#recordedVoiceLabel').hidden = usesKokoro;
  voiceSelect.hidden = usesKokoro;
  document.querySelector('#kokoroVoiceLabel').hidden = !usesKokoro;
  kokoroVoiceSelect.hidden = !usesKokoro;
  readAloudButton.disabled = !currentDocument() ||
    (usesKokoro ? !kokoroReady || !kokoroVoiceSelect.value : !(selectedProfile || hasSystemVoice) || chatterboxUnavailable) ||
    Boolean(speechRequest || speakingAudio);
  stopReadingButton.disabled = !speechRequest && !speakingAudio;
  const deleteButton = document.querySelector('#deleteVoiceButton');
  deleteButton.disabled = usesKokoro || !selectedProfile;
  deleteButton.textContent = 'Supprimer cette voix';
}

function selectedVoiceProfile() {
  return voiceProfiles.find(voice => voice.id === voiceSelect.value) || null;
}

function systemVoiceValue(voice) {
  return systemVoicePrefix + [voice.voiceURI, voice.name, voice.lang].join('|');
}

function renderVoiceOptions(selectedId = voiceSelect.value) {
  voiceSelect.replaceChildren();
  if (voiceProfiles.length) {
    const recordedGroup = document.createElement('optgroup');
    recordedGroup.label = 'Voix enregistrées';
    voiceProfiles.forEach(voice => {
      const option = document.createElement('option');
      option.value = voice.id;
      option.textContent = voice.name;
      recordedGroup.append(option);
    });
    voiceSelect.append(recordedGroup);
  }
  if (systemVoices.length) {
    const systemGroup = document.createElement('optgroup');
    systemGroup.label = 'Voix locales de Windows · rapides';
    systemVoices.forEach(voice => {
      const option = document.createElement('option');
      option.value = systemVoiceValue(voice);
      option.textContent = voice.name + ' · ' + voice.lang;
      systemGroup.append(option);
    });
    voiceSelect.append(systemGroup);
  }
  const availableIds = Array.from(voiceSelect.options, option => option.value);
  if (!availableIds.includes(selectedId)) {
    selectedId = voiceProfiles[0]?.id || (systemVoices[0] && systemVoiceValue(systemVoices[0])) || '';
  }
  if (!availableIds.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Aucune voix locale disponible';
    voiceSelect.append(option);
  }
  voiceSelect.value = selectedId;
  const playbackStatus = document.querySelector('#voicePlaybackStatus');
  if (!voiceProfiles.length && !systemVoices.length) {
    playbackStatus.textContent = 'Aucune voix française locale détectée. Ajoutez-en une dans les paramètres vocaux de Windows.';
  } else if (playbackStatus.textContent.startsWith('Aucune voix française locale détectée.')) {
    playbackStatus.textContent = 'Choisissez une voix enregistrée ou une voix locale rapide.';
  }
  updateVoiceActions();
}

function refreshSystemVoices() {
  systemVoices = 'speechSynthesis' in window
    ? window.speechSynthesis.getVoices().filter(voice => voice.localService && /^fr(?:[-_]|$)/i.test(voice.lang))
    : [];
  renderVoiceOptions();
}

async function loadVoiceProfiles() {
  const response = await fetch('/api/voices');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Impossible de charger les voix enregistrées.');
  if (!Array.isArray(result.voices)) throw new Error('Réponse invalide lors du chargement des voix.');
  const selectedId = voiceSelectionInitialized
    ? voiceSelect.value
    : lastLocalVoiceId;
  voiceProfiles = result.voices;
  voiceSelectionInitialized = true;
  renderVoiceOptions(selectedId);
}

function updateVoiceSaveButton() {
  document.querySelector('#saveVoiceButton').disabled = !(
    voiceSampleBlob &&
    document.querySelector('#voiceName').value.trim() &&
    document.querySelector('#voiceSampleText').value.trim() &&
    document.querySelector('#voiceConsent').checked
  );
}

function clearVoicePreview() {
  const preview = document.querySelector('#voiceSamplePreview');
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
  preview.hidden = true;
  if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
  voicePreviewUrl = null;
}

async function recordingToWav(blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const sourceSamples = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
      const channelData = decoded.getChannelData(channel);
      for (let index = 0; index < decoded.length; index++) sourceSamples[index] += channelData[index] / decoded.numberOfChannels;
    }
    let squaredTotal = 0;
    let peak = 0;
    let clippedSamples = 0;
    for (const sample of sourceSamples) {
      const amplitude = Math.abs(sample);
      squaredTotal += sample * sample;
      peak = Math.max(peak, amplitude);
      if (amplitude >= 0.995) clippedSamples++;
    }
    const rms = Math.sqrt(squaredTotal / sourceSamples.length);
    if (rms < 0.004 || peak < 0.02) {
      throw new Error('L’échantillon est presque silencieux. Vérifiez le microphone et parlez plus près.');
    }
    if (clippedSamples / sourceSamples.length > 0.01) {
      throw new Error('Le son est saturé. Baissez le volume du microphone et réenregistrez.');
    }
    const outputSampleRate = 24000;
    const samples = new Float32Array(Math.round(decoded.duration * outputSampleRate));
    for (let index = 0; index < samples.length; index++) {
      const sourceIndex = index * decoded.sampleRate / outputSampleRate;
      const lowerIndex = Math.floor(sourceIndex);
      const upperIndex = Math.min(lowerIndex + 1, sourceSamples.length - 1);
      const fraction = sourceIndex - lowerIndex;
      samples[index] = sourceSamples[lowerIndex] * (1 - fraction) + sourceSamples[upperIndex] * fraction;
    }
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeText = (offset, text) => {
      for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
    };
    writeText(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, outputSampleRate, true);
    view.setUint32(28, outputSampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let index = 0; index < samples.length; index++) {
      const sample = Math.max(-1, Math.min(1, samples[index]));
      view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
  } finally {
    await context.close();
  }
}

async function startVoiceRecording() {
  if (!window.MediaRecorder || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.AudioContext) {
    showToast('L’enregistrement audio n’est pas disponible dans ce navigateur.', true);
    return;
  }
  const recordButton = document.querySelector('#recordVoiceButton');
  const status = document.querySelector('#voiceRecordStatus');
  try {
    clearVoicePreview();
    voiceSampleBlob = null;
    updateVoiceSaveButton();
    voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!document.querySelector('#voiceDialog').open) {
      voiceStream.getTracks().forEach(track => track.stop());
      voiceStream = null;
      return;
    }
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    voiceRecorder = new MediaRecorder(voiceStream, mimeType ? { mimeType } : {});
    voiceChunks = [];
    voiceRecordingStartedAt = Date.now();
    voiceRecorder.addEventListener('dataavailable', event => {
      if (event.data.size) voiceChunks.push(event.data);
    });
    voiceRecorder.addEventListener('stop', async () => {
      const duration = Date.now() - voiceRecordingStartedAt;
      const recording = new Blob(voiceChunks, { type: voiceRecorder.mimeType || 'audio/webm' });
      voiceStream.getTracks().forEach(track => track.stop());
      voiceStream = null;
      voiceRecorder = null;
      recordButton.disabled = true;
      recordButton.textContent = 'Réenregistrer l’échantillon';
      if (!document.querySelector('#voiceDialog').open) {
        recordButton.disabled = false;
        voiceSampleBlob = null;
        updateVoiceSaveButton();
        return;
      }
      if (duration < 3000 || !recording.size) {
        status.textContent = 'Enregistrement trop court. Enregistrez au moins 3 secondes.';
        recordButton.disabled = false;
        updateVoiceSaveButton();
        return;
      }
      try {
        voiceSampleBlob = await recordingToWav(recording);
        voicePreviewUrl = URL.createObjectURL(voiceSampleBlob);
        const preview = document.querySelector('#voiceSamplePreview');
        preview.src = voicePreviewUrl;
        preview.hidden = false;
        status.textContent = 'Échantillon prêt (' + Math.round(duration / 1000) + ' s).';
      } catch (error) {
        status.textContent = 'Impossible de convertir cet enregistrement.';
        showToast('Échec de préparation de l’échantillon : ' + error.message, true);
      }
      recordButton.disabled = false;
      updateVoiceSaveButton();
    }, { once: true });
    voiceRecorder.start();
    recordButton.textContent = 'Terminer l’enregistrement';
    status.textContent = 'Enregistrement en cours…';
    voiceRecordingTimer = window.setTimeout(() => {
      if (voiceRecorder && voiceRecorder.state !== 'inactive') voiceRecorder.stop();
    }, 29000);
  } catch (error) {
    if (voiceStream) voiceStream.getTracks().forEach(track => track.stop());
    voiceStream = null;
    voiceRecorder = null;
    const permissionDenied = error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError';
    status.textContent = permissionDenied ? 'Accès au microphone refusé.' : 'Microphone indisponible.';
    const message = permissionDenied
      ? 'Autorisez le microphone pour cette adresse dans les paramètres du navigateur, puis réessayez.'
      : error.message;
    showToast('Impossible d’enregistrer la voix : ' + message, true);
  }
}

function stopVoiceRecording() {
  window.clearTimeout(voiceRecordingTimer);
  voiceRecordingTimer = null;
  if (voiceRecorder && voiceRecorder.state !== 'inactive') voiceRecorder.stop();
}

async function saveVoiceProfile() {
  const button = document.querySelector('#saveVoiceButton');
  button.disabled = true;
  try {
    const form = new FormData();
    form.append('name', document.querySelector('#voiceName').value.trim());
    form.append('transcript', document.querySelector('#voiceSampleText').value.trim());
    form.append('consent', String(document.querySelector('#voiceConsent').checked));
    form.append('audio', voiceSampleBlob, 'voice-sample.wav');
    const response = await fetch('/api/voices', { method: 'POST', body: form });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Impossible d’enregistrer la voix.');
    await loadVoiceProfiles();
    document.querySelector('#voiceDialog').close();
    showToast('Voix « ' + result.name + ' » enregistrée sur cet ordinateur.');
  } catch (error) {
    showToast(error.message, true);
  } finally {
    updateVoiceSaveButton();
  }
}

async function deleteSelectedVoice() {
  const voice = selectedVoiceProfile();
  if (!voice) return;
  if (!window.confirm('Supprimer la voix « ' + voice.name + ' » et son échantillon de cet ordinateur ?')) return;
  try {
    const response = await fetch('/api/voices/' + encodeURIComponent(voice.id), { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Impossible de supprimer cette voix.');
    await loadVoiceProfiles();
    showToast('Voix supprimée de cet ordinateur.');
  } catch (error) {
    showToast(error.message, true);
  }
}

function stopSpeech() {
  if (speechRequest) {
    speechRequest.abort();
    speechRequest = null;
  }
  if (systemSpeechActive && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    systemSpeechActive = false;
  }
  if (speakingAudio) {
    speakingAudio.pause();
    speakingAudio.src = '';
    speakingAudio = null;
  }
  if (speakingUrl) {
    URL.revokeObjectURL(speakingUrl);
    speakingUrl = null;
  }
  updateVoiceActions();
}

function splitSpeechText(text, maxLength = 400, firstChunkLength = 160) {
  const chunks = [];
  let remaining = text.replace(/\s+/g, ' ').trim();
  let chunkLength = Math.min(maxLength, firstChunkLength);
  while (remaining.length > chunkLength) {
    const punctuation = Math.max(
      remaining.lastIndexOf('. ', chunkLength - 1),
      remaining.lastIndexOf('! ', chunkLength - 1),
      remaining.lastIndexOf('? ', chunkLength - 1),
      remaining.lastIndexOf('; ', chunkLength - 1),
    );
    let boundary = punctuation >= chunkLength / 2 ? punctuation + 1 : remaining.lastIndexOf(' ', chunkLength);
    if (boundary <= 0) boundary = chunkLength;
    chunks.push(remaining.slice(0, boundary).trim());
    remaining = remaining.slice(boundary).trim();
    chunkLength = maxLength;
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function readWithSystemVoice(text, voice, signal, status) {
  const chunks = splitSpeechText(text, 240, 240);
  return new Promise((resolve, reject) => {
    let index = 0;
    const finish = (callback, value) => {
      signal.removeEventListener('abort', onAbort);
      callback(value);
    };
    const onAbort = () => {
      window.speechSynthesis.cancel();
      finish(resolve);
    };
    const speakNext = () => {
      if (signal.aborted) {
        finish(resolve);
        return;
      }
      if (index >= chunks.length) {
        finish(resolve);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunks[index]);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      status.textContent = 'Lecture locale du passage ' + (index + 1) + ' sur ' + chunks.length + '.';
      utterance.addEventListener('end', () => {
        index++;
        speakNext();
      }, { once: true });
      utterance.addEventListener('error', event => {
        if (signal.aborted) finish(resolve);
        else finish(reject, new Error('La voix locale n’a pas pu lire le document : ' + event.error));
      }, { once: true });
      window.speechSynthesis.speak(utterance);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    speakNext();
  });
}

async function requestSpeechAudio(text, voiceId, ttsModel, signal) {
  const response = await fetch('/api/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice_id: voiceId, tts_model: ttsModel }),
    signal,
  });
  if (!response.ok) {
    const result = await response.json();
    throw new Error(result.error || 'La lecture vocale a échoué.');
  }
  return response.blob();
}

async function readDocumentAloud() {
  const text = editor.innerText.trim();
  if (!currentDocument() || !text) {
    showToast('Le document ne contient aucun texte à lire.', true);
    return;
  }
  const controller = new AbortController();
  stopSpeech();
  speechRequest = controller;
  updateVoiceActions();
  const status = document.querySelector('#voicePlaybackStatus');
  const ttsModel = ttsModelSelect.value;
  const voiceId = ttsModel === 'kokoro' ? kokoroVoiceSelect.value : voiceSelect.value;
  try {
    if (voiceId.startsWith(systemVoicePrefix)) {
      const voice = systemVoices.find(item => systemVoiceValue(item) === voiceId);
      if (!voice) throw new Error('Cette voix locale n’est plus disponible. Choisissez une autre voix.');
      status.textContent = 'Démarrage de la lecture avec la voix locale…';
      systemSpeechActive = true;
      try {
        await readWithSystemVoice(text, voice, controller.signal, status);
      } finally {
        systemSpeechActive = false;
      }
      if (controller.signal.aborted) return;
      speechRequest = null;
      status.textContent = 'Lecture terminée.';
      return;
    }

    const chunks = splitSpeechText(text);
    const aborted = new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
    const modelNames = {
      pocket: 'Pocket TTS',
      qwen: 'Qwen3-TTS',
      'chatterbox-turbo': 'Chatterbox Turbo',
      'chatterbox-nano': 'Chatterbox Nano',
      kokoro: 'Kokoro-82M',
    };
    const modelName = modelNames[ttsModel];
    status.textContent = 'Génération du passage 1 sur ' + chunks.length + '… Le premier lancement télécharge le modèle ' + modelName + '.';
    let currentBlob = await requestSpeechAudio(chunks[0], voiceId, ttsModel, controller.signal);
    for (let index = 0; index < chunks.length; index++) {
      if (controller.signal.aborted) return;
      const nextBlobPromise = index + 1 < chunks.length
        ? requestSpeechAudio(chunks[index + 1], voiceId, ttsModel, controller.signal)
            .then(blob => ({ blob }))
            .catch(error => ({ error }))
        : null;
      const url = URL.createObjectURL(currentBlob);
      const audio = new Audio(url);
      speakingUrl = url;
      speakingAudio = audio;
      status.textContent = 'Lecture du passage ' + (index + 1) + ' sur ' + chunks.length + '.';
      const playbackEnded = new Promise((resolve, reject) => {
        audio.addEventListener('ended', resolve, { once: true });
        audio.addEventListener('error', () => {
          if (controller.signal.aborted) resolve();
          else reject(new Error('Impossible de lire l’audio généré.'));
        }, { once: true });
      });
      await audio.play();
      await Promise.race([playbackEnded, aborted]);
      if (controller.signal.aborted) return;
      if (speakingAudio === audio) {
        audio.pause();
        audio.src = '';
        speakingAudio = null;
      }
      if (speakingUrl === url) {
        URL.revokeObjectURL(url);
        speakingUrl = null;
      }
      if (nextBlobPromise) {
        const nextResult = await nextBlobPromise;
        if (nextResult.error) throw nextResult.error;
        currentBlob = nextResult.blob;
      }
    }
    speechRequest = null;
    status.textContent = 'Lecture terminée.';
  } catch (error) {
    if (error.name !== 'AbortError') {
      status.textContent = 'La génération vocale a échoué.';
      showToast(error.message, true);
    }
    if (speechRequest === controller) stopSpeech();
  } finally {
    updateVoiceActions();
  }
}

document.querySelector('#newDocumentButton').addEventListener('click', () => createDocument());
document.querySelector('#closeDocumentButton').addEventListener('click', closeCurrentDocument);
document.querySelector('#saveButton').addEventListener('click', () => saveToDisk());
document.querySelector('#saveMenuToggle').addEventListener('click', () => toggleSaveMenu());
document.querySelectorAll('[data-save-format]').forEach(button => button.addEventListener('click', () => {
  toggleSaveMenu(false);
  saveToDisk(button.dataset.saveFormat);
}));
document.addEventListener('click', event => { if (!event.target.closest('.save-control')) toggleSaveMenu(false); });
document.querySelector('#exportButton').addEventListener('click', exportText);
document.querySelector('#openButton').addEventListener('click', () => document.querySelector('#fileInput').click());
document.querySelector('#fileInput').addEventListener('change', event => {
  openFile(event.target.files[0]).catch(error => showToast(error.message, true));
  event.target.value = '';
});
document.querySelector('#printButton').addEventListener('click', () => window.print());
document.querySelector('#improveButton').addEventListener('click', () => improveText(false));
document.querySelector('#improveSelectionButton').addEventListener('click', () => improveText(true));
document.querySelector('#translateButton').addEventListener('click', () => translateText(false));
document.querySelector('#translateSelectionButton').addEventListener('click', () => translateText(true));
document.querySelector('#dictateButton').addEventListener('click', () => dictationActive ? stopDictation() : startDictation());
voiceSelect.addEventListener('change', () => {
  lastLocalVoiceId = voiceSelect.value;
  updateVoiceActions();
});
ttsModelSelect.addEventListener('change', () => {
  lastLocalVoiceId = voiceSelect.value;
  localStorage.setItem(ttsModelStorageKey, ttsModelSelect.value);
  renderVoiceOptions(lastLocalVoiceId);
  updateVoiceActions();
  getStatus();
});
kokoroVoiceSelect.addEventListener('change', updateVoiceActions);
readAloudButton.addEventListener('click', readDocumentAloud);
stopReadingButton.addEventListener('click', stopSpeech);
stopReadingButton.addEventListener('click', () => {
  document.querySelector('#voicePlaybackStatus').textContent = 'Lecture arrêtée.';
});
document.querySelector('#manageVoicesButton').addEventListener('click', () => {
  clearVoicePreview();
  voiceSampleBlob = null;
  document.querySelector('#voiceName').value = '';
  document.querySelector('#voiceSampleText').value = suggestedVoiceText;
  document.querySelector('#voiceConsent').checked = false;
  document.querySelector('#voiceRecordStatus').textContent = 'Aucun échantillon enregistré.';
  document.querySelector('#recordVoiceButton').textContent = 'Enregistrer l’échantillon';
  updateVoiceSaveButton();
  document.querySelector('#voiceDialog').showModal();
});
document.querySelector('#useSuggestedVoiceText').addEventListener('click', () => {
  document.querySelector('#voiceSampleText').value = suggestedVoiceText;
  updateVoiceSaveButton();
});
document.querySelector('#recordVoiceButton').addEventListener('click', () => {
  if (voiceRecorder && voiceRecorder.state !== 'inactive') stopVoiceRecording();
  else startVoiceRecording();
});
document.querySelector('#voiceDialog').addEventListener('close', stopVoiceRecording);
document.querySelector('#voiceDialog').addEventListener('close', () => {
  clearVoicePreview();
  voiceSampleBlob = null;
  updateVoiceSaveButton();
});
document.querySelector('#cancelVoiceButton').addEventListener('click', () => document.querySelector('#voiceDialog').close());
document.querySelector('#voiceName').addEventListener('input', updateVoiceSaveButton);
document.querySelector('#voiceSampleText').addEventListener('input', updateVoiceSaveButton);
document.querySelector('#voiceConsent').addEventListener('change', updateVoiceSaveButton);
document.querySelector('#saveVoiceButton').addEventListener('click', saveVoiceProfile);
document.querySelector('#deleteVoiceButton').addEventListener('click', deleteSelectedVoice);
if ('speechSynthesis' in window) {
  window.speechSynthesis.addEventListener('voiceschanged', refreshSystemVoices);
  refreshSystemVoices();
}
const voicePanelToggle = document.querySelector('#voicePanelToggle');
const assistantPanel = document.querySelector('#assistantPanel');
const documentPanelToggle = document.querySelector('#documentPanelToggle');
const documentPanel = document.querySelector('#documentPanel');
documentPanelToggle.addEventListener('click', () => {
  const isOpen = documentPanel.classList.toggle('is-open');
  documentPanelToggle.setAttribute('aria-expanded', String(isOpen));
  documentPanelToggle.textContent = isOpen ? 'Fermer les documents' : 'Documents';
});
voicePanelToggle.addEventListener('click', () => {
  const isOpen = assistantPanel.classList.toggle('is-open');
  voicePanelToggle.setAttribute('aria-expanded', String(isOpen));
  voicePanelToggle.textContent = isOpen ? 'Fermer le panneau' : 'Voix et atelier';
});
const quitDialog = document.querySelector('#quitDialog');
document.querySelector('#quitButton').addEventListener('click', () => quitDialog.showModal());
document.querySelector('#cancelQuitButton').addEventListener('click', () => quitDialog.close());
document.querySelector('#quitWithoutSavingButton').addEventListener('click', () => {
  quitDialog.close();
  quitPlume();
});
document.querySelector('#saveAndQuitButton').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    if (!currentDocument() || await saveToDisk()) {
      quitDialog.close();
      await quitPlume();
    }
  } finally {
    button.disabled = false;
  }
});
titleInput.addEventListener('input', () => { updateDocumentDetails(); scheduleSave(); });
editor.addEventListener('input', () => { updateDocumentDetails(); scheduleSave(); });
document.querySelector('#blockStyle').addEventListener('change', event => {
  editor.focus();
  document.execCommand('formatBlock', false, event.target.value);
  scheduleSave();
});
document.querySelectorAll('[data-command]').forEach(button => button.addEventListener('click', () => {
  editor.focus();
  document.execCommand(button.dataset.command, false, null);
  scheduleSave();
}));
document.querySelector('#clearFormatButton').addEventListener('click', () => {
  editor.focus();
  document.execCommand('removeFormat', false, null);
  document.execCommand('formatBlock', false, 'p');
  scheduleSave();
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveToDisk();
  }
});
window.addEventListener('beforeunload', saveCurrentDocument);

documents = readDocuments();
clearOpenDocumentView();
getStatus();
loadVoiceProfiles().catch(error => showToast(error.message, true));
