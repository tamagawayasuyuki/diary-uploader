'use strict';

/* ------------------------------------------------------------------ *
 * 設定の読み書き (localStorage)                                       *
 * ------------------------------------------------------------------ */

const SETTINGS_KEY = 'diary-uploader:settings';
const HISTORY_KEY = 'diary-uploader:history';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch {
    return {};
  }
}

function saveSettingsToStorage(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
  } catch {
    return [];
  }
}

function saveHistory(history) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

let settings = loadSettings();

/* ------------------------------------------------------------------ *
 * DOM 参照                                                            *
 * ------------------------------------------------------------------ */

const el = (id) => document.getElementById(id);

const settingsToggle = el('settingsToggle');
const settingsPanel = el('settingsPanel');
const clientIdInput = el('clientIdInput');
const apiKeyInput = el('apiKeyInput');
const geminiApiKeyInput = el('geminiApiKeyInput');
const saveSettingsBtn = el('saveSettingsBtn');
const settingsSavedMsg = el('settingsSavedMsg');

const authStatus = el('authStatus');
const signInBtn = el('signInBtn');

const folderStatus = el('folderStatus');
const pickFolderBtn = el('pickFolderBtn');

const diaryDate = el('diaryDate');

const recordBtn = el('recordBtn');
const stopBtn = el('stopBtn');
const recordTimer = el('recordTimer');
const previewArea = el('previewArea');
const previewPlayer = el('previewPlayer');
const reRecordBtn = el('reRecordBtn');
const uploadBtn = el('uploadBtn');
const statusMsg = el('statusMsg');
const historyList = el('historyList');

/* ------------------------------------------------------------------ *
 * 初期表示                                                             *
 * ------------------------------------------------------------------ */

