'use strict';

(function () {
  var STORAGE_KEYS = {
    pythonPath: 'trafimd.pythonPath',
    outputDir: 'trafimd.outputDir',
    mode: 'trafimd.mode',
    reimport: 'trafimd.reimport'
  };
  var TIMEOUT_MS = 30000;

  var nodeRequire = null;
  try {
    if (typeof require !== 'undefined') nodeRequire = require;
    else if (typeof window !== 'undefined' && window.require) nodeRequire = window.require;
  } catch (e) { nodeRequire = null; }

  var fs = null;
  var path = null;
  var childProcess = null;
  try {
    if (nodeRequire) {
      fs = nodeRequire('fs');
      path = nodeRequire('path');
      childProcess = nodeRequire('child_process');
    }
  } catch (e) { fs = null; path = null; childProcess = null; }

  var eagleApi = (typeof eagle !== 'undefined') ? eagle : (typeof window !== 'undefined' ? window.eagle : undefined);

  var els = {};
  var state = {
    items: [],
    running: false,
    cancelled: false,
    currentChild: null
  };

  function $(id) { return document.getElementById(id); }

  function defaultPythonPath() {
    if (typeof navigator !== 'undefined' && /mac|linux/i.test(navigator.platform || '')) return 'python3';
    return 'python';
  }

  function getPythonPath() {
    var v = els.pythonPath ? String(els.pythonPath.value || '').trim() : '';
    return v || defaultPythonPath();
  }

  function scriptPath() {
    if (!path || !fs) return 'extract.py';
    try {
      var dir = path.dirname(__filename || '');
      if (dir && dir !== '.' && dir !== path.resolve('.')) return path.join(dir, 'extract.py');
    } catch (e) { /* fall through */ }
    try { return path.join(path.dirname(process.cwd()), 'extract.py'); } catch (e) { return 'extract.py'; }
  }

  function resolveScriptPath() {
    if (!path || !fs) return 'extract.py';
    var candidates = [];
    try {
      if (typeof __filename !== 'undefined' && __filename) candidates.push(path.join(path.dirname(__filename), 'extract.py'));
    } catch (e) { /* ignore */ }
    try {
      if (typeof __dirname !== 'undefined' && __dirname) candidates.push(path.join(__dirname, 'extract.py'));
    } catch (e) { /* ignore */ }
    try { candidates.push(path.join(process.cwd(), 'extract.py')); } catch (e) { /* ignore */ }
    try {
      var loc = window.location && window.location.pathname ? decodeURIComponent(window.location.pathname) : '';
      var clean = loc.replace(/^\/([a-zA-Z]:)/, '$1');
      if (clean) candidates.push(path.join(path.dirname(clean), 'extract.py'));
    } catch (e) { /* ignore */ }
    for (var i = 0; i < candidates.length; i++) {
      try { if (fs.existsSync(candidates[i])) return candidates[i]; } catch (e) { /* ignore */ }
    }
    return candidates[0] || 'extract.py';
  }

  function loadSettings() {
    els.pythonPath.value = localStorage.getItem(STORAGE_KEYS.pythonPath) || defaultPythonPath();
    els.outputDir.value = localStorage.getItem(STORAGE_KEYS.outputDir) || '';
    var mode = localStorage.getItem(STORAGE_KEYS.mode) || 'balanced';
    if (['balanced', 'precision', 'recall'].indexOf(mode) === -1) mode = 'balanced';
    els.mode.value = mode;
    els.reimport.checked = localStorage.getItem(STORAGE_KEYS.reimport) === 'true';
    var sp = resolveScriptPath();
    els.scriptPathHint.textContent = (fs && path && sp && fs.existsSync(sp))
      ? 'Helper script: ' + sp
      : 'Helper script not auto-located (expected extract.py next to app.js). Current guess: ' + sp;
  }

  function saveSettings() {
    localStorage.setItem(STORAGE_KEYS.pythonPath, getPythonPath());
    localStorage.setItem(STORAGE_KEYS.outputDir, els.outputDir.value || '');
    localStorage.setItem(STORAGE_KEYS.mode, els.mode.value || 'balanced');
    localStorage.setItem(STORAGE_KEYS.reimport, els.reimport.checked ? 'true' : 'false');
  }

  function setPythonStatus(message, kind) {
    els.pythonStatus.textContent = message;
    els.pythonStatus.className = 'python-status' + (kind === 'ok' ? ' ok' : kind === 'error' ? ' error' : '');
  }

  function setProgress(done, total, label) {
    var pct = total > 0 ? Math.round((done / total) * 100) : 0;
    els.progressBar.style.width = pct + '%';
    els.progressLabel.textContent = label;
  }

  function statusBadge(status) {
    var labels = { queued: 'Queued', extracting: 'Extracting', saved: 'Saved', error: 'Error' };
    return labels[status] || status;
  }

  function renderItems() {
    els.itemsList.innerHTML = '';
    if (!state.items.length) {
      els.itemsSummary.textContent = eagleApi
        ? 'No SingleFile .html/.htm items selected. Select items in Eagle, then click "Refresh selection".'
        : 'Eagle API not detected. Open this plugin inside Eagle desktop to load selected items.';
      return;
    }
    els.itemsSummary.textContent = state.items.length + ' item(s) ready. Processing runs sequentially in list order.';
    state.items.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'item-row';
      li.title = item.detail || '';

      var textWrap = document.createElement('span');
      textWrap.className = 'item-name';
      textWrap.textContent = item.name;
      var detail = document.createElement('span');
      detail.className = 'item-detail';
      detail.textContent = item.detail || item.filePath || '';
      textWrap.appendChild(document.createElement('br'));
      textWrap.appendChild(detail);

      var badge = document.createElement('span');
      badge.className = 'badge badge-' + item.status;
      badge.textContent = statusBadge(item.status);

      li.appendChild(textWrap);
      li.appendChild(badge);
      els.itemsList.appendChild(li);
    });
  }

  function setItemStatus(index, status, detail) {
    if (!state.items[index]) return;
    state.items[index].status = status;
    if (typeof detail === 'string') state.items[index].detail = detail;
    renderItems();
  }

  function isHtmlItem(item) {
    var ext = String(item.ext || '').replace(/^\./, '').toLowerCase();
    if (ext === 'html' || ext === 'htm') return true;
    var candidates = [item.filePath || '', item.name || ''];
    return candidates.some(function (c) { return /\.html?$/i.test(c); });
  }

  async function refreshSelection() {
    if (!eagleApi || !eagleApi.item || typeof eagleApi.item.getSelected !== 'function') {
      state.items = [];
      renderItems();
      return;
    }
    try {
      var selected = await eagleApi.item.getSelected();
      var seen = {};
      state.items = (selected || []).filter(isHtmlItem).filter(function (item) {
        var key = String(item.id || '') + '|' + String(item.filePath || item.name || '');
        if (seen[key]) return false;
        seen[key] = true;
        return true;
      }).map(function (item) {
        return {
          id: item.id || '',
          name: item.name || 'Untitled',
          filePath: item.filePath || item.path || '',
          status: 'queued',
          detail: item.filePath || ''
        };
      });
    } catch (err) {
      state.items = [];
      els.itemsSummary.textContent = 'Could not read Eagle selection: ' + (err && err.message ? err.message : err);
    }
    renderItems();
  }

  async function browseOutputDir() {
    if (!eagleApi || !eagleApi.dialog || typeof eagleApi.dialog.showOpenDialog !== 'function') {
      setPythonStatus('Folder picker is only available inside Eagle desktop.', 'error');
      return;
    }
    try {
      var result = await eagleApi.dialog.showOpenDialog({ properties: ['openDirectory'] });
      var chosen = '';
      if (Array.isArray(result) && result.length) chosen = result[0];
      else if (result && Array.isArray(result.filePaths) && result.filePaths.length) chosen = result.filePaths[0];
      else if (typeof result === 'string') chosen = result;
      if (chosen) {
        els.outputDir.value = String(chosen);
        saveSettings();
      }
    } catch (err) {
      setPythonStatus('Folder selection failed: ' + (err && err.message ? err.message : err), 'error');
    }
  }

  function runCommand(command, args, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!childProcess) {
        reject(new Error('child_process unavailable. Open this plugin inside Eagle desktop.'));
        return;
      }
      var child;
      try {
        child = childProcess.spawn(command, args, { windowsHide: true });
      } catch (err) {
        reject(err);
        return;
      }
      state.currentChild = child;
      var stdout = '';
      var stderr = '';
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch (e) { /* ignore */ }
        var timeoutErr = new Error('Timed out after ' + Math.round(timeoutMs / 1000) + ' seconds.');
        timeoutErr.code = 'ETIMEDOUT';
        timeoutErr.stdout = stdout;
        timeoutErr.stderr = stderr;
        reject(timeoutErr);
      }, timeoutMs);

      child.stdout.on('data', function (chunk) { stdout += chunk.toString('utf8'); });
      child.stderr.on('data', function (chunk) { stderr += chunk.toString('utf8'); });
      child.on('error', function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (state.currentChild === child) state.currentChild = null;
        reject(err);
      });
      child.on('close', function (code) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (state.currentChild === child) state.currentChild = null;
        resolve({ code: code, stdout: stdout, stderr: stderr });
      });
    });
  }

  async function checkPython() {
    saveSettings();
    var pythonPath = getPythonPath();
    els.testPythonBtn.disabled = true;
    setPythonStatus('Checking “' + pythonPath + ' -c \"import trafilatura; print(trafilatura.__version__)\"” …');
    try {
      var result = await runCommand(pythonPath, ['-c', 'import trafilatura; print(trafilatura.__version__)'], 15000);
      var version = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
      if (result.code === 0 && version) {
        setPythonStatus('✓ Python found and Trafilatura ' + version + ' is installed (' + pythonPath + ').', 'ok');
      } else {
        var detail = String(result.stderr || result.stdout || '').trim().slice(0, 400);
        setPythonStatus('Trafilatura check failed (exit ' + result.code + '). Install it with: pip install trafilatura' +
          (detail ? ' — ' + detail : ''), 'error');
      }
    } catch (err) {
      var msg = err && err.message ? err.message : String(err);
      if (err && err.code === 'ENOENT') {
        setPythonStatus('Python not found (“' + pythonPath + '”). Install Python, or set the full path to python.exe. ' +
          'Then run: pip install trafilatura', 'error');
      } else {
        setPythonStatus('Check failed: ' + msg + '. If Trafilatura is missing, run: pip install trafilatura', 'error');
      }
    } finally {
      els.testPythonBtn.disabled = false;
    }
  }

  function normalizeDate(raw) {
    if (!raw) return '';
    var s = String(raw).trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[0];
    m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    var d = new Date(s);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  function parseExtractorJson(stdout) {
    var text = String(stdout || '').trim();
    if (!text) throw new Error('Python helper returned no output.');
    try {
      return JSON.parse(text);
    } catch (e) {
      var start = text.indexOf('{');
      var end = text.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try { return JSON.parse(text.slice(start, end + 1)); } catch (e2) { /* fall through */ }
      }
      throw new Error('Could not parse helper JSON. Output preview: ' + text.slice(0, 300));
    }
  }

  async function runExtractor(filePath, mode) {
    var pythonPath = getPythonPath();
    var script = resolveScriptPath();
    if (!fs || !fs.existsSync(script)) {
      throw new Error('extract.py not found. Expected next to app.js. Guessed: ' + script);
    }
    var result = await runCommand(pythonPath, [script, filePath, mode], TIMEOUT_MS);
    var payload = null;
    try { payload = parseExtractorJson(result.stdout); } catch (err) {
      var stderrText = String(result.stderr || '').trim();
      throw new Error(err.message + (stderrText ? ' — stderr: ' + stderrText.slice(0, 400) : ''));
    }
    if (!payload || payload.status !== 'ok') {
      var msg = (payload && payload.error_message) || ('Extractor exited with code ' + result.code + '.');
      var errText = String(result.stderr || '').trim();
      if (errText && errText.indexOf(msg) === -1) msg += ' — ' + errText.slice(0, 400);
      throw new Error(String(msg).trim() || 'Extraction failed.');
    }
    return payload;
  }

  function yamlQuote(value) {
    return '"' + String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r]+/g, ' ').trim() + '"';
  }

  function stripDuplicateTitleHeading(content, title) {
    var text = String(content || '').trim();
    if (!title) return text;
    var nl = text.indexOf('\n');
    var firstLine = (nl === -1 ? text : text.slice(0, nl)).trim();
    var m = firstLine.match(/^#+\s+(.*)$/);
    if (m && m[1].trim().toLowerCase() === String(title).trim().toLowerCase()) {
      return (nl === -1 ? '' : text.slice(nl + 1)).trim();
    }
    return text;
  }

  function buildMarkdown(article) {
    var lines = ['---'];
    lines.push('title: ' + yamlQuote(article.title));
    if (article.date) lines.push('date: ' + article.date);
    if (article.author) lines.push('author: ' + yamlQuote(article.author));
    if (article.sourceUrl) lines.push('source: ' + yamlQuote(article.sourceUrl));
    if (article.sitename) lines.push('site: ' + yamlQuote(article.sitename));
    lines.push('---');
    lines.push('');
    lines.push('# ' + article.title);
    lines.push('');
    lines.push(stripDuplicateTitleHeading(article.content, article.title));
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function sanitizeFilenamePart(value) {
    return String(value || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.]+|[\s.]+$/g, '')
      .trim();
  }

  function outputFilenameFromItem(item) {
    var raw = '';
    if (item && item.filePath) {
      var baseName = String(item.filePath).split(/[\\/]/).pop() || '';
      raw = baseName.replace(/\.html?$/i, '');
    }
    if (!raw && item && item.name) raw = String(item.name).replace(/\.md$/i, '');
    var clean = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '');
    clean = clean.replace(/^\s+|\s+$/g, '').replace(/\.+$/g, '').trim();
    if (!clean) clean = 'Untitled Article';
    return clean.slice(0, 200) + '.md';
  }

  function outputFilenameForItem(item) {
    var fromPath = outputFilenameFromItem(item);
    var eagleName = String((item && item.name) || '').replace(/\.md$/i, '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
      .replace(/^\s+|\s+$/g, '').replace(/\.+$/g, '').trim().slice(0, 200);
    var stemFromPath = fromPath.replace(/\.md$/i, '');
    if (eagleName && eagleName.toLowerCase() !== stemFromPath.toLowerCase()) {
      return eagleName + '.md';
    }
    return fromPath;
  }

  function buildFilename(title, date, item) {
    if (item) return outputFilenameForItem(item);
    var cleanTitle = sanitizeFilenamePart(title).slice(0, 120).trim() || 'Untitled Article';
    var cleanDate = normalizeDate(date);
    var base = cleanDate ? cleanDate + ' - ' + cleanTitle : cleanTitle;
    return (sanitizeFilenamePart(base).slice(0, 160).trim() || 'Untitled Article') + '.md';
  }

  function uniqueFilePath(outputDir, filename) {
    var candidate = path.join(outputDir, filename);
    if (!fs.existsSync(candidate)) return candidate;
    var stem = filename.replace(/\.md$/i, '');
    var counter = 2;
    while (true) {
      candidate = path.join(outputDir, stem + ' (' + counter + ').md');
      if (!fs.existsSync(candidate)) return candidate;
      counter++;
    }
  }

  function cleanArticleTitle(rawTitle) {
    var t = String(rawTitle || '').trim();
    if (!t) return '';
    t = t.replace(/\s*-\s*Google Search\s*$/i, '').trim();
    t = t.replace(/\s*\|\s*Google\s*$/i, '').trim();
    t = t.replace(/\s*-\s*Bing\s*$/i, '').trim();
    t = t.replace(/\s*-\s*Yahoo Search\s*$/i, '').trim();
    t = t.replace(/^Google Search\s*:\s*/i, '').trim();
    if (/^google search$/i.test(t)) return '';
    return t;
  }

  function inputTitle(item) {
    var eagleName = cleanArticleTitle(item && item.name);
    if (eagleName && !/^\d+$/.test(eagleName)) return eagleName;
    var fromFile = '';
    if (item && item.filePath) {
      fromFile = cleanArticleTitle(String(item.filePath).split(/[\\/]/).pop().replace(/\.html?$/i, ''));
    }
    if (fromFile && !/^\d+$/.test(fromFile)) return fromFile;
    return '';
  }

  function fallbackTitle(item, extracted) {
    var preferred = inputTitle(item);
    if (preferred) return preferred;
    var fromPage = cleanArticleTitle(extracted && extracted.title);
    if (fromPage) return fromPage;
    return 'Untitled Article';
  }

  async function processItem(item, index, outputDir, mode) {
    if (!fs || !path) throw new Error('Node fs/path unavailable. Open this plugin inside Eagle desktop.');
    if (!childProcess) throw new Error('child_process unavailable. Open this plugin inside Eagle desktop.');
    if (!item.filePath) throw new Error('Selected item has no local filePath.');

    setItemStatus(index, 'extracting', 'Running Trafilatura (' + mode + ')…');
    var extracted = await runExtractor(item.filePath, mode);

    var title = fallbackTitle(item, extracted);
    var date = normalizeDate(extracted.date) || (extracted.date ? String(extracted.date).trim() : '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = '';
    var author = String(extracted.author || '').trim();
    var sourceUrl = String(extracted.source_url || '').trim();
    var sitename = String(extracted.sitename || '').trim();
    var content = String(extracted.content || '').trim();
    if (!content) throw new Error('Trafilatura returned no article content.');

    var article = {
      title: title, date: date, author: author,
      sourceUrl: sourceUrl, sitename: sitename, content: content
    };
    var markdown = buildMarkdown(article);
    var filename = buildFilename(title, date, item);
    var outPath = uniqueFilePath(outputDir, filename);
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(outPath, markdown, 'utf8');

    var detail = outPath;
    if (els.reimport.checked && eagleApi && eagleApi.item && typeof eagleApi.item.addFromPath === 'function') {
      try {
        var importName = path.basename(outPath).replace(/\.md$/i, '');
        var options = { name: importName, tags: ['article', 'markdown'] };
        if (sourceUrl) options.website = sourceUrl;
        await eagleApi.item.addFromPath(outPath, options);
      } catch (err) {
        detail = outPath + ' (saved; Eagle import failed: ' + (err && err.message ? err.message : err) + ')';
      }
    }
    setItemStatus(index, 'saved', detail);
    return outPath;
  }

  async function processAll() {
    if (state.running) return;
    saveSettings();
    if (!state.items.length) {
      setProgress(0, 0, 'Nothing to process. Select SingleFile .html items in Eagle and refresh.');
      return;
    }
    var outputDir = els.outputDir.value.trim();
    if (!outputDir) {
      setProgress(0, state.items.length, 'Choose an output folder first (Browse…).');
      els.outputDir.focus();
      return;
    }
    if (!fs || !path || !childProcess) {
      setProgress(0, state.items.length, 'Node child_process/fs/path unavailable. Open this plugin inside Eagle desktop.');
      return;
    }

    state.running = true;
    state.cancelled = false;
    els.processBtn.disabled = true;
    els.cancelBtn.disabled = false;
    state.items.forEach(function (item, i) { setItemStatus(i, 'queued', item.filePath || ''); });

    var mode = els.mode.value || 'balanced';
    var done = 0;
    var saved = 0;
    var failed = 0;
    try {
      for (var i = 0; i < state.items.length; i++) {
        if (state.cancelled) {
          setProgress(done, state.items.length, 'Cancelled by user.');
          break;
        }
        var item = state.items[i];
        setProgress(done, state.items.length, 'Processing ' + (i + 1) + ' of ' + state.items.length + ': ' + item.name);
        try {
          await processItem(item, i, outputDir, mode);
          saved++;
        } catch (err) {
          if (state.cancelled) {
            setItemStatus(i, 'error', 'Cancelled.');
            failed++;
            done++;
            setProgress(done, state.items.length, 'Cancelled by user.');
            break;
          }
          setItemStatus(i, 'error', err && err.message ? err.message : String(err));
          failed++;
        }
        done++;
        setProgress(done, state.items.length,
          'Done ' + done + ' of ' + state.items.length + ' — saved: ' + saved + ', errors: ' + failed + '.');
      }
      if (!state.cancelled) {
        setProgress(done, state.items.length,
          'Finished. Saved ' + saved + ' Markdown file(s)' + (failed ? ', ' + failed + ' error(s) — see item details.' : '.') +
          ' Output: ' + outputDir);
      }
    } finally {
      state.running = false;
      state.currentChild = null;
      els.processBtn.disabled = false;
      els.cancelBtn.disabled = true;
    }
  }

  function cancelProcessing() {
    state.cancelled = true;
    if (state.currentChild) {
      try { state.currentChild.kill(); } catch (e) { /* ignore */ }
    }
    els.progressLabel.textContent = 'Cancelling…';
  }

  function init() {
    els.pythonPath = $('pythonPathInput');
    els.outputDir = $('outputDirInput');
    els.mode = $('modeSelect');
    els.reimport = $('reimportToggle');
    els.testPythonBtn = $('testPythonBtn');
    els.pythonStatus = $('pythonStatus');
    els.scriptPathHint = $('scriptPathHint');
    els.browseBtn = $('browseBtn');
    els.refreshBtn = $('refreshBtn');
    els.itemsSummary = $('itemsSummary');
    els.itemsList = $('itemsList');
    els.progressBar = $('progressBar');
    els.progressLabel = $('progressLabel');
    els.processBtn = $('processBtn');
    els.cancelBtn = $('cancelBtn');

    loadSettings();

    els.testPythonBtn.addEventListener('click', checkPython);
    els.browseBtn.addEventListener('click', browseOutputDir);
    els.refreshBtn.addEventListener('click', refreshSelection);
    els.processBtn.addEventListener('click', processAll);
    els.cancelBtn.addEventListener('click', cancelProcessing);
    els.pythonPath.addEventListener('change', saveSettings);
    els.outputDir.addEventListener('change', saveSettings);
    els.mode.addEventListener('change', saveSettings);
    els.reimport.addEventListener('change', saveSettings);

    renderItems();
    setProgress(0, 0, 'Idle.');

    if (eagleApi && typeof eagleApi.onPluginShow === 'function') {
      eagleApi.onPluginShow(function () { refreshSelection(); });
    }
    if (eagleApi && typeof eagleApi.onPluginCreate === 'function') {
      eagleApi.onPluginCreate(function () { refreshSelection(); });
    }
    refreshSelection();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