function localDateString(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localTimeString(d = new Date()) {
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${h}${min}`;
}

diaryDate.value = localDateString();
clientIdInput.value = settings.clientId || '';
apiKeyInput.value = settings.apiKey || '';
geminiApiKeyInput.value = settings.geminiApiKey || '';

if (!settings.clientId || !settings.apiKey) {
  settingsPanel.hidden = false;
}

renderFolderStatus();
renderHistory();

settingsToggle.addEventListener('click', () => {
  settingsPanel.hidden = !settingsPanel.hidden;
});

saveSettingsBtn.addEventListener('click', () => {
  settings.clientId = clientIdInput.value.trim();
  settings.apiKey = apiKeyInput.value.trim();
  settings.geminiApiKey = geminiApiKeyInput.value.trim();
  saveSettingsToStorage(settings);
  settingsSavedMsg.hidden = false;
  setTimeout(() => { settingsSavedMsg.hidden = true; }, 2000);
  tokenClient = null; // 変更を反映するため次回作り直す
  pickFolderBtn.disabled = !accessToken;
});

function renderFolderStatus() {
  if (settings.folderId) {
    folderStatus.textContent = `${settings.folderName || settings.folderId}`;
  } else {
    folderStatus.textContent = '未設定';
  }
}

function renderHistory() {
  const history = loadHistory();
  historyList.innerHTML = '';
  if (history.length === 0) {
    historyList.innerHTML = '<li class="hint">まだ保存履歴はありません</li>';
    return;
  }
  for (const item of history.slice().reverse()) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    left.textContent = `${item.date} ${item.fileName}`;
    const right = document.createElement('span');
    if (item.status === 'ok' && item.webViewLink) {
      const a = document.createElement('a');
      a.href = item.webViewLink;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = '開く';
      right.appendChild(a);
    } else {
      right.textContent = '失敗';
      right.className = 'status-error';
    }
    li.appendChild(left);
    li.appendChild(right);
    historyList.appendChild(li);
  }
}

function addHistoryEntry(entry) {
  const history = loadHistory();
  history.push(entry);
  saveHistory(history);
  renderHistory();
}

function setStatus(msg, isError) {
  statusMsg.textContent = msg;
  statusMsg.className = isError ? 'hint status-error' : 'hint';
}

/* ------------------------------------------------------------------ *
 * Google 認証 (Google Identity Services トークンクライアント)           *
 * ------------------------------------------------------------------ */

let tokenClient = null;
let accessToken = null;
let tokenExpiresAt = 0;

function ensureTokenClient() {
  if (!settings.clientId) {
    throw new Error('先に設定画面で OAuth クライアントIDを入力してください。');
  }
  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: settings.clientId,
      scope: DRIVE_SCOPE,
      callback: () => {}, // requestAccessToken ごとに差し替える
    });
  }
  return tokenClient;
}

function getAccessToken({ interactive }) {
  return new Promise((resolve, reject) => {
    let client;
    try {
      client = ensureTokenClient();
    } catch (e) {
      reject(e);
      return;
    }

    if (accessToken && Date.now() < tokenExpiresAt - 60000) {
      resolve(accessToken);
      return;
    }

    client.callback = (resp) => {
      if (resp.error) {
        reject(new Error(resp.error));
        return;
      }
      accessToken = resp.access_token;
      tokenExpiresAt = Date.now() + resp.expires_in * 1000;
      authStatus.textContent = 'ログイン済み';
      pickFolderBtn.disabled = false;
      resolve(accessToken);
    };

    client.requestAccessToken({ prompt: interactive ? 'consent' : '' });
  });
}

signInBtn.addEventListener('click', async () => {
  try {
    setStatus('');
    await getAccessToken({ interactive: true });
  } catch (e) {
    setStatus('ログインに失敗しました: ' + e.message, true);
  }
});

/* ------------------------------------------------------------------ *
 * Google Picker でフォルダ選択                                         *
 * ------------------------------------------------------------------ */

let pickerApiLoaded = false;

function loadPickerApi() {
  return new Promise((resolve) => {
    if (pickerApiLoaded) {
      resolve();
      return;
    }
    gapi.load('picker', () => {
      pickerApiLoaded = true;
      resolve();
    });
  });
}

pickFolderBtn.addEventListener('click', async () => {
  try {
    if (!settings.apiKey) {
      setStatus('先に設定画面でAPIキーを入力してください。', true);
      return;
    }
    setStatus('');
    const token = await getAccessToken({ interactive: true });
    await loadPickerApi();

    const view = new google.picker.DocsView(google.picker.ViewId.FOLDERS)
      .setSelectFolderEnabled(true)
      .setIncludeFolders(true)
      .setMimeTypes('application/vnd.google-apps.folder');

    const picker = new google.picker.PickerBuilder()
      .setTitle('保存先フォルダを選択')
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(settings.apiKey)
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) {
          const doc = data.docs[0];
          settings.folderId = doc.id;
          settings.folderName = doc.name;
          saveSettingsToStorage(settings);
          renderFolderStatus();
          setStatus('保存先フォルダを設定しました: ' + doc.name);
        }
      })
      .build();
    picker.setVisible(true);
  } catch (e) {
    setStatus('フォルダ選択に失敗しました: ' + e.message, true);
  }
});

/* ------------------------------------------------------------------ *
 * 録音 (Web Audio API + lamejs で MP3 にエンコード)                     *
 * ------------------------------------------------------------------ *
 * iOS Safari の MediaRecorder は mp3 出力に対応していないため、          *
 * マイクの生PCMを取得して lamejs でMP3エンコードする。                  */

let recordedBlob = null;
let timerInterval = null;
let recordStartedAt = 0;

let audioContext = null;
let mediaStreamSource = null;
let scriptNode = null;
let silentGain = null;
let mp3Encoder = null;
let mp3Chunks = [];
let currentStream = null;

const MP3_BITRATE_KBPS = 128;

function floatTo16BitPCM(input) {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    output[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return output;
}

function formatElapsed(ms) {
  const totalSec = Math.floor(ms / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

recordBtn.addEventListener('click', async () => {
  try {
    setStatus('');

    if (typeof lamejs === 'undefined') {
      setStatus('MP3変換ライブラリの読み込みに失敗しました。ページを再読み込みしてから、もう一度お試しください。', true);
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    currentStream = stream;

    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    await audioContext.resume().catch(() => {});

    mediaStreamSource = audioContext.createMediaStreamSource(stream);
    scriptNode = audioContext.createScriptProcessor(4096, 1, 1);
    silentGain = audioContext.createGain();
    silentGain.gain.value = 0; // マイク音をスピーカーに戻さない(ハウリング防止)

    mp3Encoder = new lamejs.Mp3Encoder(1, audioContext.sampleRate, MP3_BITRATE_KBPS);
    mp3Chunks = [];

    scriptNode.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      const samples = floatTo16BitPCM(input);
      const mp3buf = mp3Encoder.encodeBuffer(samples);
      if (mp3buf.length > 0) mp3Chunks.push(new Int8Array(mp3buf));
    };

    mediaStreamSource.connect(scriptNode);
    scriptNode.connect(silentGain);
    silentGain.connect(audioContext.destination);

    recordStartedAt = Date.now();
    timerInterval = setInterval(() => {
      recordTimer.textContent = formatElapsed(Date.now() - recordStartedAt);
    }, 250);

    recordBtn.hidden = true;
    stopBtn.hidden = false;
    previewArea.hidden = true;
  } catch (e) {
    if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
      setStatus('マイクへのアクセスが許可されていません。設定でマイク権限を許可してください。', true);
    } else if (e.name === 'NotFoundError') {
      setStatus('マイクが見つかりませんでした。', true);
    } else {
      setStatus('録音を開始できませんでした: ' + e.message, true);
    }
  }
});

stopBtn.addEventListener('click', () => {
  clearInterval(timerInterval);
  recordBtn.hidden = false;
  stopBtn.hidden = true;

  if (scriptNode) {
    scriptNode.disconnect();
    mediaStreamSource.disconnect();
    silentGain.disconnect();
  }

  const mp3buf = mp3Encoder ? mp3Encoder.flush() : [];
  if (mp3buf.length > 0) mp3Chunks.push(new Int8Array(mp3buf));

  recordedBlob = new Blob(mp3Chunks, { type: 'audio/mpeg' });
  previewPlayer.src = URL.createObjectURL(recordedBlob);
  previewArea.hidden = false;

  if (currentStream) currentStream.getTracks().forEach((t) => t.stop());
  if (audioContext) audioContext.close().catch(() => {});

  saveRecording();
});

reRecordBtn.addEventListener('click', () => {
  recordedBlob = null;
  previewArea.hidden = true;
  recordTimer.textContent = '00:00';
  setStatus('');
});

/* ------------------------------------------------------------------ *
 * Google Drive へアップロード                                          *
 * ------------------------------------------------------------------ */

async function uploadToDrive(blob, fileName, folderId, token) {
  const metadata = {
    name: fileName,
    mimeType: blob.type || 'application/octet-stream',
  };
  if (folderId) metadata.parents = [folderId];

  const boundary = '-------diaryuploader' + Math.random().toString(16).slice(2);
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelim = `\r\n--${boundary}--`;

  const metadataPart = delimiter + 'Content-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata);
  const mediaPartHeader = delimiter + `Content-Type: ${metadata.mimeType}\r\n\r\n`;
  const arrayBuffer = await blob.arrayBuffer();

  const body = new Blob([metadataPart, mediaPartHeader, arrayBuffer, closeDelim]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Drive upload failed (${res.status}): ${text}`);
  }
  return res.json();
}

/* ------------------------------------------------------------------ *
 * Gemini API による文字起こし                                          *
 * ------------------------------------------------------------------ */

const GEMINI_MODEL = 'gemini-3.7-flash';

async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function transcribeAudio(blob, apiKey) {
  const base64Audio = await blobToBase64(blob);
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: 'この音声を一字一句そのまま日本語で文字起こししてください。文字起こし結果のテキストのみを出力し、前置きや説明は不要です。',
              },
              { inlineData: { mimeType: blob.type || 'audio/mpeg', data: base64Audio } },
            ],
          },
        ],
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Gemini API failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  const parts = data.candidates && data.candidates[0] && data.candidates[0].content
    ? data.candidates[0].content.parts || []
    : [];
  const transcript = parts.map((p) => p.text || '').join('').trim();
  if (!transcript) {
    throw new Error('文字起こし結果が空でした');
  }
  return transcript;
}

const TRANSCRIPT_FOLDER_NAME = '文字起こし';

async function ensureTranscriptFolder(token) {
  if (settings.transcriptFolderId) return settings.transcriptFolderId;

  const query = encodeURIComponent(
    `'${settings.folderId}' in parents and name = '${TRANSCRIPT_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)`,
    { headers: { Authorization: 'Bearer ' + token } }
  );
  if (listRes.ok) {
    const listData = await listRes.json();
    if (listData.files && listData.files.length > 0) {
      settings.transcriptFolderId = listData.files[0].id;
      saveSettingsToStorage(settings);
      return settings.transcriptFolderId;
    }
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: TRANSCRIPT_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [settings.folderId],
    }),
  });
  if (!createRes.ok) {
    const text = await createRes.text();
    throw new Error(`文字起こしフォルダの作成に失敗 (${createRes.status}): ${text}`);
  }
  const createData = await createRes.json();
  settings.transcriptFolderId = createData.id;
  saveSettingsToStorage(settings);
  return settings.transcriptFolderId;
}

async function transcribeAndSave(audioBlob, dateStr, timeStr, token) {
  setStatus('文字起こし中...');
  try {
    const transcript = await transcribeAudio(audioBlob, settings.geminiApiKey);
    const folderId = await ensureTranscriptFolder(token);
    const textBlob = new Blob([transcript], { type: 'text/plain' });
    const textFileName = `${dateStr.replace(/-/g, '')}_${timeStr}.txt`;
    const textResult = await uploadToDrive(textBlob, textFileName, folderId, token);
    setStatus(`文字起こしも保存しました: ${textResult.name}`);
  } catch (e) {
    setStatus('文字起こしに失敗しました(音声は保存済みです): ' + e.message, true);
  }
}

async function saveRecording() {
  if (!recordedBlob) {
    setStatus('録音がありません。', true);
    return;
  }
  if (!settings.folderId) {
    setStatus('保存先フォルダを選択してください。', true);
    return;
  }

  const dateStr = diaryDate.value || localDateString();
  const timeStr = localTimeString(new Date(recordStartedAt));
  const fileName = `${dateStr.replace(/-/g, '')}_${timeStr}.mp3`;
  const audioBlob = recordedBlob;

  uploadBtn.disabled = true;
  setStatus('アップロード中...');

  try {
    const token = await getAccessToken({ interactive: false }).catch(() =>
      getAccessToken({ interactive: true })
    );
    const result = await uploadToDrive(audioBlob, fileName, settings.folderId, token);
    setStatus(`保存しました: ${result.name}`);
    addHistoryEntry({
      date: dateStr,
      fileName: result.name,
      status: 'ok',
      webViewLink: result.webViewLink,
    });
    previewArea.hidden = true;
    recordedBlob = null;
    recordTimer.textContent = '00:00';

    if (settings.geminiApiKey) {
      transcribeAndSave(audioBlob, dateStr, timeStr, token).catch((e) => {
        console.error('transcribe error', e);
      });
    }
  } catch (e) {
    setStatus('アップロードに失敗しました: ' + e.message + ' 「Driveに保存」で再試行できます。', true);
    addHistoryEntry({ date: dateStr, fileName, status: 'error' });
  } finally {
    uploadBtn.disabled = false;
  }
}

uploadBtn.addEventListener('click', saveRecording);

/* ------------------------------------------------------------------ *
 * Service Worker の後始末                                             *
 * ------------------------------------------------------------------ *
 * 以前のバージョンで登録した Service Worker が古い app.js をキャッシュ
 * したまま配信し続ける問題が起きたため、Service Worker 自体を廃止する。
 * iOSの「ホーム画面に追加」は Service Worker が無くても機能する。          */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((reg) => reg.unregister());
  });
}
if (window.caches) {
  caches.keys().then((keys) => keys.forEach((k) => caches.delete(k)));
}
