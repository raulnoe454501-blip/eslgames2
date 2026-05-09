(function () {
    function lockNoOverflow() {
      var meta = document.getElementById('responsiveViewport') || document.querySelector('meta[name="viewport"]');
      if (meta) {
        meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover');
      }
      document.documentElement.style.overflowX = 'hidden';
      if (document.body) document.body.style.overflowX = 'hidden';
    }
    lockNoOverflow();
    window.addEventListener('resize', lockNoOverflow, { passive: true });
    window.addEventListener('orientationchange', function () { setTimeout(lockNoOverflow, 80); }, { passive: true });
  })();

/* ========================================================= */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const MAX_WRONG = 10;
    function makeCopyScopedStorageKey(baseKey) {
      // Clave estable: no depende de la ruta del archivo.
      // Así el banco se conserva aunque el HTML se mueva, se renombre o se abra desde otra carpeta.
      return String(baseKey || "word_bank_storage");
    }

    const WORD_BANK_STORAGE_KEY = makeCopyScopedStorageKey("hangman_word_bank_1778105483910");

    function getPersistentStorageItem(key) {
      try {
        const direct = localStorage.getItem(key);
        if (direct !== null && direct !== undefined) return direct;

        // Compatibilidad con versiones anteriores que guardaban con un hash de la ruta del archivo.
        const prefix = String(key || "") + "_";
        for (let i = 0; i < localStorage.length; i += 1) {
          const oldKey = localStorage.key(i);
          if (oldKey && oldKey.indexOf(prefix) === 0) {
            const oldValue = localStorage.getItem(oldKey);
            if (oldValue !== null && oldValue !== undefined) {
              try { localStorage.setItem(key, oldValue); } catch (copyError) {}
              return oldValue;
            }
          }
        }
      } catch (error) {
        console.warn("No se pudo leer localStorage.", error);
      }
      return null;
    }

    let editMode = false;
    let wordBankDirty = false;

    const LEVEL_OPTIONS = ["Inglés I", "Inglés II", "Inglés III", "Inglés IV"];
    const CATEGORY_LEVELS_STORAGE_KEY = makeCopyScopedStorageKey("hangman_category_levels_1778105483910");
    let CATEGORY_LEVELS = (window.HANGMAN_CATEGORY_LEVELS && typeof window.HANGMAN_CATEGORY_LEVELS === "object") ? { ...window.HANGMAN_CATEGORY_LEVELS } : {};


    const WORD_BANK = (window.HANGMAN_WORD_BANK && typeof window.HANGMAN_WORD_BANK === "object") ? JSON.parse(JSON.stringify(window.HANGMAN_WORD_BANK)) : {};
    let excludedOddWord = null;
    let twoPlayerState = null;
    let twoPlayerOriginalWords = null;
    let gameStartTime = Date.now();
    let timerInterval = null;
    let audioContext = null;

    function escapeHtml(value) {
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }

    function getWordEnglish(word) {
      if (typeof word === "string") return word;
      if (!word || typeof word !== "object") return "";
      return word.en || word.english || word.display || word.word || "";
    }

    function getWordSpanish(word) {
      if (!word || typeof word !== "object") return "";
      return word.es || word.spanish || word.translation || "";
    }

    function makeWordEntry(english, spanish = "") {
      const en = String(english || "").trim();
      const es = String(spanish || "").trim();
      return es ? { en, es } : en;
    }

    function parseWordPair(raw) {
      const value = String(raw || "").trim();
      if (!value) return null;
      const parts = value.split("=");
      const english = (parts.shift() || "").trim();
      const spanish = parts.join("=").trim();
      if (!english || cleanWord(english).length < 2) return null;
      return makeWordEntry(english, spanish);
    }

    function normalizeWordBank(rawBank) {
      if (!rawBank || typeof rawBank !== "object" || Array.isArray(rawBank)) return null;
      const normalized = {};
      Object.entries(rawBank).forEach(([category, words]) => {
        const categoryName = String(category || "").trim();
        if (!categoryName || !Array.isArray(words)) return;
        const cleanEntries = words
          .map(word => makeWordEntry(getWordEnglish(word), getWordSpanish(word)))
          .filter(word => cleanWord(getWordEnglish(word)).length >= 2);
        normalized[categoryName] = cleanEntries;
      });
      return normalized;
    }

    function loadSavedWordBank() {
      try {
        // Primero cargamos los niveles guardados. Si no se hace esto,
        // las categorías nuevas quedan sin nivel y ensureCategoryLevels()
        // las manda por defecto a Inglés I al volver a abrir el archivo.
        const savedLevels = loadCategoryLevelsFromStorage();
        if (savedLevels && typeof savedLevels === "object" && !Array.isArray(savedLevels)) {
          CATEGORY_LEVELS = { ...CATEGORY_LEVELS, ...savedLevels };
        }

        const saved = getPersistentStorageItem(WORD_BANK_STORAGE_KEY);
        if (!saved) {
          ensureCategoryLevels();
          return;
        }
        const parsed = normalizeWordBank(JSON.parse(saved));
        if (!parsed) {
          ensureCategoryLevels();
          return;
        }
        Object.keys(WORD_BANK).forEach(category => delete WORD_BANK[category]);
        Object.assign(WORD_BANK, parsed);
        ensureCategoryLevels();
      } catch (error) {
        console.warn("No se pudo cargar el banco de palabras guardado.", error);
      }
    }

    function saveWordBank() {
      try {
        ensureCategoryLevels();
        localStorage.setItem(WORD_BANK_STORAGE_KEY, JSON.stringify(WORD_BANK));
        localStorage.setItem(CATEGORY_LEVELS_STORAGE_KEY, JSON.stringify(CATEGORY_LEVELS));
        return true;
      } catch (error) {
        console.warn("No se pudo guardar el banco de palabras.", error);
        const status = document.getElementById("setupStatus");
        if (status) status.textContent = "⚠️ No se pudo guardar en el navegador.";
        return false;
      }
    }

    function updateBankSaveHint() {
      syncWordBankCode();
    }

    function markWordBankDirty(message = "") {
      wordBankDirty = true;
      syncWordBankCode();
      saveWordBank();
      if (message) setSetupStatus(message);
    }

    function saveWordBankToSession(showMessage = true) {
      const ok = saveWordBank();
      if (!ok) return false;
      wordBankDirty = false;
      updateBankSaveHint();
      if (showMessage) setSetupStatus("✅ Banco guardado en el navegador.");
      return true;
    }

    function buildUpdatedHtmlSource() {
      if (typeof commitPendingFieldEdits === "function") commitPendingFieldEdits();
      applyAllDirtyLevelEditors();
      ensureCategoryLevels();
      const embeddedBank = `    const WORD_BANK = ${JSON.stringify(WORD_BANK, null, 6)};`;
      const embeddedLevels = `    let CATEGORY_LEVELS = ${JSON.stringify(CATEGORY_LEVELS, null, 6)};`;
      let html = `<!DOCTYPE html>\n${document.documentElement.outerHTML}`;
      html = html.replace(/    const WORD_BANK = \{[\s\S]*?\n\s*\};(?=\s*let excludedOddWord)/, embeddedBank);
      if (/    let CATEGORY_LEVELS\s*=\s*loadCategoryLevelsFromStorage\(\);/.test(html)) {
        html = html.replace(/    let CATEGORY_LEVELS\s*=\s*loadCategoryLevelsFromStorage\(\);/, embeddedLevels);
      } else {
        html = html.replace(/    let CATEGORY_LEVELS\s*=\s*\{[\s\S]*?\n\s*\};(?=\s*const WORD_BANK)/, embeddedLevels);
      }
      html = html.replace(/<body([^>]*)class="[^"]*(?:edit-mode|bank-editing)[^"]*"([^>]*)>/, "<body$1$2>");
      // Se conservan las claves de localStorage. La clave de localStorage se mantiene estable para conservar el banco al cerrar y reabrir.
      html = html.replace(/<button[^>]*id=["']editModeBtn["'][^>]*>[\s\S]*?<\/button>/, '<button class="setup-btn purple" id="editModeBtn" type="button" onclick="toggleEditMode()">✏️ Modo edición</button>');
      html = html.replace(/data-dirty=(["'])1\1/g, 'data-dirty="0"');      html = html.replace(/class="code-editor-card code-bank-editor level-code-editor-wrap\s+show"/g, 'class="code-editor-card code-bank-editor level-code-editor-wrap"');
      html = html.replace(/(<details\s+class="advanced-code-editor level-code-editor"[^>]*?)\s+open(?:="")?/g, '$1');
      html = html.replace(/<body([^>]*)class="[^"]*(?:edit-mode|bank-editing)[^"]*"([^>]*)>/, '<body$1$2>');

      return html;
    }

    function downloadUpdatedFile() {
      saveWordBankToSession(false);
      const html = buildUpdatedHtmlSource();
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "Hangman_Game_Generator_actualizado.html";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      wordBankDirty = false;
      updateBankSaveHint();
      setSetupStatus("✅ Archivo HTML actualizado descargado. Ese archivo ya incluye el banco de palabras modificado.");
    }

    function setSetupStatus(message) {
      const status = document.getElementById("setupStatus");
      if (status) status.textContent = message;
    }

    function normalizeText(raw) {
      return String(raw || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase();
    }

    function cleanWord(raw) {
      return normalizeText(raw).replace(/[^A-Z0-9]/g, "");
    }

    function displayWord(raw) {
      return String(raw || "")
        .replace(/[^A-Za-z0-9À-ÿ\s-]/g, "")
        .trim()
        .replace(/\s+/g, " ");
    }

    function randomInt(max) {
      return Math.floor(Math.random() * max);
    }

    function shuffle(array) {
      const copy = [...array];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }

    function getAllBankWords() {
      const all = [];
      Object.entries(WORD_BANK).forEach(([category, words]) => {
        words.forEach(word => {
          const english = getWordEnglish(word);
          all.push({
            display: displayWord(english),
            clean: cleanWord(english),
            source: category,
            translation: getWordSpanish(word)
          });
        });
      });
      return dedupeWords(all);
    }

    function dedupeWords(wordList) {
      const byClean = new Map();
      wordList.forEach(wordObj => {
        if (!wordObj || !wordObj.clean || wordObj.clean.length < 2) return;
        if (!byClean.has(wordObj.clean)) {
          byClean.set(wordObj.clean, {
            display: wordObj.display || wordObj.clean,
            clean: wordObj.clean,
            source: wordObj.source || "Custom",
            translation: wordObj.translation || ""
          });
        }
      });
      return Array.from(byClean.values());
    }

    function parseCustomWords() {
      const raw = document.getElementById("customWords").value || "";
      return raw
        .split(/[\n,;]+/)
        .map(item => item.trim())
        .filter(Boolean)
        .map(word => ({ display: displayWord(word), clean: cleanWord(word), source: "Custom" }))
        .filter(word => word.clean.length >= 2);
    }

    
    function loadCategoryLevelsFromStorage() {
      try {
        const saved = getPersistentStorageItem(CATEGORY_LEVELS_STORAGE_KEY);
        const parsed = saved ? JSON.parse(saved) : null;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch (error) {}
      return {};
    }

    function saveCategoryLevels() {
      try {
        ensureCategoryLevels();
        localStorage.setItem(CATEGORY_LEVELS_STORAGE_KEY, JSON.stringify(CATEGORY_LEVELS));
        return true;
      } catch (error) {
        console.warn("No se pudo guardar los niveles del banco.", error);
        return false;
      }
    }

    function ensureCategoryLevels() {
      const valid = new Set(LEVEL_OPTIONS);
      Object.keys(CATEGORY_LEVELS).forEach(category => {
        if (!WORD_BANK[category]) delete CATEGORY_LEVELS[category];
      });
      Object.keys(WORD_BANK).forEach(category => {
        if (!valid.has(CATEGORY_LEVELS[category])) CATEGORY_LEVELS[category] = LEVEL_OPTIONS[0];
      });
    }

    function getCategoryLevel(category) {
      ensureCategoryLevels();
      return CATEGORY_LEVELS[category] || LEVEL_OPTIONS[0];
    }

    function setCategoryLevel(category, level) {
      CATEGORY_LEVELS[category] = LEVEL_OPTIONS.includes(level) ? level : LEVEL_OPTIONS[0];
    }

    function getCategoriesByLevel() {
      ensureCategoryLevels();
      const groups = new Map(LEVEL_OPTIONS.map(level => [level, []]));
      Object.keys(WORD_BANK).forEach(category => {
        const level = getCategoryLevel(category);
        if (!groups.has(level)) groups.set(level, []);
        groups.get(level).push(category);
      });
      return groups;
    }

    function getLevelCodeIndex(level) {
      return Math.max(0, LEVEL_OPTIONS.indexOf(level));
    }

    function getLevelCodeTextarea(level) {
      return document.getElementById(`wordBankCodeLevel${getLevelCodeIndex(level)}`);
    }

    function getLevelCodeStatus(level) {
      return document.getElementById(`levelCodeStatus${getLevelCodeIndex(level)}`);
    }

    function setLevelCodeStatus(level, message) {
      const box = getLevelCodeStatus(level);
      if (box) box.textContent = message || "";
    }

    function stripLevelLines(raw) {
      return String(raw || "").replace(/\r\n?/g, "\n").split("\n").filter(line => !/^\s*(?:nivel|level)\s*[:=]/i.test(line)).join("\n");
    }

    function formatLevelWordBankCode(level) {
      ensureCategoryLevels();
      const categories = getCategoriesByLevel().get(level) || [];
      if (!categories.length) return `Nivel: ${level}\n`;
      return [`Nivel: ${level}`, ...categories.map(category => {
        const lines = [`Categoría: ${category}`];
        (WORD_BANK[category] || []).forEach(word => {
          const english = getWordEnglish(word);
          const spanish = getWordSpanish(word);
          lines.push(spanish ? `${english} = ${spanish}` : english);
        });
        return lines.join("\n");
      })].join("\n\n").trim();
    }

    function syncLevelCodeFromBank(level, force = false) {
      const textarea = getLevelCodeTextarea(level);
      if (!textarea) return;
      if (!force && textarea.dataset.dirty === "1" && textarea.value.trim()) return;
      textarea.value = formatLevelWordBankCode(level);
      textarea.dataset.dirty = "0";
      const categories = getCategoriesByLevel().get(level) || [];
      const totalWords = categories.reduce((sum, category) => sum + (WORD_BANK[category] || []).length, 0);
      setLevelCodeStatus(level, `${level}: ${categories.length} categoría(s) y ${totalWords} palabra(s) cargadas para editar.`);
    }

    function syncAllLevelCodeEditors(force = false) {
      LEVEL_OPTIONS.forEach(level => syncLevelCodeFromBank(level, force));
    }

    function handleLevelCodeInput(textarea) {
      if (!textarea) return;
      textarea.dataset.dirty = "1";
      const level = textarea.dataset.level || LEVEL_OPTIONS[0];
      setLevelCodeStatus(level, `Código de ${level} editado. Presiona “Aplicar ${level}” para guardar ese nivel.`);
    }

    function handleLevelCodeToggle(details) {
      if (!details || !details.open) return;
      syncLevelCodeFromBank(details.dataset.codeLevel || LEVEL_OPTIONS[0], false);
    }


    function notifyParentPlatformStateUpdated() {
      try {
        if (window.parent && window.parent !== window) {
          const parentWindow = window.parent;
          const syncFunction = parentWindow.__captureCurrentGameFromIframe || parentWindow.saveOpenIframeChanges;
          if (typeof syncFunction === "function") {
            setTimeout(() => {
              try {
                syncFunction.call(parentWindow, false);
              } catch (error) {}
            }, 0);
          }
        }
      } catch (error) {}
    }

    function applyLevelWordBankCode(level, downloadAfter = false) {
      const finalLevel = LEVEL_OPTIONS.includes(level) ? level : LEVEL_OPTIONS[0];
      const textarea = getLevelCodeTextarea(finalLevel);
      if (!textarea) return false;
      const raw = stripLevelLines(textarea.value || "");
      const hasContent = raw.split(/\n/).some(line => normalizeCodeLine(line).length);

      Object.keys(WORD_BANK).filter(category => getCategoryLevel(category) === finalLevel).forEach(category => {
        delete WORD_BANK[category];
        delete CATEGORY_LEVELS[category];
      });

      if (hasContent) {
        const parsed = normalizeWordBank(parseWordBankCode(raw));
        if (!parsed || !Object.keys(parsed).length) {
          setLevelCodeStatus(finalLevel, "⚠️ El código no contiene categorías con palabras válidas.");
          textarea.focus();
          return false;
        }
        Object.entries(parsed).forEach(([category, words]) => {
          WORD_BANK[category] = words;
          setCategoryLevel(category, finalLevel);
        });
      }

      ensureCategoryLevels();
      wordBankDirty = true;
      saveWordBank();
      saveCategoryLevels();
      notifyParentPlatformStateUpdated();
      renderCategories();
      toggleEditMode(true);
      syncAllLevelCodeEditors(true);
      updateSetupSummary();
      setLevelCodeStatus(finalLevel, `${finalLevel} aplicado correctamente.`);
      setSetupStatus(`✅ ${finalLevel} aplicado. Banco guardado en el navegador.`);
      if (downloadAfter) downloadUpdatedFile();
      return true;
    }

    function applyAllDirtyLevelEditors() {
      let ok = true;
      LEVEL_OPTIONS.forEach(level => {
        const textarea = getLevelCodeTextarea(level);
        if (textarea && textarea.dataset.dirty === "1") ok = applyLevelWordBankCode(level, false) && ok;
      });
      return ok;
    }

    function getLevelWordInputs(level) {
      return Array.from(document.querySelectorAll(".word-check")).filter(input => input.dataset.level === level);
    }

    function getLevelCategoryInputs(level) {
      return Array.from(document.querySelectorAll(".category-check")).filter(input => input.dataset.level === level);
    }

    function syncLevelState(level) {
      const categories = hangmanLazyGetLevelCategories(level);
      let total = 0;
      let selected = 0;
      categories.forEach(categoryName => {
        const words = WORD_BANK[categoryName] || [];
        total += words.length;
        selected += words.filter(word => HANGMAN_LAZY_SELECTED_WORD_KEYS.has(hangmanLazyWordKey(categoryName, word))).length;
      });
      const levelInput = Array.from(document.querySelectorAll(".level-check")).find(input => input.dataset.level === level);
      if (levelInput) {
        levelInput.checked = total > 0 && selected === total;
        levelInput.indeterminate = selected > 0 && selected < total;
      }
      document.querySelectorAll(`.category-card[data-level="${level}"]`).forEach(updateCategoryCardVisual);
    }

    function syncAllLevelStates() {
      LEVEL_OPTIONS.forEach(syncLevelState);
    }

    function toggleLevelSelection(input) {
      const level = input.dataset.level;
      hangmanLazyGetLevelCategories(level).forEach(categoryName => hangmanLazySetCategorySelected(categoryName, input.checked));
      document.querySelectorAll(`.category-check[data-level="${level}"], .word-check[data-level="${level}"]`).forEach(box => {
        box.checked = input.checked;
        box.indeterminate = false;
      });
      input.indeterminate = false;
      document.querySelectorAll(`.category-card[data-level="${level}"]`).forEach(updateCategoryCardVisual);
      updateSetupSummary();
    }


    const HANGMAN_LAZY_SELECTED_WORD_KEYS = new Set();

    function hangmanLazyWordKey(categoryName, word) {
      const english = getWordEnglish(word);
      return JSON.stringify([String(categoryName || ""), cleanWord(english)]);
    }

    function hangmanLazyEscapeId(value) {
      return String(value || "").replace(/[^A-Za-z0-9_-]/g, "_");
    }

    function hangmanLazyGetLevelCategories(level) {
      try {
        const groups = getCategoriesByLevel();
        return groups.get(level) || [];
      } catch (error) {
        return Object.keys(WORD_BANK || {}).filter(categoryName => getCategoryLevel(categoryName) === level);
      }
    }

    function hangmanLazyGetSelectedCountForCategory(categoryName) {
      return (WORD_BANK[categoryName] || []).filter(word => HANGMAN_LAZY_SELECTED_WORD_KEYS.has(hangmanLazyWordKey(categoryName, word))).length;
    }

    function hangmanLazySetCategorySelected(categoryName, checked) {
      (WORD_BANK[categoryName] || []).forEach(word => {
        const key = hangmanLazyWordKey(categoryName, word);
        if (checked) HANGMAN_LAZY_SELECTED_WORD_KEYS.add(key);
        else HANGMAN_LAZY_SELECTED_WORD_KEYS.delete(key);
      });
    }

    function hangmanLazyRenderLevel(details) {
      if (!details || details.dataset.rendered === "1") return;
      const level = details.dataset.level || LEVEL_OPTIONS[0];
      const levelList = details.querySelector(".level-category-list");
      if (!levelList) return;
      levelList.textContent = "";
      const categories = hangmanLazyGetLevelCategories(level);
      if (!categories.length) {
        levelList.innerHTML = `<div class="empty-level-note">Todavía no hay palabras en este nivel. Activa el modo edición para agregar.</div>`;
        details.dataset.rendered = "1";
        return;
      }

      categories.forEach((categoryName, categoryIndex) => {
        const categoryWords = WORD_BANK[categoryName] || [];
        const safeId = `cat-${hangmanLazyEscapeId(level)}-${categoryIndex}`;
        const selectedCount = hangmanLazyGetSelectedCountForCategory(categoryName);
        const displayCategory = typeof getCategoryDisplayNamePatched === "function" ? getCategoryDisplayNamePatched(categoryName) : categoryName;
        const card = document.createElement("div");
        card.className = "category-card";
        card.dataset.category = categoryName;
        card.dataset.level = level;
        if (selectedCount > 0) card.classList.add("has-selected");

        const chips = categoryWords.map((word) => {
          const english = getWordEnglish(word);
          const spanish = getWordSpanish(word);
          const clean = cleanWord(english);
          const display = displayWord(english);
          const checked = HANGMAN_LAZY_SELECTED_WORD_KEYS.has(hangmanLazyWordKey(categoryName, word)) ? " checked" : "";
          const titleText = spanish ? `${display} = ${spanish}` : display;
          const translationLine = spanish ? `<small>${escapeHtml(spanish)}</small>` : "";
          return `
              <div class="word-cell">
                <label class="word-chip" title="${escapeHtml(titleText)}">
                  <input class="word-check" type="checkbox" data-category="${escapeHtml(categoryName)}" data-level="${escapeHtml(level)}" data-display="${escapeHtml(display)}" data-clean="${escapeHtml(clean)}" data-translation="${escapeHtml(spanish)}" onchange="updateCategoryState('${safeId}'); syncLevelState('${escapeHtml(level)}')"${checked} />
                  <span>${escapeHtml(display)}${translationLine}</span>
                </label>
              </div>
            `;
        }).join("");

        card.innerHTML = `
            <div class="category-head">
              <label class="category-title">
                <input class="category-check" id="${safeId}" type="checkbox" data-category="${escapeHtml(categoryName)}" data-level="${escapeHtml(level)}" onchange="toggleCategoryWords('${safeId}'); syncLevelState('${escapeHtml(level)}')" />
                <span>
                  ${escapeHtml(displayCategory)}
                  <small><span class="selected-count">${selectedCount}</span> / ${categoryWords.length} palabra(s)</small>
                </span>
              </label>
              <div class="category-head-actions">
                <button class="tiny-btn" type="button" onclick="toggleCategoryVisibility(this)">Mostrar/Ocultar</button>
              </div>
            </div>
            <div class="word-chip-grid">${chips || `<div class="helper empty-word-message">Esta categoría aún no tiene palabras.</div>`}</div>
          `;
        levelList.appendChild(card);
        updateCategoryCardVisual(card);
      });
      details.dataset.rendered = "1";
      syncLevelState(level);
    }

    function renderCategories() {
      ensureCategoryLevels();
      const container = document.getElementById("categoryList");
      if (!container) return;
      container.innerHTML = "";
      container.classList.add("level-ready", "hangman-lazy-ready");
      const groups = getCategoriesByLevel();

      LEVEL_OPTIONS.forEach((level) => {
        const categories = groups.get(level) || [];
        const totalWords = categories.reduce((sum, categoryName) => sum + (WORD_BANK[categoryName] || []).length, 0);
        const selectedCount = categories.reduce((sum, categoryName) => sum + hangmanLazyGetSelectedCountForCategory(categoryName), 0);
        const details = document.createElement("details");
        details.className = "level-section";
        details.dataset.level = level;
        details.addEventListener("toggle", function () {
          if (details.open) hangmanLazyRenderLevel(details);
        });

        const summary = document.createElement("summary");
        summary.className = "level-summary";
        summary.innerHTML = `
          <span class="level-left">
            <input class="level-check" type="checkbox" data-level="${escapeHtml(level)}" onclick="event.stopPropagation()" onchange="toggleLevelSelection(this)">
            <strong>${escapeHtml(level)}</strong>
          </span>
          <small>${categories.length} categoría(s) · ${totalWords} palabra(s)${selectedCount ? ` · ${selectedCount} marcada(s)` : ""}</small>
        `;
        details.appendChild(summary);
        const levelList = document.createElement("div");
        levelList.className = "level-category-list lazy-level-placeholder";
        levelList.innerHTML = `<div class="empty-level-note">Toca el nivel para mostrar sus categorías. Esto mantiene la app más rápida en Android.</div>`;
        details.appendChild(levelList);
        container.appendChild(details);
      });

      const customWordsInput = document.getElementById("customWords");
      if (customWordsInput && !customWordsInput.dataset.listenerReady) {
        customWordsInput.addEventListener("input", updateSetupSummary);
        customWordsInput.dataset.listenerReady = "true";
      }
      updateEditModeButton();
      syncAllLevelCodeEditors(false);
      updateBankSaveHint();
      updateSetupSummary();
      syncAllLevelStates();
    }

    function formatWordForCode(word) {
      const english = getWordEnglish(word).trim();
      const spanish = getWordSpanish(word).trim();
      return spanish ? `${english} = ${spanish}` : english;
    }

    function buildWordBankCodeText() {
      return Object.entries(WORD_BANK)
        .map(([category, words]) => {
          const lines = words.map(word => `  ${formatWordForCode(word)}`);
          return [`Categoría: ${category}`, ...lines].join("\n");
        })
        .join("\n\n");
    }

    function syncWordBankCode(force = false) {
      const textarea = document.getElementById("wordBankCode");
      if (!textarea) return;
      if (!force && document.activeElement === textarea) return;
      textarea.value = buildWordBankCodeText();
    }

    function setCodeStatus(message) {
      const codeStatus = document.getElementById("codeStatus");
      if (codeStatus) codeStatus.textContent = message || "";
    }

    function normalizeCodeLine(rawLine) {
      return String(rawLine || "").replace(/^[-*•]+\s*/, "").trim();
    }

    function parseWordBankCode(raw) {
      const parsed = {};
      let currentCategory = "";
      String(raw || "").split(/\r?\n/).forEach(rawLine => {
        const line = normalizeCodeLine(rawLine);
        if (!line) return;

        const namedCategory = line.match(/^categor[ií]a\s*:\s*(.+)$/i);
        const colonCategory = !namedCategory && !line.includes("=") && /:$/.test(line) ? line.slice(0, -1).trim() : "";
        if (namedCategory || colonCategory) {
          currentCategory = (namedCategory ? namedCategory[1] : colonCategory).trim();
          if (currentCategory && !parsed[currentCategory]) parsed[currentCategory] = [];
          return;
        }

        if (!currentCategory) {
          currentCategory = "General";
          parsed[currentCategory] = parsed[currentCategory] || [];
        }

        const entry = parseWordPair(line);
        if (!entry) return;
        const clean = cleanWord(getWordEnglish(entry));
        const exists = parsed[currentCategory].some(word => cleanWord(getWordEnglish(word)) === clean);
        if (!exists) parsed[currentCategory].push(entry);
      });

      Object.keys(parsed).forEach(category => {
        if (!parsed[category].length) delete parsed[category];
      });
      return parsed;
    }

    function applyWordBankCode(downloadAfter = false) {
      const textarea = document.getElementById("wordBankCode");
      if (!textarea) return false;
      const parsed = normalizeWordBank(parseWordBankCode(textarea.value));
      if (!parsed || !Object.keys(parsed).length) {
        setCodeStatus("⚠️ El código no contiene categorías con palabras válidas.");
        textarea.focus();
        return false;
      }

      Object.keys(WORD_BANK).forEach(category => delete WORD_BANK[category]);
      Object.assign(WORD_BANK, parsed);
      wordBankDirty = true;
      saveWordBank();
      renderCategories();
      toggleEditMode(true);
      syncWordBankCode(true);
      updateSetupSummary();
      setCodeStatus("✅ Código aplicado. El banco de palabras fue actualizado y guardado en el navegador.");
      setSetupStatus("✅ Código aplicado. Banco guardado en el navegador.");

      if (downloadAfter) downloadUpdatedFile();
      return true;
    }

    function downloadUpdatedBankHtml() {
      applyWordBankCode(true);
    }

    function updateEditModeButton() {
      document.body.classList.toggle("edit-mode", editMode);
      document.body.classList.toggle("bank-editing", editMode);
      const button = document.getElementById("editModeBtn");
      const editor = document.getElementById("codeEditorCard");
      if (button) {
        button.textContent = editMode ? "✅ Salir de edición" : "✏️ Modo edición";
        button.classList.toggle("editing", editMode);
      }
      if (editor) editor.classList.toggle("show", editMode);
    }

    function toggleEditMode(force) {
      editMode = typeof force === "boolean" ? force : !editMode;
      updateEditModeButton();
      syncAllLevelCodeEditors(true);
      setSetupStatus(editMode ? "" : "Modo edición desactivado.");
    }

    function getCategoryNameByIndex(categoryIndex) {
      return Object.keys(WORD_BANK)[categoryIndex] || "";
    }

    function parseWordEntries(raw) {
      return String(raw || "")
        .split(/[\n,;]+/)
        .map(parseWordPair)
        .filter(Boolean);
    }


    function toggleWordAddForm(categoryIndex, force) {
      const form = document.getElementById(`wordAddForm-${categoryIndex}`);
      if (!form) return;
      const shouldOpen = typeof force === "boolean" ? force : !form.classList.contains("open");
      form.classList.toggle("open", shouldOpen);
      if (shouldOpen) {
        form.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => document.getElementById(`wordInput-${categoryIndex}`)?.focus(), 0);
      }
    }

    function addCategoryWithPrompt() {
      toggleEditMode(true);
      const form = document.querySelector(".inline-category-form");
      form?.scrollIntoView({ behavior: "smooth", block: "center" });
      document.getElementById("newCategoryName")?.focus();
      setSetupStatus("Escribe la nueva categoría en el formulario integrado del modo edición.");
    }

    function addCategoryFromInline() {
      const nameInput = document.getElementById("newCategoryName");
      const wordsInput = document.getElementById("newCategoryWords");
      const categoryName = String(nameInput?.value || "").trim();

      if (!categoryName) {
        setSetupStatus("⚠️ Escribe el nombre de la nueva categoría.");
        nameInput?.focus();
        return;
      }
      if (Object.prototype.hasOwnProperty.call(WORD_BANK, categoryName)) {
        setSetupStatus("⚠️ Esa categoría ya existe. Usa otro nombre.");
        nameInput?.focus();
        return;
      }

      const entries = parseWordEntries(wordsInput?.value || "");
      WORD_BANK[categoryName] = entries;
      if (nameInput) nameInput.value = "";
      if (wordsInput) wordsInput.value = "";
      renderCategories();
      toggleEditMode(true);
      markWordBankDirty(`✅ Categoría agregada: ${categoryName}.`);
    }

    function clearInlineCategoryForm() {
      const nameInput = document.getElementById("newCategoryName");
      const wordsInput = document.getElementById("newCategoryWords");
      if (nameInput) nameInput.value = "";
      if (wordsInput) wordsInput.value = "";
      nameInput?.focus();
      setSetupStatus("Formulario de nueva categoría limpio.");
    }

    function addWordsToCategory(categoryIndex) {
      const categoryName = getCategoryNameByIndex(categoryIndex);
      if (!categoryName) return;

      const input = document.getElementById(`wordInput-${categoryIndex}`);
      const entries = parseWordEntries(input?.value || "");
      if (!entries.length) {
        setSetupStatus("⚠️ Escribe al menos una palabra válida con el formato apple=manzana.");
        input?.focus();
        return;
      }

      const existingClean = new Set(WORD_BANK[categoryName].map(word => cleanWord(getWordEnglish(word))));
      let added = 0;
      entries.forEach(entry => {
        const clean = cleanWord(getWordEnglish(entry));
        if (!clean || existingClean.has(clean)) return;
        WORD_BANK[categoryName].push(entry);
        existingClean.add(clean);
        added += 1;
      });

      if (input) input.value = "";
      renderCategories();
      toggleEditMode(true);
      setTimeout(() => toggleWordAddForm(categoryIndex, true), 0);
      markWordBankDirty(added > 0
        ? `✅ Se agregaron ${added} palabra(s) a ${categoryName}.`
        : "⚠️ Todas las palabras escritas ya estaban en esa categoría."
      );
    }

    function deleteWordFromCategory(categoryIndex, wordIndex) {
      const categoryName = getCategoryNameByIndex(categoryIndex);
      if (!categoryName || !WORD_BANK[categoryName]) return;
      const word = WORD_BANK[categoryName][wordIndex];
      const english = displayWord(getWordEnglish(word));
      const spanish = getWordSpanish(word);
      const label = spanish ? `${english} = ${spanish}` : english;

      WORD_BANK[categoryName].splice(wordIndex, 1);
      renderCategories();
      toggleEditMode(true);
      markWordBankDirty(`🗑️ Palabra eliminada de ${categoryName}: ${label}.`);
    }

    function deleteCategory(categoryIndex) {
      const categoryName = getCategoryNameByIndex(categoryIndex);
      if (!categoryName || !Object.prototype.hasOwnProperty.call(WORD_BANK, categoryName)) return;
      const deletedCount = Array.isArray(WORD_BANK[categoryName]) ? WORD_BANK[categoryName].length : 0;
      delete WORD_BANK[categoryName];
      renderCategories();
      toggleEditMode(true);
      markWordBankDirty(`🗑️ Categoría eliminada: ${categoryName} (${deletedCount} palabra(s)).`);
    }

    function toggleCategoryWords(categoryInputId) {
      const categoryInput = document.getElementById(categoryInputId);
      if (!categoryInput) return;
      const card = categoryInput.closest(".category-card");
      if (!card) return;
      const categoryName = categoryInput.dataset.category || card.dataset.category;
      hangmanLazySetCategorySelected(categoryName, categoryInput.checked);
      card.querySelectorAll(".word-check").forEach(input => input.checked = categoryInput.checked);
      categoryInput.indeterminate = false;
      updateCategoryCardVisual(card);
      updateSetupSummary();
    }

    function updateCategoryState(categoryInputId) {
      const categoryInput = document.getElementById(categoryInputId);
      if (!categoryInput) return;
      const card = categoryInput.closest(".category-card");
      if (!card) return;
      card.querySelectorAll(".word-check").forEach(input => {
        const categoryName = input.dataset.category || card.dataset.category;
        const word = { en: input.dataset.display || "", es: input.dataset.translation || "" };
        const key = hangmanLazyWordKey(categoryName, word);
        if (input.checked) HANGMAN_LAZY_SELECTED_WORD_KEYS.add(key);
        else HANGMAN_LAZY_SELECTED_WORD_KEYS.delete(key);
      });
      updateCategoryCardVisual(card);
      updateSetupSummary();
    }

    function updateCategoryCardVisual(card) {
      if (!card) return;
      const categoryName = card.dataset.category || "";
      const words = WORD_BANK[categoryName] || [];
      const selected = words.filter(word => HANGMAN_LAZY_SELECTED_WORD_KEYS.has(hangmanLazyWordKey(categoryName, word))).length;
      const categoryInput = card.querySelector(".category-check");
      const count = card.querySelector(".selected-count");
      if (categoryInput) {
        categoryInput.checked = words.length > 0 && selected === words.length;
        categoryInput.indeterminate = selected > 0 && selected < words.length;
      }
      if (count) count.textContent = selected;
      card.classList.toggle("has-selected", selected > 0);
    }

    function toggleCategoryVisibility(button) {
      const grid = button.closest(".category-card").querySelector(".word-chip-grid");
      grid.style.display = grid.style.display === "none" ? "grid" : "none";
    }

    function collapseAllCategories() {
      document.querySelectorAll(".word-chip-grid").forEach(grid => grid.style.display = "none");
    }

    function selectAllWords(checked) {
      HANGMAN_LAZY_SELECTED_WORD_KEYS.clear();
      if (checked) {
        Object.keys(WORD_BANK || {}).forEach(categoryName => {
          (WORD_BANK[categoryName] || []).forEach(word => HANGMAN_LAZY_SELECTED_WORD_KEYS.add(hangmanLazyWordKey(categoryName, word)));
        });
      }
      document.querySelectorAll(".category-check, .word-check, .level-check").forEach(input => {
        input.checked = checked;
        input.indeterminate = false;
      });
      document.querySelectorAll(".category-card").forEach(updateCategoryCardVisual);
      syncAllLevelStates();
      updateSetupSummary();
    }

    function clearCustomWords() {
      document.getElementById("customWords").value = "";
      updateSetupSummary();
    }

    function collectSelectedWords() {
      const selected = [];
      Object.keys(WORD_BANK || {}).forEach(categoryName => {
        (WORD_BANK[categoryName] || []).forEach(word => {
          if (!HANGMAN_LAZY_SELECTED_WORD_KEYS.has(hangmanLazyWordKey(categoryName, word))) return;
          const english = getWordEnglish(word);
          const spanish = getWordSpanish(word);
          selected.push({
            display: displayWord(english),
            clean: cleanWord(english),
            source: categoryName,
            translation: spanish || ""
          });
        });
      });
      return dedupeWords([...selected, ...parseCustomWords()]);
    }

    function collectPoolForRandom() {
      const selected = collectSelectedWords();
      if (selected.length > 0) return selected;
      return dedupeWords([...getAllBankWords(), ...parseCustomWords()]);
    }

    function getConfiguredWords() {
      const mode = document.getElementById("wordMode").value;
      if (mode === "manual") return collectSelectedWords();

      const amount = Number(mode.replace("random", ""));
      const pool = collectPoolForRandom();
      return shuffle(pool).slice(0, Math.min(amount, pool.length));
    }

    function getSelectedPlayerMode() {
      return Number(document.getElementById("playerMode")?.value || 1) === 2 ? 2 : 1;
    }

    function resetPlayerScores() {
      playerScores = {
        1: { correct: 0, missed: 0 },
        2: { correct: 0, missed: 0 }
      };
    }

    function getCurrentPlayer() {
      const current = getCurrentWord();
      return Number(current?.player || 1);
    }

    function splitWordsForTwoPlayers(words) {
      const shuffledWords = shuffle(words).map(word => ({ ...word }));
      let excluded = null;
      if (shuffledWords.length % 2 === 1) {
        excluded = shuffledWords.pop();
      }

      const half = shuffledWords.length / 2;
      const playerOneWords = shuffledWords.slice(0, half).map(word => ({ ...word, player: 1 }));
      const playerTwoWords = shuffledWords.slice(half).map(word => ({ ...word, player: 2 }));
      const interleaved = [];

      for (let i = 0; i < half; i++) {
        interleaved.push(playerOneWords[i]);
        interleaved.push(playerTwoWords[i]);
      }

      return {
        gameWords: interleaved,
        counts: { 1: playerOneWords.length, 2: playerTwoWords.length },
        excluded
      };
    }

    function registerPlayerCorrect() {
      if (playerMode !== 2) return;
      const player = getCurrentPlayer();
      if (!playerScores[player]) return;
      playerScores[player].correct += 1;
    }

    function registerPlayerMissed() {
      if (playerMode !== 2) return;
      const player = getCurrentPlayer();
      if (!playerScores[player]) return;
      playerScores[player].missed += 1;
    }

    function getPlayerScoreText() {
      return `J1 ✅ ${playerScores[1].correct} · ❌ ${playerScores[1].missed} | J2 ✅ ${playerScores[2].correct} · ❌ ${playerScores[2].missed}`;
    }

    function updateSetupSummary() {
      const manualSelected = collectSelectedWords().length;
      const randomPool = collectPoolForRandom().length;
      const mode = document.getElementById("wordMode").value;
      const selectedPlayerMode = getSelectedPlayerMode();
      const lives = document.getElementById("livesSelect").value;
      const timer = document.getElementById("timerEnabled").checked ? "ON" : "OFF";
      const repeatMissed = document.getElementById("repeatMissedWords")?.checked ? "ON" : "OFF";
      const countdownValue = Number(document.getElementById("countdownSelect")?.value || 60);
      const countdownText = `${Math.round(countdownValue / 60)} min`;

      let modeText = "Usar palabras marcadas";
      let finalCount = manualSelected;
      if (mode !== "manual") {
        const amount = Number(mode.replace("random", ""));
        finalCount = Math.min(amount, randomPool);
        modeText = `Azar: ${finalCount} de ${randomPool} disponibles`;
      }

      const splitSummary = document.getElementById("playerSplitSummary");
      if (selectedPlayerMode === 2) {
        const playableCount = finalCount % 2 === 0 ? finalCount : finalCount - 1;
        const excludedCount = finalCount % 2;
        const eachPlayerCount = Math.max(0, playableCount / 2);
        document.getElementById("setupSummary").textContent = `Seleccionadas manualmente: ${manualSelected} · Se jugarán: ${playableCount}${excludedCount ? " · Fuera por impar: 1" : ""}`;
        if (splitSummary) {
          splitSummary.style.display = "block";
          splitSummary.textContent = `Modo 2 jugadores: Jugador 1: ${eachPlayerCount} palabras · Jugador 2: ${eachPlayerCount} palabras${excludedCount ? " · 1 palabra queda fuera" : ""}`;
        }
        const modeSummary = document.getElementById("setupModeSummary");
        if (modeSummary) modeSummary.textContent = `Modo: ${modeText} · Jugadores: 2 · Vidas: ${lives} · Timer: ${timer} · Cuenta atrás: ${countdownText} · Repetir no adivinadas: ${repeatMissed}`;
      } else {
        document.getElementById("setupSummary").textContent = `Seleccionadas manualmente: ${manualSelected} · Se jugarán: ${finalCount}`;
        if (splitSummary) splitSummary.style.display = "none";
        const modeSummary = document.getElementById("setupModeSummary");
        if (modeSummary) modeSummary.textContent = `Modo: ${modeText} · Vidas: ${lives} · Timer: ${timer} · Cuenta atrás: ${countdownText} · Repetir no adivinadas: ${repeatMissed}`;
      }
    }

    function getCategoryHintEnabled() {
      const input = document.getElementById("categoryHintEnabled");
      return input ? input.checked : showCategoryHint;
    }

    function syncCategoryHintSetting() {
      showCategoryHint = getCategoryHintEnabled();
      if (playerMode === 2 && twoPlayerState) {
        [1, 2].forEach(player => renderTwoPlayerWordSlots(player));
      } else if (gameStarted && gameWords.length) {
        renderWordSlots();
      }
    }

    function getCategoryHintText(current) {
      if (!current || !current.source || current.source === "Custom") return "";
      const raw = String(current.source || "");
      if (typeof getCategoryDisplayNamePatched === "function") return getCategoryDisplayNamePatched(raw);
      return raw.includes("__WB_LEVEL__") ? raw.split("__WB_LEVEL__").pop().trim() : raw.trim();
    }

    function updateCategoryHintView(elementId, current) {
      const hint = document.getElementById(elementId);
      if (!hint) return;
      const text = showCategoryHint ? getCategoryHintText(current) : "";
      if (text) {
        hint.textContent = text;
        hint.hidden = false;
      } else {
        hint.textContent = "";
        hint.hidden = true;
      }
    }

    function updateWordSlotFit(slots, display) {
      if (!slots) return;
      const visibleChars = String(display || "").replace(/[\s\-]/g, "").length;
      slots.classList.remove("normal-word", "long-word", "very-long-word");
      if (visibleChars >= 19) {
        slots.classList.add("very-long-word");
      } else if (visibleChars >= 13) {
        slots.classList.add("long-word");
      } else {
        slots.classList.add("normal-word");
      }
    }

    function buildWordNote(current, correctText) {
      return "";
    }

    function syncSoundSetting() {
      soundEnabled = document.getElementById("soundEnabled").checked;
      updateSoundButton();
    }

    function startConfiguredGame() {
      const selected = getConfiguredWords();
      if (!selected.length) {
        setSetupStatus("⚠️ Selecciona palabras, categorías o agrega custom words.");
        return;
      }

      playerMode = getSelectedPlayerMode();
      resetPlayerScores();
      playerWordCounts = { 1: 0, 2: 0 };
      excludedOddWord = null;
      twoPlayerState = null;
      twoPlayerOriginalWords = null;

      if (playerMode === 2) {
        startTwoPlayerGame(selected);
        return;
      }

      gameWords = shuffle(selected);
      currentIndex = 0;
      correctWords = 0;
      missedWords = 0;
      totalLives = Number(document.getElementById("livesSelect").value) || 3;
      remainingLives = totalLives;
      timerEnabled = document.getElementById("timerEnabled").checked;
      countdownSeconds = Number(document.getElementById("countdownSelect")?.value || 60);
      repeatMissedWords = document.getElementById("repeatMissedWords")?.checked ?? true;
      soundEnabled = document.getElementById("soundEnabled").checked;
      showCategoryHint = getCategoryHintEnabled();
      gameStarted = true;
      wordLocked = false;

      initAudio();
      hideSetup();
      hideFinal();
      hideRoundOverlay();
      renderGameLayout();
      startTimer();
      loadCurrentWord();
      setStatus("Juego iniciado. Selecciona letras para adivinar la palabra.");
      toggleMenu(false);
      playTone(520, 0.08);
      playTone(700, 0.09, "triangle", 0.08);
    }

    function buildTwoPlayerSplit(words) {
      const shuffledWords = shuffle(words).map(word => ({ ...word }));
      let excluded = null;
      if (shuffledWords.length % 2 === 1) {
        excluded = shuffledWords.pop();
      }
      const half = shuffledWords.length / 2;
      const playerOneWords = shuffledWords.slice(0, half).map(word => ({ ...word, player: 1 }));
      const playerTwoWords = shuffledWords.slice(half).map(word => ({ ...word, player: 2 }));
      return {
        playerOneWords,
        playerTwoWords,
        counts: { 1: playerOneWords.length, 2: playerTwoWords.length },
        excluded
      };
    }

    function startTwoPlayerGame(selected) {
      const split = buildTwoPlayerSplit(selected);
      if (!split.playerOneWords.length || !split.playerTwoWords.length) {
        setSetupStatus("⚠️ Para 2 jugadores necesitas al menos 2 palabras válidas. Si solo hay 1, queda fuera por ser impar.");
        return;
      }

      totalLives = Number(document.getElementById("livesSelect").value) || 3;
      timerEnabled = document.getElementById("timerEnabled").checked;
      countdownSeconds = Number(document.getElementById("countdownSelect")?.value || 60);
      repeatMissedWords = document.getElementById("repeatMissedWords")?.checked ?? true;
      soundEnabled = document.getElementById("soundEnabled").checked;
      showCategoryHint = getCategoryHintEnabled();
      playerWordCounts = split.counts;
      excludedOddWord = split.excluded;
      correctWords = 0;
      missedWords = 0;
      currentIndex = 0;
      remainingLives = totalLives;
      wordLocked = false;
      gameStarted = true;
      resetPlayerScores();

      twoPlayerOriginalWords = {
        1: split.playerOneWords.map(word => ({ ...word, result: undefined })),
        2: split.playerTwoWords.map(word => ({ ...word, result: undefined }))
      };
      gameWords = [...twoPlayerOriginalWords[1], ...twoPlayerOriginalWords[2]];
      twoPlayerState = createTwoPlayerState(twoPlayerOriginalWords[1], twoPlayerOriginalWords[2]);

      initAudio();
      hideSetup();
      hideFinal();
      hideRoundOverlay();
      renderTwoPlayerLayout();
      startTimer();
      loadTwoPlayerWords();
      const excludedText = excludedOddWord ? " Una palabra quedó fuera porque la cantidad era impar." : "";
      setStatus(`Modo competencia iniciado: J1 ${playerWordCounts[1]} palabras · J2 ${playerWordCounts[2]} palabras.${excludedText}`);
      toggleMenu(false);
      playTone(520, 0.08);
      playTone(700, 0.09, "triangle", 0.08);
    }

    function createTwoPlayerState(playerOneWords, playerTwoWords) {
      const makeState = (player, words) => ({
        player,
        words: words.map(word => ({ ...word, result: undefined })),
        currentIndex: 0,
        guessedLetters: new Set(),
        correct: 0,
        missed: 0,
        wrongCount: 0,
        startingWrongCount: 0,
        totalLives,
        remainingLives: totalLives,
        locked: false,
        done: false,
        roundDeadline: null,
        advanceTimer: null
      });
      return {
        1: makeState(1, playerOneWords),
        2: makeState(2, playerTwoWords)
      };
    }

    function hangmanSvgForPlayer(player) {
      const prefix = `p${player}-`;
      return `
        <svg viewBox="0 0 300 320" aria-label="Ahorcado jugador ${player}">
          <path id="${prefix}gallowsBase" class="gallows draw-piece" d="M52 304 H244" />
          <path id="${prefix}gallowsPole" class="gallows draw-piece" d="M86 304 V42" />
          <path id="${prefix}gallowsTop" class="gallows draw-piece" d="M86 42 H198" />
          <g id="${prefix}ropeGroup" class="rope-group">
            <path class="rope" d="M198 43 C192 50 204 57 198 64 C192 71 204 78 198 85 C195 91 201 96 198 101" />
            <path class="rope-fiber" d="M192 53 L203 59" />
            <path class="rope-fiber" d="M193 70 L203 76" />
            <path class="rope-fiber" d="M190 87 L204 95" />
          </g>
          <circle id="${prefix}partHead" class="body-part" cx="198" cy="129" r="21" />
          <path id="${prefix}faceLeft" class="face-detail" d="M190 124 l8 8 M198 124 l-8 8" />
          <path id="${prefix}faceRight" class="face-detail" d="M206 124 l8 8 M214 124 l-8 8" />
          <path id="${prefix}partBody" class="body-part" d="M198 151 V196" />
          <path id="${prefix}partArmLeft" class="body-part" d="M198 162 L162 184" />
          <path id="${prefix}partArmRight" class="body-part" d="M198 162 L234 184" />
          <path id="${prefix}partLegLeft" class="body-part" d="M198 196 L166 235" />
          <path id="${prefix}partLegRight" class="body-part" d="M198 196 L230 235" />
        </svg>
      `;
    }

    function renderTwoPlayerLayout() {
      document.body.classList.add("two-player-mode");
      const gameCard = document.getElementById("gameCard");
      gameCard.className = "game-card two-player-card";
      gameCard.innerHTML = `
        <div class="game-header">
          <div>
            <h1 class="game-title">🏆 Hangman Competition</h1>
            <div class="game-subtitle">Modo 2 jugadores: juegos independientes al mismo tiempo</div>
          </div>
          <div class="hud-row">
            <div class="hud-pill" id="gameProgressHud">J1: 1 / 1 · J2: 1 / 1</div>
            <div class="hud-pill" id="gameLivesHud">Vidas: —</div>
            <div class="hud-pill" id="gameTimerHud">Cuenta atrás: —</div>
          </div>
        </div>

        <div class="two-player-arena">
          ${renderPlayerPanel(1)}
          ${renderPlayerPanel(2)}
        </div>
      `;
      renderTwoPlayerKeyboards();
      updateSoundButton();
    }

    function renderPlayerLettersStack(player) {
      return `
        <div class="letters-stack player-letters-stack">
          <div class="category-hint" id="p${player}CategoryHint" hidden></div>
          <div class="keyboard" id="p${player}Keyboard"></div>
        </div>
      `;
    }

    function renderPlayerPanel(player) {
      return `
        <section class="player-panel player-${player}" id="p${player}Panel">
          <div class="player-panel-head">
            <div>
              <h2 class="player-title">Jugador ${player}</h2>
              <div class="player-subtitle" id="p${player}Status">Preparado</div>
            </div>
            <div class="player-hud-row">
              <span class="player-hud-pill" id="p${player}Progress">Palabra 1 / 1</span>
              <span class="player-hud-pill" id="p${player}Lives">Vidas: —</span>
              <span class="player-hud-pill" id="p${player}Timer">00:00</span>
              <span class="player-hud-pill" id="p${player}Score">✅ 0 · ❌ 0</span>
            </div>
          </div>

          <div class="player-play-zone">
            <section class="word-board word-board-wide player-word-board">
              <div class="word-slots" id="p${player}WordSlots"></div>
            </section>
            <div class="player-main-row">
              ${player === 1 ? `
                ${renderPlayerLettersStack(player)}
                <div class="hangman-svg-wrap">
                  ${hangmanSvgForPlayer(player)}
                </div>
              ` : `
                <div class="hangman-svg-wrap">
                  ${hangmanSvgForPlayer(player)}
                </div>
                ${renderPlayerLettersStack(player)}
              `}
            </div>
          </div>
        </section>
      `;
    }

    function renderTwoPlayerKeyboards() {
      [1, 2].forEach(renderKeyboardForPlayer);
    }

    function renderKeyboardForPlayer(player) {
      const keyboard = document.getElementById(`p${player}Keyboard`);
      if (!keyboard) return;
      keyboard.innerHTML = "";
      ALPHABET.split("").forEach(letter => {
        const button = document.createElement("button");
        button.className = "letter-btn";
        button.type = "button";
        button.textContent = letter;
        button.dataset.letter = letter;
        button.id = `p${player}Key-${letter}`;
        button.addEventListener("click", () => guessLetterForPlayer(player, letter));
        keyboard.appendChild(button);
      });
      fillKeyboardPlaceholders(keyboard);
    }

    function loadTwoPlayerWords() {
      [1, 2].forEach(loadPlayerWord);
      updateHud();
      renderRoundList();
    }

    function loadPlayerWord(player) {
      const state = twoPlayerState?.[player];
      if (!state) return;
      clearTimeout(state.advanceTimer);

      if (state.currentIndex >= state.words.length || state.remainingLives <= 0) {
        state.done = true;
        state.locked = true;
        renderPlayerFinished(player);
        updateHud();
        renderRoundList();
        checkTwoPlayerFinished();
        return;
      }

      state.guessedLetters = new Set();
      state.startingWrongCount = getTwoPlayerStartWrongCount(player);
      state.wrongCount = state.startingWrongCount;
      state.locked = false;
      state.done = false;
      resetPlayerRoundCountdown(player);
      renderKeyboardForPlayer(player);
      renderTwoPlayerWordSlots(player);
      updateHangmanForPlayer(player);
      updatePlayerPanelHud(player);
      setPlayerStatus(player, `Palabra ${state.currentIndex + 1} de ${state.words.length}`);
    }

    function getTwoPlayerStartWrongCount(player) {
      const state = twoPlayerState?.[player];
      if (!state || !state.words.length) return 0;
      const progressRatio = state.currentIndex / state.words.length;
      if (progressRatio >= 0.80) return 6;
      if (progressRatio >= 0.60) return 5;
      if (progressRatio >= 0.30) return 3;
      return 1;
    }

    function getCurrentTwoPlayerWord(player) {
      const state = twoPlayerState?.[player];
      return state?.words[state.currentIndex] || { display: "", clean: "" };
    }

    function getTwoPlayerCorrectLetters(player) {
      const state = twoPlayerState?.[player];
      const current = getCurrentTwoPlayerWord(player);
      if (!state) return [];
      return Array.from(state.guessedLetters).filter(letter => current.clean.includes(letter));
    }

    function guessLetterForPlayer(player, letter) {
      const state = twoPlayerState?.[player];
      if (!gameStarted || !state || state.done || state.locked || !letter || state.guessedLetters.has(letter)) return;

      initAudio();
      state.guessedLetters.add(letter);
      const current = getCurrentTwoPlayerWord(player);
      const isCorrect = current.clean.includes(letter);
      const button = document.getElementById(`p${player}Key-${letter}`);

      if (button) {
        button.disabled = true;
        button.classList.add(isCorrect ? "correct" : "wrong");
      }

      if (isCorrect) {
        playTone(760, 0.09, "triangle", 0.07);
      } else {
        state.wrongCount += 1;
        playTone(190, 0.12, "sawtooth", 0.055);
        shakePlayerPanel(player);
      }

      renderTwoPlayerWordSlots(player);
      updateHangmanForPlayer(player);
      updateHud();

      if (isTwoPlayerWordSolved(player)) {
        completeTwoPlayerWord(player);
        return;
      }

      if (state.wrongCount >= MAX_WRONG) {
        missTwoPlayerWord(player, "❌ Palabra no completada.");
      }
    }

    function isTwoPlayerWordSolved(player) {
      const current = getCurrentTwoPlayerWord(player);
      const state = twoPlayerState?.[player];
      if (!state) return false;
      return current.clean.split("").every(char => !/[A-Z]/.test(char) || state.guessedLetters.has(char));
    }

    function completeTwoPlayerWord(player) {
      const state = twoPlayerState[player];
      const current = getCurrentTwoPlayerWord(player);
      current.result = "done";
      state.correct += 1;
      playerScores[player].correct += 1;
      correctWords += 1;
      state.locked = true;
      revealTwoPlayerWordSlots(player);
      setPlayerStatus(player, "✅ GOOD JOB!");
      setStatus(`Jugador ${player} completó una palabra.`);
      playSuccessSound();
      launchConfetti(10);
      state.advanceTimer = setTimeout(() => advanceTwoPlayer(player, false), 750);
    }

    function missTwoPlayerWord(player, message = "❌ Perdiste una vida.") {
      const state = twoPlayerState[player];
      const current = getCurrentTwoPlayerWord(player);
      current.result = "missed";
      state.missed += 1;
      playerScores[player].missed += 1;
      missedWords += 1;
      state.remainingLives -= 1;
      state.locked = true;
      state.wrongCount = MAX_WRONG;
      revealTwoPlayerWordSlots(player, true);
      updateHangmanForPlayer(player);
      updateHud();
      playFailSound();

      if (state.remainingLives <= 0) {
        state.done = true;
        setPlayerStatus(player, "GAME OVER");
        disablePlayerKeyboard(player);
        setStatus(`Jugador ${player} se quedó sin vidas.`);
        checkTwoPlayerFinished();
        return;
      }

      setPlayerStatus(player, message);
      setStatus(`Jugador ${player}: ${message}`);
      state.advanceTimer = setTimeout(() => advanceTwoPlayer(player, true), 950);
    }

    function advanceTwoPlayer(player, wasMissed) {
      const state = twoPlayerState?.[player];
      if (!state || state.done) return;

      if (wasMissed && repeatMissedWords && state.remainingLives > 0) {
        const [wordToRepeat] = state.words.splice(state.currentIndex, 1);
        wordToRepeat.result = undefined;
        state.words.push(wordToRepeat);
      } else {
        state.currentIndex += 1;
      }

      if (state.currentIndex >= state.words.length) {
        state.done = true;
        state.locked = true;
        renderPlayerFinished(player);
        updateHud();
        renderRoundList();
        checkTwoPlayerFinished();
        return;
      }

      loadPlayerWord(player);
      updateHud();
      renderRoundList();
    }

    function renderTwoPlayerWordSlots(player, forceReveal = false) {
      const state = twoPlayerState?.[player];
      const slots = document.getElementById(`p${player}WordSlots`);
      const note = document.getElementById(`p${player}WordNote`);
      if (!state || !slots) return;
      const current = getCurrentTwoPlayerWord(player);
      updateCategoryHintView(`p${player}CategoryHint`, current);
      slots.innerHTML = "";

      const display = current.display || current.clean;
      updateWordSlotFit(slots, display);
      display.split("").forEach(char => {
        const span = document.createElement("span");
        const normalizedChar = cleanWord(char);
        if (char === " " || char === "-") {
          span.className = "slot separator";
          span.textContent = char === "-" ? "-" : " ";
        } else if (!/[A-Z0-9]/.test(normalizedChar)) {
          span.className = "slot separator";
          span.textContent = char;
        } else {
          const shouldShow = forceReveal || state.guessedLetters.has(normalizedChar) || /[0-9]/.test(normalizedChar);
          span.className = `slot${shouldShow ? " revealed" : ""}`;
          span.textContent = shouldShow ? char : "";
        }
        slots.appendChild(span);
      });

      const correct = getTwoPlayerCorrectLetters(player).join(", ") || "—";
      if (note) note.textContent = buildWordNote(current, correct);
    }

    function revealTwoPlayerWordSlots(player, isFailure = false) {
      renderTwoPlayerWordSlots(player, true);
      if (isFailure) {
        const note = document.getElementById(`p${player}WordNote`);
        if (note) note.textContent = `La palabra era: ${getCurrentTwoPlayerWord(player).display}`;
      }
    }

    function updateHangmanForPlayer(player) {
      const state = twoPlayerState?.[player];
      if (!state) return;
      const prefix = `p${player}-`;
      const orderedParts = [
        "gallowsBase",
        "gallowsPole",
        "gallowsTop",
        "ropeGroup",
        "partHead",
        "partBody",
        "partArmLeft",
        "partArmRight",
        "partLegLeft",
        "partLegRight"
      ];

      orderedParts.forEach((id, index) => {
        const part = document.getElementById(`${prefix}${id}`);
        if (part) part.classList.toggle("show", state.wrongCount > index);
      });

      const faceLeft = document.getElementById(`${prefix}faceLeft`);
      const faceRight = document.getElementById(`${prefix}faceRight`);
      if (faceLeft) faceLeft.classList.toggle("show", state.wrongCount >= MAX_WRONG);
      if (faceRight) faceRight.classList.toggle("show", state.wrongCount >= MAX_WRONG);
    }

    function renderPlayerFinished(player) {
      const panel = document.getElementById(`p${player}Panel`);
      const state = twoPlayerState?.[player];
      if (!panel || !state) return;
      panel.classList.add("done");
      const keyboard = document.getElementById(`p${player}Keyboard`);
      if (keyboard) keyboard.innerHTML = `<div class="player-finished-message">Jugador ${player} terminó.<br>✅ ${state.correct} · ❌ ${state.missed}</div>`;
      const note = document.getElementById(`p${player}WordNote`);
      if (note) note.textContent = state.remainingLives <= 0 ? "Sin vidas disponibles." : "Todas sus palabras fueron jugadas.";
      setPlayerStatus(player, state.remainingLives <= 0 ? "GAME OVER" : "TERMINADO");
      disablePlayerKeyboard(player);
    }

    function disablePlayerKeyboard(player) {
      document.querySelectorAll(`#p${player}Keyboard .letter-btn`).forEach(button => button.disabled = true);
    }

    function setPlayerStatus(player, text) {
      const status = document.getElementById(`p${player}Status`);
      if (status) status.textContent = text;
    }

    function playerHearts(player) {
      const state = twoPlayerState?.[player];
      if (!state) return "—";
      return "❤️".repeat(Math.max(0, state.remainingLives)) + "♡".repeat(Math.max(0, state.totalLives - state.remainingLives));
    }

    function playerProgressText(player) {
      const state = twoPlayerState?.[player];
      if (!state || !state.words.length) return `J${player}: 0 / 0`;
      const current = state.done ? state.words.length : Math.min(state.currentIndex + 1, state.words.length);
      return `J${player}: ${current} / ${state.words.length}`;
    }

    function roundRemainingMsForPlayer(player) {
      const state = twoPlayerState?.[player];
      if (!timerEnabled || !state || !state.roundDeadline || state.done || state.locked) return 0;
      return Math.max(0, state.roundDeadline - Date.now());
    }

    function updatePlayerPanelHud(player) {
      const state = twoPlayerState?.[player];
      if (!state) return;
      const panel = document.getElementById(`p${player}Panel`);
      if (panel) panel.classList.toggle("done", state.done);
      const progress = document.getElementById(`p${player}Progress`);
      const lives = document.getElementById(`p${player}Lives`);
      const timer = document.getElementById(`p${player}Timer`);
      const score = document.getElementById(`p${player}Score`);
      if (progress) progress.textContent = playerProgressText(player).replace(`J${player}:`, "Palabra");
      if (lives) lives.textContent = `Vidas: ${playerHearts(player)}`;
      if (timer) timer.textContent = timerEnabled ? `⏱ ${formatTime(roundRemainingMsForPlayer(player))}` : "⏱ OFF";
      if (score) score.textContent = `✅ ${state.correct} · ❌ ${state.missed}`;
    }

    function updateTwoPlayerHud() {
      if (!twoPlayerState) return;
      [1, 2].forEach(updatePlayerPanelHud);
      const progressText = `${playerProgressText(1)} · ${playerProgressText(2)}`;
      const livesText = `J1 ${playerHearts(1)} · J2 ${playerHearts(2)}`;
      const timerText = timerEnabled
        ? `J1 ${formatTime(roundRemainingMsForPlayer(1))} · J2 ${formatTime(roundRemainingMsForPlayer(2))}`
        : "Cuenta atrás: OFF";
      const scoreText = getTwoPlayerScoreText();
      const playerBox = document.getElementById("playerBox");
      if (playerBox) playerBox.style.display = "block";

      const ids = [
        ["progressBox", progressText],
        ["playerBox", "Competencia simultánea"],
        ["livesBox", `Vidas: ${livesText}`],
        ["scoreBox", scoreText],
        ["timerBox", timerText],
        ["gameProgressHud", progressText],
        ["gameLivesHud", `Vidas: ${livesText}`],
        ["gameTimerHud", timerText]
      ];
      ids.forEach(([id, text]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      });
    }

    function getTwoPlayerScoreText() {
      const p1 = twoPlayerState?.[1] || { correct: 0, missed: 0 };
      const p2 = twoPlayerState?.[2] || { correct: 0, missed: 0 };
      return `J1 ✅ ${p1.correct} · ❌ ${p1.missed} | J2 ✅ ${p2.correct} · ❌ ${p2.missed}`;
    }

    function getCompetitionResultText() {
      const p1 = twoPlayerState?.[1] || { correct: 0, missed: 0 };
      const p2 = twoPlayerState?.[2] || { correct: 0, missed: 0 };
      if (p1.correct > p2.correct) return "Ganador: Jugador 1 🏆";
      if (p2.correct > p1.correct) return "Ganador: Jugador 2 🏆";
      if (p1.missed < p2.missed) return "Empate en correctas. Gana Jugador 1 por menos fallos 🏆";
      if (p2.missed < p1.missed) return "Empate en correctas. Gana Jugador 2 por menos fallos 🏆";
      return "Resultado: empate 🤝";
    }

    function resetPlayerRoundCountdown(player) {
      const state = twoPlayerState?.[player];
      if (!state) return;
      state.roundDeadline = timerEnabled ? Date.now() + countdownSeconds * 1000 : null;
    }

    function resetTwoPlayerCountdowns() {
      [1, 2].forEach(resetPlayerRoundCountdown);
    }

    function handleTwoPlayerTimeout(player) {
      const state = twoPlayerState?.[player];
      if (!gameStarted || !state || state.done || state.locked) return;
      missTwoPlayerWord(player, "⏰ Se acabó el tiempo.");
    }

    function checkTwoPlayerFinished() {
      if (!twoPlayerState || !twoPlayerState[1].done || !twoPlayerState[2].done) return;
      finishTwoPlayerGame();
    }

    function finishTwoPlayerGame() {
      gameStarted = false;
      wordLocked = true;
      stopTimer();
      updateHud();
      renderRoundList();
      const elapsed = formatTime(Date.now() - gameStartTime);
      document.getElementById("finalMessage").textContent = `${getCompetitionResultText()}. ${getTwoPlayerScoreText()}. Tiempo: ${elapsed}.`;
      showFinal();
      playWinSound();
      launchConfetti(56);
    }

    function restartTwoPlayerGame() {
      if (!twoPlayerOriginalWords) {
        openSetup();
        return;
      }
      hideRoundOverlay();
      hideFinal();
      correctWords = 0;
      missedWords = 0;
      remainingLives = totalLives;
      wordLocked = false;
      gameStarted = true;
      resetPlayerScores();
      twoPlayerState = createTwoPlayerState(twoPlayerOriginalWords[1], twoPlayerOriginalWords[2]);
      gameWords = [...twoPlayerOriginalWords[1], ...twoPlayerOriginalWords[2]].map(word => ({ ...word, result: undefined }));
      renderTwoPlayerLayout();
      startTimer();
      loadTwoPlayerWords();
      setStatus("Nueva competencia iniciada con la misma configuración.");
    }

    function restartTwoPlayerCurrentWords() {
      if (!twoPlayerState || !gameStarted) return;
      [1, 2].forEach(player => {
        const state = twoPlayerState[player];
        if (!state || state.done) return;
        state.guessedLetters = new Set();
        state.wrongCount = state.startingWrongCount;
        state.locked = false;
        resetPlayerRoundCountdown(player);
        renderKeyboardForPlayer(player);
        renderTwoPlayerWordSlots(player);
        updateHangmanForPlayer(player);
        updatePlayerPanelHud(player);
        setPlayerStatus(player, "Palabra reiniciada");
      });
      updateHud();
      setStatus("Se reiniciaron las palabras actuales de ambos jugadores.");
    }

    function revealTwoPlayerCurrentWords() {
      if (!twoPlayerState || !gameStarted) return;
      [1, 2].forEach(player => {
        const state = twoPlayerState[player];
        if (!state || state.done || state.locked) return;
        missTwoPlayerWord(player, "Palabra revelada.");
      });
    }

    function shakePlayerPanel(player) {
      const panel = document.getElementById(`p${player}Panel`);
      if (!panel) return;
      panel.classList.remove("shake-screen");
      void panel.offsetWidth;
      panel.classList.add("shake-screen");
    }

    function renderGameLayout() {
      if (playerMode === 2) {
        renderTwoPlayerLayout();
        return;
      }

      document.body.classList.remove("two-player-mode");
      const gameCard = document.getElementById("gameCard");
      gameCard.className = "game-card";
      gameCard.innerHTML = `
        <div class="game-header">
          <div>
            <h1 class="game-title">🎯 Hangman Vocabulary</h1>
          </div>
          <div class="hud-row">
            <div class="hud-pill" id="gameProgressHud">Palabra 1 / 1</div>
            <div class="hud-pill" id="gameLivesHud">Vidas: ❤️❤️❤️</div>
            <div class="hud-pill" id="gameTimerHud">Cuenta atrás: 01:00</div>
          </div>
        </div>

        <div class="game-main">
          <section class="word-board word-board-wide">
            <div class="word-slots" id="wordSlots"></div>
          </section>

          <section class="panel letters-panel">
            <div class="letters-stack">
              <div class="category-hint" id="categoryHint" hidden></div>
              <div class="keyboard" id="keyboard"></div>
            </div>
          </section>

          <section class="panel hangman-panel">
            <div class="hangman-svg-wrap">
              <svg viewBox="0 0 300 320" aria-label="Ahorcado">
                <path id="gallowsBase" class="gallows draw-piece" d="M52 304 H244" />
                <path id="gallowsPole" class="gallows draw-piece" d="M86 304 V42" />
                <path id="gallowsTop" class="gallows draw-piece" d="M86 42 H198" />
                <g id="ropeGroup" class="rope-group">
                  <path class="rope" d="M198 43 C192 50 204 57 198 64 C192 71 204 78 198 85 C195 91 201 96 198 101" />
                  <path class="rope-fiber" d="M192 53 L203 59" />
                  <path class="rope-fiber" d="M193 70 L203 76" />
                  <path class="rope-fiber" d="M190 87 L204 95" />
                </g>
                <circle id="partHead" class="body-part" cx="198" cy="129" r="21" />
                <path id="faceLeft" class="face-detail" d="M190 124 l8 8 M198 124 l-8 8" />
                <path id="faceRight" class="face-detail" d="M206 124 l8 8 M214 124 l-8 8" />
                <path id="partBody" class="body-part" d="M198 151 V196" />
                <path id="partArmLeft" class="body-part" d="M198 162 L162 184" />
                <path id="partArmRight" class="body-part" d="M198 162 L234 184" />
                <path id="partLegLeft" class="body-part" d="M198 196 L166 235" />
                <path id="partLegRight" class="body-part" d="M198 196 L230 235" />
              </svg>
            </div>
          </section>
        </div>
      `;
      renderKeyboard();
      updateSoundButton();
    }

    function fillKeyboardPlaceholders(keyboard) {
      if (!keyboard) return;
      const columns = 5;
      const totalSlots = Math.ceil(ALPHABET.length / columns) * columns;
      for (let i = ALPHABET.length; i < totalSlots; i += 1) {
        const spacer = document.createElement("span");
        spacer.className = "letter-spacer";
        spacer.setAttribute("aria-hidden", "true");
        keyboard.appendChild(spacer);
      }
    }

    function renderKeyboard() {
      const keyboard = document.getElementById("keyboard");
      if (!keyboard) return;
      keyboard.innerHTML = "";
      ALPHABET.split("").forEach(letter => {
        const button = document.createElement("button");
        button.className = "letter-btn";
        button.type = "button";
        button.textContent = letter;
        button.dataset.letter = letter;
        button.addEventListener("click", () => guessLetter(letter));
        keyboard.appendChild(button);
      });
      fillKeyboardPlaceholders(keyboard);
    }

    function getProgressiveStartWrongCount() {
      if (!gameWords.length) return 0;
      const progressRatio = currentIndex / gameWords.length;
      if (progressRatio >= 0.80) return 6;
      if (progressRatio >= 0.60) return 5;
      if (progressRatio >= 0.30) return 3;
      return 1;
    }

    function loadCurrentWord() {
      if (playerMode === 2) {
        loadTwoPlayerWords();
        return;
      }
      if (!gameWords.length) return;
      if (currentIndex >= gameWords.length) {
        finishGame();
        return;
      }

      guessedLetters = new Set();
      startingWrongCount = getProgressiveStartWrongCount();
      wrongCount = startingWrongCount;
      wordLocked = false;
      resetRoundCountdown();
      renderKeyboard();
      renderWordSlots();
      updateHangman();
      updateHud();
      renderRoundList();
      setStatus(`Palabra ${currentIndex + 1} de ${gameWords.length}.`);
    }

    function getCurrentWord() {
      return gameWords[currentIndex] || { display: "", clean: "" };
    }

    function getWrongLetters() {
      const current = getCurrentWord();
      return Array.from(guessedLetters).filter(letter => !current.clean.includes(letter));
    }

    function getCorrectLetters() {
      const current = getCurrentWord();
      return Array.from(guessedLetters).filter(letter => current.clean.includes(letter));
    }

    function guessLetter(letter) {
      if (playerMode === 2) return;
      if (!gameStarted || wordLocked || !letter || guessedLetters.has(letter)) return;

      initAudio();
      guessedLetters.add(letter);
      const current = getCurrentWord();
      const isCorrect = current.clean.includes(letter);
      const button = document.querySelector(`.letter-btn[data-letter="${letter}"]`);

      if (button) {
        button.disabled = true;
        button.classList.add(isCorrect ? "correct" : "wrong");
      }

      if (isCorrect) {
        playTone(760, 0.09, "triangle", 0.07);
      } else {
        wrongCount += 1;
        playTone(190, 0.12, "sawtooth", 0.055);
        shakeGameCard();
      }

      renderWordSlots();
      updateHangman();
      updateHud();

      if (isWordSolved()) {
        correctWords += 1;
        wordLocked = true;
        revealWordSlots();
        setStatus("✅ Good job. Palabra completada.");
        playSuccessSound();
        setTimeout(showGoodJob, 500);
        return;
      }

      if (wrongCount >= MAX_WRONG) {
        remainingLives -= 1;
        missedWords += 1;
        wordLocked = true;
        if (remainingLives <= 0) {
          revealWordSlots(true);
        } else {
          renderWordSlots(false);
          const note = document.getElementById("wordNote");
          if (note) note.textContent = repeatMissedWords ? "Palabra no completada. Inténtala nuevamente al final." : "Palabra no completada.";
        }
        updateHud();
        setStatus("❌ Perdiste una vida.");
        playFailSound();
        setTimeout(showMissedWord, 550);
      }
    }

    function isWordSolved() {
      const current = getCurrentWord();
      return current.clean.split("").every(char => !/[A-Z]/.test(char) || guessedLetters.has(char));
    }

    function renderWordSlots(forceReveal = false) {
      const slots = document.getElementById("wordSlots");
      const note = document.getElementById("wordNote");
      if (!slots) return;
      const current = getCurrentWord();
      updateCategoryHintView("categoryHint", current);
      slots.innerHTML = "";

      const display = current.display || current.clean;
      updateWordSlotFit(slots, display);
      display.split("").forEach(char => {
        const span = document.createElement("span");
        const normalizedChar = cleanWord(char);
        if (char === " " || char === "-") {
          span.className = "slot separator";
          span.textContent = char === "-" ? "-" : " ";
        } else if (!/[A-Z0-9]/.test(normalizedChar)) {
          span.className = "slot separator";
          span.textContent = char;
        } else {
          const shouldShow = forceReveal || guessedLetters.has(normalizedChar) || /[0-9]/.test(normalizedChar);
          span.className = `slot${shouldShow ? " revealed" : ""}`;
          span.textContent = shouldShow ? char : "";
        }
        slots.appendChild(span);
      });

      const correct = getCorrectLetters().join(", ") || "—";
      if (note) note.textContent = buildWordNote(current, correct);
    }

    function revealWordSlots(isFailure = false) {
      renderWordSlots(true);
      if (isFailure) {
        const note = document.getElementById("wordNote");
        if (note) note.textContent = `La palabra era: ${getCurrentWord().display}`;
      }
    }

    function updateHangman() {
      const orderedParts = [
        "gallowsBase",
        "gallowsPole",
        "gallowsTop",
        "ropeGroup",
        "partHead",
        "partBody",
        "partArmLeft",
        "partArmRight",
        "partLegLeft",
        "partLegRight"
      ];

      orderedParts.forEach((id, index) => {
        const part = document.getElementById(id);
        if (part) part.classList.toggle("show", wrongCount > index);
      });

      const faceLeft = document.getElementById("faceLeft");
      const faceRight = document.getElementById("faceRight");
      if (faceLeft) faceLeft.classList.toggle("show", wrongCount >= MAX_WRONG);
      if (faceRight) faceRight.classList.toggle("show", wrongCount >= MAX_WRONG);
    }

    function hearts() {
      return "❤️".repeat(Math.max(0, remainingLives)) + "♡".repeat(Math.max(0, totalLives - remainingLives));
    }

    function updateHud() {
      if (playerMode === 2 && twoPlayerState) {
        updateTwoPlayerHud();
        return;
      }
      const progressText = gameStarted ? `Palabra: ${Math.min(currentIndex + 1, gameWords.length)} / ${gameWords.length}` : "Palabra: 0 / 0";
      const livesText = gameStarted ? `Vidas: ${hearts()}` : "Vidas: —";
      const scoreText = `Correctas: ${correctWords} · Falladas: ${missedWords}`;
      const timerText = timerEnabled ? `Cuenta atrás: ${formatTime(roundRemainingMs())}` : "Cuenta atrás: OFF";

      const playerBox = document.getElementById("playerBox");
      if (playerBox) playerBox.style.display = "none";

      const ids = [
        ["progressBox", progressText],
        ["livesBox", livesText],
        ["scoreBox", scoreText],
        ["timerBox", timerText],
        ["gameProgressHud", progressText.replace("Palabra:", "Palabra")],
        ["gameLivesHud", livesText],
        ["gameTimerHud", timerText]
      ];
      ids.forEach(([id, text]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      });
    }

    function renderRoundList() {
      const list = document.getElementById("roundList");
      if (!list) return;
      list.innerHTML = "";

      if (playerMode === 2 && twoPlayerState) {
        [1, 2].forEach(player => {
          const state = twoPlayerState[player];
          const header = document.createElement("li");
          header.className = "round-item active";
          header.innerHTML = `<span>Jugador ${player}</span><small>✅ ${state.correct} · ❌ ${state.missed}</small>`;
          list.appendChild(header);
          state.words.forEach((word, index) => {
            const li = document.createElement("li");
            let status = "Pendiente";
            if (word.result === "done") status = "Correcta";
            if (word.result === "missed") status = "Fallada";
            if (index === state.currentIndex && !state.done && gameStarted) status = "Actual";
            li.className = `round-item${index === state.currentIndex && !state.done ? " active" : ""}${word.result === "done" ? " done" : ""}${word.result === "missed" ? " missed" : ""}`;
            li.innerHTML = `<span>Palabra ${index + 1}</span><small>${status}</small>`;
            list.appendChild(li);
          });
        });
        return;
      }

      if (!gameWords.length) {
        list.innerHTML = `<li class="round-item"><span>Sin juego activo</span><small>—</small></li>`;
        return;
      }

      gameWords.forEach((word, index) => {
        const li = document.createElement("li");
        let status = "Pendiente";
        if (index < currentIndex) status = word.result === "missed" ? "Fallada" : "Correcta";
        if (index === currentIndex && gameStarted) status = "Actual";
        li.className = `round-item${index === currentIndex ? " active" : ""}${word.result === "done" ? " done" : ""}${word.result === "missed" ? " missed" : ""}`;
        li.innerHTML = `<span>Palabra ${index + 1}</span><small>${status}</small>`;
        list.appendChild(li);
      });
    }

    function showGoodJob() {
      const current = getCurrentWord();
      current.result = "done";
      const title = document.getElementById("roundTitle");
      const message = document.getElementById("roundMessage");
      const card = document.getElementById("roundCard");
      const actions = document.getElementById("roundActions");
      card.className = "modal-card";
      title.textContent = "GOOD JOB!";
      message.textContent = `Completaste la palabra: ${current.display}`;
      actions.innerHTML = `<button class="setup-btn green" type="button" onclick="nextWord()">Siguiente</button>`;
      showRoundOverlay();
      launchConfetti(18);
    }

    function showMissedWord() {
      const current = getCurrentWord();
      current.result = "missed";
      const title = document.getElementById("roundTitle");
      const message = document.getElementById("roundMessage");
      const card = document.getElementById("roundCard");
      const actions = document.getElementById("roundActions");
      card.className = "modal-card danger";

      if (remainingLives <= 0) {
        title.textContent = "GAME OVER";
        message.textContent = `La palabra era: ${current.display}. Te quedaste sin vidas.`;
        actions.innerHTML = `
          <button class="setup-btn green" type="button" onclick="restartGame()">Intentar otra vez</button>
          <button class="setup-btn" type="button" onclick="openSetup(); hideRoundOverlay();">Nueva configuración</button>
        `;
        stopTimer();
      } else {
        title.textContent = "OOPS!";
        const repeatMessage = repeatMissedWords ? "La palabra se repetirá al final." : "La siguiente será una palabra diferente.";
        message.textContent = `No se completó la palabra. Te quedan ${remainingLives} vida(s). ${repeatMessage}`;
        actions.innerHTML = `<button class="setup-btn green" type="button" onclick="nextWord()">Siguiente palabra</button>`;
      }
      showRoundOverlay();
      renderRoundList();
    }

    function showRoundOverlay() {
      const overlay = document.getElementById("roundOverlay");
      overlay.classList.add("show");
      overlay.setAttribute("aria-hidden", "false");
    }

    function hideRoundOverlay() {
      const overlay = document.getElementById("roundOverlay");
      overlay.classList.remove("show");
      overlay.setAttribute("aria-hidden", "true");
    }

    function queueCurrentWordAtEndIfNeeded() {
      const current = getCurrentWord();
      if (!repeatMissedWords || !current || current.result !== "missed" || remainingLives <= 0) return false;
      const [wordToRepeat] = gameWords.splice(currentIndex, 1);
      wordToRepeat.result = undefined;
      gameWords.push(wordToRepeat);
      return true;
    }

    function nextWord() {
      hideRoundOverlay();
      if (!gameStarted) return;
      const repeatedAtEnd = queueCurrentWordAtEndIfNeeded();
      if (!repeatedAtEnd) currentIndex += 1;
      if (currentIndex >= gameWords.length) {
        finishGame();
      } else {
        loadCurrentWord();
      }
    }

    function finishGame() {
      if (playerMode === 2) {
        finishTwoPlayerGame();
        return;
      }
      gameStarted = false;
      wordLocked = true;
      stopTimer();
      updateHud();
      renderRoundList();
      const elapsed = formatTime(Date.now() - gameStartTime);
      document.getElementById("finalMessage").textContent = `Completaste todas las palabras. Correctas: ${correctWords}. Falladas: ${missedWords}. Tiempo: ${elapsed}.`;
      showFinal();
      playWinSound();
      launchConfetti(56);
    }

    function showFinal() {
      const overlay = document.getElementById("finalOverlay");
      overlay.classList.add("show");
      overlay.setAttribute("aria-hidden", "false");
    }

    function hideFinal() {
      const overlay = document.getElementById("finalOverlay");
      overlay.classList.remove("show");
      overlay.setAttribute("aria-hidden", "true");
    }

    function restartGame() {
      if (playerMode === 2) {
        restartTwoPlayerGame();
        return;
      }
      if (!gameWords.length) {
        openSetup();
        return;
      }
      hideRoundOverlay();
      hideFinal();
      gameWords = shuffle(gameWords.map(word => ({ ...word, result: undefined })));
      currentIndex = 0;
      correctWords = 0;
      missedWords = 0;
      remainingLives = totalLives;
      gameStarted = true;
      wordLocked = false;
      renderGameLayout();
      startTimer();
      loadCurrentWord();
      setStatus("Reiniciar iniciado con la misma configuración.");
    }

    function restartCurrentWord() {
      if (playerMode === 2) {
        restartTwoPlayerCurrentWords();
        return;
      }
      if (!gameStarted || !gameWords.length || wordLocked) return;
      guessedLetters = new Set();
      wrongCount = startingWrongCount;
      wordLocked = false;
      resetRoundCountdown();
      renderKeyboard();
      renderWordSlots();
      updateHangman();
      updateHud();
      setStatus("Palabra reiniciada.");
    }

    function revealCurrentWord() {
      if (playerMode === 2) {
        revealTwoPlayerCurrentWords();
        return;
      }
      if (!gameStarted || wordLocked) return;
      revealWordSlots(true);
      wordLocked = true;
      missedWords += 1;
      wrongCount = MAX_WRONG;
      remainingLives = Math.max(0, remainingLives - 1);
      updateHangman();
      updateHud();
      setTimeout(showMissedWord, 450);
    }

    function startTimer() {
      stopTimer();
      gameStartTime = Date.now();

      if (playerMode === 2 && twoPlayerState) {
        resetTwoPlayerCountdowns();
        updateHud();
        timerInterval = setInterval(() => {
          if (timerEnabled && gameStarted) {
            [1, 2].forEach(player => {
              const state = twoPlayerState?.[player];
              if (state && !state.done && !state.locked && roundRemainingMsForPlayer(player) <= 0) {
                handleTwoPlayerTimeout(player);
              }
            });
          }
          updateHud();
        }, 500);
        return;
      }

      resetRoundCountdown();
      updateHud();
      timerInterval = setInterval(() => {
        if (timerEnabled && gameStarted && !wordLocked && roundRemainingMs() <= 0) {
          handleRoundTimeout();
          return;
        }
        updateHud();
      }, 500);
    }

    function resetRoundCountdown() {
      roundDeadline = timerEnabled ? Date.now() + countdownSeconds * 1000 : null;
    }

    function roundRemainingMs() {
      if (!timerEnabled || !roundDeadline) return 0;
      return Math.max(0, roundDeadline - Date.now());
    }

    function handleRoundTimeout() {
      if (!gameStarted || wordLocked) return;
      wordLocked = true;
      remainingLives -= 1;
      missedWords += 1;
      wrongCount = MAX_WRONG;
      if (remainingLives <= 0) {
        revealWordSlots(true);
      } else {
        renderWordSlots(false);
        const note = document.getElementById("wordNote");
        if (note) note.textContent = repeatMissedWords ? "Palabra no completada. Inténtala nuevamente al final." : "Palabra no completada.";
      }
      updateHangman();
      updateHud();
      setStatus("⏰ Se acabó el tiempo. Perdiste una vida.");
      playFailSound();
      setTimeout(showMissedWord, 450);
    }

    function stopTimer() {
      if (timerInterval) clearInterval(timerInterval);
      timerInterval = null;
    }

    function formatTime(ms) {
      const totalSeconds = Math.max(0, Math.floor(ms / 1000));
      const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
      const seconds = String(totalSeconds % 60).padStart(2, "0");
      return `${minutes}:${seconds}`;
    }

    function setStatus(message) {
      const status = document.getElementById("statusBox");
      if (status) status.textContent = message;
    }

    function openSetup() {
      const overlay = document.getElementById("setupOverlay");
      overlay.classList.add("show");
      overlay.setAttribute("aria-hidden", "false");
      document.querySelectorAll("#categoryList .level-section[open]").forEach(details => { details.open = false; });
      updateSetupSummary();
    }

    function hideSetup() {
      const overlay = document.getElementById("setupOverlay");
      overlay.classList.remove("show");
      overlay.setAttribute("aria-hidden", "true");
    }

    function closeSetupIfGameExists() {
      if (gameWords.length) {
        hideSetup();
      } else {
        setSetupStatus("⚠️ Primero presiona Iniciar juego para iniciar el juego.");
      }
    }

    function toggleMenu(force) {
      const drawer = document.getElementById("drawer");
      const shouldOpen = typeof force === "boolean" ? force : !drawer.classList.contains("open");
      drawer.classList.toggle("open", shouldOpen);
      drawer.setAttribute("aria-hidden", String(!shouldOpen));
    }

    function toggleFullScreen() {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.();
      } else {
        document.exitFullscreen?.();
      }
    }

    function toggleSoundFromMenu() {
      soundEnabled = !soundEnabled;
      const input = document.getElementById("soundEnabled");
      if (input) input.checked = soundEnabled;
      updateSoundButton();
      if (soundEnabled) playTone(600, 0.08);
    }

    function updateSoundButton() {
      const btn = document.getElementById("soundMenuBtn");
      if (btn) btn.textContent = `Sonido: ${soundEnabled ? "ON" : "OFF"}`;
    }

    function initAudio() {
      if (!soundEnabled) return;
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioContext || audioContext.state === "closed") audioContext = new AudioContextClass();
      if (audioContext && audioContext.state !== "running") {
        const resumePromise = audioContext.resume?.();
        if (resumePromise && typeof resumePromise.catch === "function") resumePromise.catch(() => {});
      }
    }

    function playTone(frequency = 440, duration = 0.1, type = "sine", volume = 0.06) {
      if (!soundEnabled) return;
      initAudio();
      if (!audioContext || audioContext.state !== "running") return;
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.type = type;
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
      osc.connect(gain);
      gain.connect(audioContext.destination);
      osc.start();
      osc.stop(audioContext.currentTime + duration);
    }

    function playSuccessSound() {
      playTone(660, 0.08, "triangle", 0.06);
      setTimeout(() => playTone(880, 0.1, "triangle", 0.06), 90);
      setTimeout(() => playTone(1040, 0.12, "triangle", 0.055), 190);
    }

    function playFailSound() {
      playTone(220, 0.11, "sawtooth", 0.055);
      setTimeout(() => playTone(155, 0.16, "sawtooth", 0.05), 120);
    }

    function playWinSound() {
      [520, 660, 780, 980].forEach((freq, index) => {
        setTimeout(() => playTone(freq, 0.12, "triangle", 0.06), index * 115);
      });
    }

    function shakeGameCard() {
      const card = document.getElementById("gameCard");
      if (!card) return;
      card.classList.remove("shake-screen");
      void card.offsetWidth;
      card.classList.add("shake-screen");
    }

    function launchConfetti(count = 34) {
      const pieces = ["🎉", "⭐", "✨", "🎊", "🏆", "💙"];
      for (let i = 0; i < count; i++) {
        const confetti = document.createElement("span");
        confetti.className = "confetti";
        confetti.textContent = pieces[randomInt(pieces.length)];
        confetti.style.left = `${randomInt(100)}vw`;
        confetti.style.animationDelay = `${Math.random() * 0.8}s`;
        confetti.style.fontSize = `${18 + randomInt(22)}px`;
        document.body.appendChild(confetti);
        setTimeout(() => confetti.remove(), 3900);
      }
    }

    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        toggleMenu(false);
        if (gameWords.length) hideSetup();
      }
      const key = normalizeText(event.key || "");
      if (/^[A-Z]$/.test(key) && playerMode !== 2) guessLetter(key);
    });

    function resumeAudioAfterReturningToTab() {
      if (soundEnabled && audioContext) initAudio();
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") resumeAudioAfterReturningToTab();
    });

    window.addEventListener("focus", resumeAudioAfterReturningToTab);
    window.addEventListener("pageshow", resumeAudioAfterReturningToTab);

    document.addEventListener("DOMContentLoaded", () => {
      loadSavedWordBank();
      renderCategories();
      updateHud();
      renderRoundList();
      updateSoundButton();
      showCategoryHint = getCategoryHintEnabled();
      syncWordBankCode(true);
      updateBankSaveHint();
    });

/* ========================================================= */

/* Ajuste final de textos y banco visible sin afectar tableros de juego */
    (function () {
      function normalizeCaseKey(value) {
        return String(value || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLocaleLowerCase()
          .replace(/\s+/g, " ")
          .trim();
      }

      function firstConcept(value) {
        return String(value || "")
          .replace(/\s*(?:=|\||→|->)\s*[\s\S]*$/g, "")
          .replace(/\s+/g, " ")
          .trim();
      }

      function normalizeMenuButton() {
        const menuTab = document.getElementById("menuTab");
        const drawer = document.getElementById("drawer");
        if (!menuTab) return;
        const icon = menuTab.querySelector(".menu-icon") || menuTab.querySelector(".tab-btn");
        if (icon && icon.textContent.trim() !== "›") icon.textContent = "›";
        if (drawer) menuTab.classList.toggle("open", drawer.classList.contains("open"));
      }

      function setButtonText(button, text) {
        if (!button || button.textContent.trim() === text) return;
        button.textContent = text;
      }

      function normalizeUiTexts(root) {
        const scope = root || document;
        scope.querySelectorAll(".drawer button, .setup-overlay button, .bank-save-overlay button").forEach(button => {
          const onclick = button.getAttribute("onclick") || "";
          const id = button.id || "";
          const current = button.textContent.trim();

          if (onclick.includes("toggleFullScreen")) setButtonText(button, "Pantalla completa");
          if (onclick.includes("selectAllCategories(true)") || onclick.includes("selectAllWords(true)")) setButtonText(button, "Seleccionar todo");
          if (onclick.includes("selectAllCategories(false)") || onclick.includes("selectAllWords(false)")) setButtonText(button, "Limpiar selección");
          if (onclick.includes("applyBankCode") || onclick.includes("applyWordBankCode") || onclick.includes("applyBankCodeToBank") || onclick.includes("applyCodeFromEditor")) setButtonText(button, "Aplicar banco");
          if (onclick.includes("syncBankCodeFromCurrentBank") || current.includes("Mostrar banco actual")) setButtonText(button, "Mostrar banco actual");
          if (onclick.includes("startGameFromSetup") || onclick.includes("startConfiguredGame") || onclick.includes("startConfiguredPuzzle") || onclick.includes("startFlashcards")) setButtonText(button, "Iniciar juego");
          if (onclick.includes("restartGame") || onclick.includes("restartDeck") || onclick.includes("newPuzzle")) {
            if (button.closest(".drawer")) setButtonText(button, "Reiniciar");
          }
          if (id === "soundMenuBtn") setButtonText(button, current.toUpperCase().includes("OFF") ? "Sonido: OFF" : "Sonido: ON");
          if (id === "editModeBtn") {
            const isExit = document.body.classList.contains("edit-mode") || document.body.classList.contains("bank-editing") || /ON|Cerrar|Salir/i.test(current);
            setButtonText(button, isExit ? "✅ Salir de edición" : "✏️ Modo edición");
          }
        });

        document.querySelectorAll("#playerCount option").forEach(option => {
          option.textContent = option.textContent.replace(/2 players/i, "2 jugadores").replace(/3 players/i, "3 jugadores").replace(/4 players/i, "4 jugadores");
        });

        document.querySelectorAll(".setup-overlay p, .setup-overlay .helper, .setup-overlay .status").forEach(node => {
          const replaced = node.innerHTML.replace(/\bSTART\b/g, "Iniciar juego").replace(/\bcustom words\b/gi, "palabras personalizadas");
          if (node.innerHTML !== replaced) node.innerHTML = replaced;
        });
      }

      function showBankExpanded() {
        document.querySelectorAll(".setup-overlay .category-words.hidden").forEach(el => el.classList.remove("hidden"));
        document.querySelectorAll(".setup-overlay .category-option.collapsed").forEach(el => el.classList.remove("collapsed"));
        document.querySelectorAll(".setup-overlay .word-chip-grid").forEach(el => {
          if (el.style.display === "none") el.style.display = "";
        });
        document.querySelectorAll(".setup-overlay .category-toggle-btn").forEach(btn => {
          btn.setAttribute("aria-expanded", "true");
          btn.textContent = "";
        });
      }

      function normalizeBankWordViews() {
        const rowSelector = ".setup-overlay .word-check-row, .setup-overlay .word-chip, .setup-overlay .category-word-option";
        document.querySelectorAll(rowSelector).forEach(row => {
          const input = row.querySelector("input");
          if (input && (input.classList.contains("category-check") || input.type === "radio" && row.classList.contains("player-option"))) return;
          const holder = row.matches(".category-word-option")
            ? row.querySelector(".word-select-label span") || row.querySelector("span")
            : row.querySelector("span");
          if (!holder) return;
          const raw = firstConcept(input?.dataset?.display || input?.value || holder.textContent);
          if (raw && holder.textContent.trim() !== raw) holder.textContent = raw;
        });

        document.querySelectorAll(".setup-overlay .category-block, .setup-overlay .category-card, .setup-overlay .category-option").forEach(category => {
          const seen = new Set();
          category.querySelectorAll(".word-check-row, .word-cell, .category-word-option").forEach(row => {
            const input = row.querySelector("input");
            if (!input || input.classList.contains("category-check")) return;
            const raw = firstConcept(input.dataset.display || input.value || row.textContent);
            const key = normalizeCaseKey(raw);
            if (!key) return;
            if (seen.has(key)) {
              row.remove();
            } else {
              seen.add(key);
            }
          });
        });
      }

      function runUnifiedAdjustments() {
        normalizeMenuButton();
        normalizeUiTexts(document);
        showBankExpanded();
        normalizeBankWordViews();
      }

      let scheduled = false;
      function scheduleAdjustments() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          runUnifiedAdjustments();
        });
      }

      function patchToggleMenu() {
        if (typeof window.toggleMenu === "function" && !window.toggleMenu.__unifiedPatched) {
          const originalToggleMenu = window.toggleMenu;
          window.toggleMenu = function () {
            const result = originalToggleMenu.apply(this, arguments);
            scheduleAdjustments();
            return result;
          };
          window.toggleMenu.__unifiedPatched = true;
        }
      }

      document.addEventListener("DOMContentLoaded", () => {
        patchToggleMenu();
        runUnifiedAdjustments();
        const observer = new MutationObserver(scheduleAdjustments);
        observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style"] });
      });
    })();
  
    /* =========================================================
       CORRECCIÓN WORD BANK INDEPENDIENTE POR NIVEL
       Mantiene separadas las categorías aunque tengan el mismo nombre
       en Inglés I, Inglés II, Inglés III o Inglés IV.
       ========================================================= */
    (function applyLevelIndependentWordBankPatch() {
      const LEVEL_CATEGORY_SEPARATOR = "__WB_LEVEL__";

      function safeNormalizeText(value) {
        if (typeof normalizeText === "function") return normalizeText(value);
        return String(value || "").trim().replace(/\s+/g, " ");
      }

      function safeNormalizeKey(value) {
        if (typeof normalizeKey === "function") return normalizeKey(value);
        return safeNormalizeText(value).toLowerCase();
      }

      function safeEscapeHtml(value) {
        if (typeof escapeHtml === "function") return escapeHtml(value);
        return String(value || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/\"/g, "&quot;")
          .replace(/'/g, "&#039;");
      }

      function safeDisplayWord(value) {
        if (typeof displayWord === "function") return displayWord(value);
        return safeNormalizeText(value);
      }

      function isValidPatchLevel(level) {
        return Array.isArray(LEVEL_OPTIONS) && LEVEL_OPTIONS.includes(level);
      }

      function normalizePatchLevel(level) {
        const clean = safeNormalizeText(level);
        if (isValidPatchLevel(clean)) return clean;
        const found = (Array.isArray(LEVEL_OPTIONS) ? LEVEL_OPTIONS : []).find(item => safeNormalizeKey(item) === safeNormalizeKey(clean));
        return found || (Array.isArray(LEVEL_OPTIONS) ? LEVEL_OPTIONS[0] : clean);
      }

      function categoryLevelFromInternalKey(category) {
        const text = String(category || "");
        const index = text.indexOf(LEVEL_CATEGORY_SEPARATOR);
        if (index <= 0) return "";
        const maybeLevel = text.slice(0, index);
        return isValidPatchLevel(maybeLevel) ? maybeLevel : "";
      }

      function getCategoryDisplayNamePatched(category) {
        const text = String(category || "");
        const index = text.indexOf(LEVEL_CATEGORY_SEPARATOR);
        if (index <= 0) return safeNormalizeText(text);
        const maybeLevel = text.slice(0, index);
        if (!isValidPatchLevel(maybeLevel)) return safeNormalizeText(text);
        return safeNormalizeText(text.slice(index + LEVEL_CATEGORY_SEPARATOR.length));
      }

      function makeInternalCategoryKey(level, category) {
        const finalLevel = normalizePatchLevel(level);
        const cleanCategory = getCategoryDisplayNamePatched(category);
        return `${finalLevel}${LEVEL_CATEGORY_SEPARATOR}${cleanCategory}`;
      }

      function resolveCategoryKeyForLevel(level, category) {
        const finalLevel = normalizePatchLevel(level);
        const displayName = getCategoryDisplayNamePatched(category);
        const wanted = safeNormalizeKey(displayName);
        const keys = Object.keys(WORD_BANK || {});
        const existingInSameLevel = keys.find(key => {
          return safeNormalizeKey(getCategoryDisplayNamePatched(key)) === wanted && getCategoryLevel(key) === finalLevel;
        });
        if (existingInSameLevel) return existingInSameLevel;
        return makeInternalCategoryKey(finalLevel, displayName);
      }

      const originalGetCategoryLevel = (typeof getCategoryLevel === "function") ? getCategoryLevel : null;
      getCategoryLevel = function patchedGetCategoryLevel(category) {
        const fromInternalKey = categoryLevelFromInternalKey(category);
        if (fromInternalKey) {
          CATEGORY_LEVELS[category] = fromInternalKey;
          return fromInternalKey;
        }
        const direct = CATEGORY_LEVELS[category];
        if (isValidPatchLevel(direct)) return direct;
        if (originalGetCategoryLevel) return originalGetCategoryLevel(category);
        return normalizePatchLevel("");
      };

      setCategoryLevel = function patchedSetCategoryLevel(category, level) {
        const levelFromKey = categoryLevelFromInternalKey(category);
        const finalLevel = levelFromKey || normalizePatchLevel(level);
        CATEGORY_LEVELS[category] = finalLevel;
        return finalLevel;
      };

      ensureCategoryLevels = function patchedEnsureCategoryLevels() {
        const validLevels = new Set(LEVEL_OPTIONS || []);
        Object.keys(CATEGORY_LEVELS || {}).forEach(category => {
          if (!WORD_BANK || !WORD_BANK[category]) delete CATEGORY_LEVELS[category];
        });
        Object.keys(WORD_BANK || {}).forEach(category => {
          const levelFromKey = categoryLevelFromInternalKey(category);
          if (levelFromKey) {
            CATEGORY_LEVELS[category] = levelFromKey;
            return;
          }
          if (!validLevels.has(CATEGORY_LEVELS[category])) {
            const embedded = (typeof EMBEDDED_CATEGORY_LEVELS === "object" && EMBEDDED_CATEGORY_LEVELS) ? EMBEDDED_CATEGORY_LEVELS[category] : "";
            CATEGORY_LEVELS[category] = validLevels.has(embedded) ? embedded : (LEVEL_OPTIONS[0] || "Inglés I");
          }
        });
      };

      getCategoriesByLevel = function patchedGetCategoriesByLevel() {
        ensureCategoryLevels();
        const groups = new Map((LEVEL_OPTIONS || []).map(level => [level, []]));
        Object.keys(WORD_BANK || {}).forEach(category => {
          const level = getCategoryLevel(category);
          if (!groups.has(level)) groups.set(level, []);
          groups.get(level).push(category);
        });
        return groups;
      };

      function wordLineForCode(word) {
        if (typeof formatWordForCode === "function") return formatWordForCode(word);
        if (typeof getWordEnglish === "function" && typeof getWordSpanish === "function") {
          const english = safeDisplayWord(getWordEnglish(word));
          const spanish = safeDisplayWord(getWordSpanish(word));
          return spanish ? `${english} = ${spanish}` : english;
        }
        const english = safeDisplayWord(word);
        const spanish = (typeof getTranslation === "function") ? safeDisplayWord(getTranslation(word)) : "";
        return spanish ? `${english} = ${spanish}` : english;
      }

      function categoryCodeBlock(category) {
        const lines = [`Categoría: ${getCategoryDisplayNamePatched(category)}`];
        (WORD_BANK[category] || []).forEach(word => lines.push(wordLineForCode(word)));
        return lines.join("\n");
      }

      function formatLevelCodePatched(level) {
        ensureCategoryLevels();
        const finalLevel = normalizePatchLevel(level);
        const categories = getCategoriesByLevel().get(finalLevel) || [];
        if (!categories.length) return `Nivel: ${finalLevel}\n`;
        return [`Nivel: ${finalLevel}`, ...categories.map(categoryCodeBlock)].join("\n\n").trim();
      }

      if (typeof formatLevelWordBankCode === "function") {
        formatLevelWordBankCode = formatLevelCodePatched;
      }
      if (typeof formatBankLevelAsCode === "function") {
        formatBankLevelAsCode = formatLevelCodePatched;
      }
      if (typeof formatBankAsCode === "function") {
        formatBankAsCode = function patchedFormatBankAsCode() {
          return (LEVEL_OPTIONS || []).map(formatLevelCodePatched).join("\n\n").trim();
        };
      }
      if (typeof buildWordBankCodeText === "function") {
        buildWordBankCodeText = function patchedBuildWordBankCodeText() {
          return Object.keys(WORD_BANK || {}).map(categoryCodeBlock).join("\n\n");
        };
      }

      function encodeLevelCategoryHeaders(raw, level) {
        const finalLevel = normalizePatchLevel(level);
        return String(raw || "").replace(/\r\n?/g, "\n").split("\n").map(line => {
          let match = line.match(/^(\s*(?:categor[ií]a|categoria|category)\s*[:=]\s*)(.+?)(\s*)$/i);
          if (match) {
            return `${match[1]}${resolveCategoryKeyForLevel(finalLevel, match[2])}${match[3]}`;
          }
          match = line.match(/^(\s*)\[(.+?)\](\s*)$/);
          if (match) {
            return `${match[1]}[${resolveCategoryKeyForLevel(finalLevel, match[2])}]${match[3]}`;
          }
          match = line.match(/^(\s*)([^:=|→\-][^=|→]*?):(\s*)$/);
          if (match && !/^\s*(?:nivel|level)\s*[:=]/i.test(line)) {
            return `${match[1]}${resolveCategoryKeyForLevel(finalLevel, match[2])}:${match[3]}`;
          }
          return line;
        }).join("\n");
      }

      function applyWithEncodedLevelInput(context, level, getInput, originalApply, args) {
        const finalLevel = normalizePatchLevel(level);
        const input = getInput(finalLevel);
        if (!input) return originalApply.apply(context, args);
        const originalValue = input.value || "";
        input.value = encodeLevelCategoryHeaders(originalValue, finalLevel);
        const result = originalApply.apply(context, args);
        if (!result) {
          input.value = originalValue;
        } else {
          if (typeof syncAllLevelCodeEditors === "function") syncAllLevelCodeEditors(true);
          if (typeof syncAllLevelBankCodes === "function") syncAllLevelBankCodes(true);
          normalizeRenderedCategoryNames();
        }
        return result;
      }

      if (typeof applyLevelCodeFromEditor === "function" && typeof getLevelCodeTextarea === "function") {
        const originalApplyLevelCodeFromEditor = applyLevelCodeFromEditor;
        applyLevelCodeFromEditor = function patchedApplyLevelCodeFromEditor(level, shouldDownload = false) {
          return applyWithEncodedLevelInput(this, level, getLevelCodeTextarea, originalApplyLevelCodeFromEditor, [level, shouldDownload]);
        };
      }

      if (typeof applyLevelWordBankCode === "function" && typeof getLevelCodeTextarea === "function") {
        const originalApplyLevelWordBankCode = applyLevelWordBankCode;
        applyLevelWordBankCode = function patchedApplyLevelWordBankCode(level, downloadAfter = false) {
          return applyWithEncodedLevelInput(this, level, getLevelCodeTextarea, originalApplyLevelWordBankCode, [level, downloadAfter]);
        };
      }

      if (typeof applyLevelBankCodeToBank === "function" && typeof getLevelBankCodeInput === "function") {
        const originalApplyLevelBankCodeToBank = applyLevelBankCodeToBank;
        applyLevelBankCodeToBank = function patchedApplyLevelBankCodeToBank(level, downloadAfter = false) {
          return applyWithEncodedLevelInput(this, level, getLevelBankCodeInput, originalApplyLevelBankCodeToBank, [level, downloadAfter]);
        };
      }

      function normalizeRenderedCategoryNames() {
        if (typeof document === "undefined") return;
        document.querySelectorAll(".category-block, .category-card, .category-option").forEach(card => {
          const categoryKey = card.dataset ? (card.dataset.category || "") : "";
          if (!categoryKey) return;
          const displayName = getCategoryDisplayNamePatched(categoryKey);

          const strongTitle = card.querySelector(".category-title strong, .category-main strong, .category-title-row strong");
          if (strongTitle) strongTitle.textContent = displayName;

          const spanTitle = card.querySelector(".category-title span");
          if (spanTitle && !spanTitle.querySelector("strong")) {
            const small = spanTitle.querySelector("small");
            const smallText = small ? small.textContent : "";
            spanTitle.innerHTML = `${safeEscapeHtml(displayName)}${smallText ? `<small>${safeEscapeHtml(smallText)}</small>` : ""}`;
          }
        });
      }

      if (typeof renderCategories === "function") {
        const originalRenderCategories = renderCategories;
        renderCategories = function patchedRenderCategories() {
          const output = originalRenderCategories.apply(this, arguments);
          normalizeRenderedCategoryNames();
          return output;
        };
      }

      if (typeof window !== "undefined") {
        window.getCategoryDisplayNamePatched = getCategoryDisplayNamePatched;
        window.resolveCategoryKeyForLevelPatched = resolveCategoryKeyForLevel;
      }

      try {
        ensureCategoryLevels();
        if (typeof renderCategories === "function") renderCategories();
        if (typeof syncAllLevelCodeEditors === "function") syncAllLevelCodeEditors(true);
        if (typeof syncAllLevelBankCodes === "function") syncAllLevelBankCodes(true);
      } catch (error) {
        console.warn("No se pudo aplicar la corrección visual del banco por nivel.", error);
      }
    })();

/* ========================================================= */

(function () {
  if (window.__multiTouchSupportFinalPatch) return;
  window.__multiTouchSupportFinalPatch = true;

  var SYNTH_SELECTOR = [
    'button:not(:disabled)',
    '[role="button"]:not([aria-disabled="true"])',
    '.letter-btn:not(:disabled)',
    '.cell',
    '.anagram-slot',
    '.control-btn:not(:disabled)',
    '.setup-btn:not(:disabled)',
    '.tiny-btn:not(:disabled)',
    '.player-mode-btn:not(:disabled)',
    '.category-toggle-btn:not(:disabled)',
    '.bank-icon-btn:not(:disabled)',
    '.inline-add-btn:not(:disabled)',
    '.inline-small-btn:not(:disabled)'
  ].join(',');

  var BANK_WORD_SELECTOR = [
    '.setup-overlay .word-check-row',
    '.setup-overlay .word-chip',
    '.setup-overlay .category-word-option'
  ].join(',');

  var lastSyntheticClick = new WeakMap();
  var lastManualBankToggle = new WeakMap();

  function isTouchLike(event) {
    return event && (event.pointerType === 'touch' || event.pointerType === 'pen' || event.type === 'touchstart');
  }

  function isTextEditingTarget(target) {
    return !!(target && target.closest && target.closest('textarea, select, input:not([type="checkbox"]):not([type="radio"])'));
  }


  var CONFIG_WINDOW_SELECTOR = [
    '#setupOverlay',
    '.setup-overlay',
    '.setup-card',
    '.modal-overlay',
    '.drawer',
    '.bank-save-overlay'
  ].join(',');

  function isConfigurationTarget(target) {
    return !!(target && target.closest && target.closest(CONFIG_WINDOW_SELECTOR));
  }

  function emitInputEvents(input) {
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function setBankVisualState(container, checked) {
    if (!container || !container.classList) return;
    container.classList.toggle('selected', !!checked);
    container.classList.toggle('has-selected', !!checked);
  }

  function handleBankWordSelection(target, originalEvent) {
    if (isConfigurationTarget(target)) return false;
    if (!target || !target.closest) return false;
    var container = target.closest(BANK_WORD_SELECTOR);
    if (!container) return false;

    var input = container.matches('input[type="checkbox"], input[type="radio"]')
      ? container
      : container.querySelector('input[type="checkbox"], input[type="radio"]');

    if (!input || input.disabled) return false;

    if (input.type === 'radio') {
      if (!input.checked) {
        input.checked = true;
        setBankVisualState(container, true);
        emitInputEvents(input);
      }
    } else {
      input.checked = !input.checked;
      setBankVisualState(container, input.checked);
      emitInputEvents(input);
    }

    lastManualBankToggle.set(container, Date.now());
    lastManualBankToggle.set(input, Date.now());

    if (originalEvent && originalEvent.cancelable) originalEvent.preventDefault();
    if (originalEvent) {
      originalEvent.stopPropagation();
      if (typeof originalEvent.stopImmediatePropagation === 'function') originalEvent.stopImmediatePropagation();
    }
    return true;
  }

  function dispatchSafeClick(element, originalEvent) {
    if (!element || element.disabled) return false;

    /* Las fichas de anagrama ya tienen su propio sistema de drag multitouch. */
    if (element.closest && element.closest('.anagram-tile')) return false;

    var now = Date.now();
    var last = lastSyntheticClick.get(element) || 0;
    if (now - last < 260) return true;
    lastSyntheticClick.set(element, now);

    var clickEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      view: window,
      detail: 1
    });

    try {
      Object.defineProperty(clickEvent, '__multiTouchSynthetic', { value: true });
    } catch (err) {
      clickEvent.__multiTouchSynthetic = true;
    }

    element.dispatchEvent(clickEvent);

    if (originalEvent && originalEvent.cancelable) originalEvent.preventDefault();
    if (originalEvent) {
      originalEvent.stopPropagation();
      if (typeof originalEvent.stopImmediatePropagation === 'function') originalEvent.stopImmediatePropagation();
    }
    return true;
  }

  function handlePointerStart(event) {
    if (!isTouchLike(event)) return;
    if (event.pointerType === 'mouse') return;

    var target = event.target;
    if (!target || isConfigurationTarget(target) || isTextEditingTarget(target)) return;

    if (handleBankWordSelection(target, event)) return;

    var element = target.closest ? target.closest(SYNTH_SELECTOR) : null;
    if (!element) return;

    /* Memory Game ya usa pointerdown propio para voltear cartas; no lo duplicamos. */
    if (element.classList && element.classList.contains('memory-card')) return;

    dispatchSafeClick(element, event);
  }

  document.addEventListener('pointerdown', handlePointerStart, { capture: true, passive: false });

  document.addEventListener('click', function (event) {
    if (event.__multiTouchSynthetic) return;
    if (isConfigurationTarget(event.target)) return;

    var bankContainer = event.target && event.target.closest ? event.target.closest(BANK_WORD_SELECTOR) : null;
    if (bankContainer && Date.now() - (lastManualBankToggle.get(bankContainer) || 0) < 520) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      return;
    }

    var element = event.target && event.target.closest ? event.target.closest(SYNTH_SELECTOR) : null;
    if (element && Date.now() - (lastSyntheticClick.get(element) || 0) < 520) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    }
  }, true);

  /* Respaldo para navegadores sin Pointer Events. */
  if (!window.PointerEvent) {
    document.addEventListener('touchstart', function (event) {
      if (!event.changedTouches) return;
      for (var i = 0; i < event.changedTouches.length; i += 1) {
        var touch = event.changedTouches[i];
        var target = document.elementFromPoint(touch.clientX, touch.clientY);
        if (!target || isConfigurationTarget(target) || isTextEditingTarget(target)) continue;
        if (handleBankWordSelection(target, event)) continue;
        var element = target.closest ? target.closest(SYNTH_SELECTOR) : null;
        if (element && !(element.classList && element.classList.contains('memory-card'))) {
          dispatchSafeClick(element, event);
        }
      }
    }, { capture: true, passive: false });
  }
})();

/* ========================================================= */

/* Ajuste solicitado: evita que un scroll con el dedo seleccione palabras/niveles por accidente. */
    (function () {
      if (window.__setupSafeScrollTapFix) return;
      window.__setupSafeScrollTapFix = true;

      var SELECTABLE = [
        '.setup-overlay .level-summary',
        '.setup-overlay .category-main',
        '.setup-overlay .category-title',
        '.setup-overlay .word-check-row',
        '.setup-overlay .category-word-option',
        '.setup-overlay .word-chip',
        '.setup-overlay .option-row'
      ].join(', ');

      var touchState = null;
      var MOVE_LIMIT = 8;
      var CLEAR_DELAY = 700;

      function closestSelectable(node) {
        return node && node.closest ? node.closest(SELECTABLE) : null;
      }

      function markCancelled(target) {
        if (!target) return;
        target.setAttribute('data-touch-scroll-cancel', '1');
      }

      function clearCancelled(target) {
        if (!target) return;
        target.removeAttribute('data-touch-scroll-cancel');
      }

      document.addEventListener('touchstart', function (event) {
        if (!event.touches || event.touches.length !== 1) {
          touchState = null;
          return;
        }

        var target = closestSelectable(event.target);
        if (!target) {
          touchState = null;
          return;
        }

        var touch = event.touches[0];
        touchState = {
          target: target,
          startX: touch.clientX,
          startY: touch.clientY,
          moved: false
        };
      }, { capture: true, passive: true });

      document.addEventListener('touchmove', function (event) {
        if (!touchState || !event.touches || event.touches.length !== 1) return;

        var touch = event.touches[0];
        var dx = Math.abs(touch.clientX - touchState.startX);
        var dy = Math.abs(touch.clientY - touchState.startY);

        if (dx > MOVE_LIMIT || dy > MOVE_LIMIT) {
          touchState.moved = true;
          markCancelled(touchState.target);
        }
      }, { capture: true, passive: true });

      document.addEventListener('click', function (event) {
        var target = closestSelectable(event.target);
        if (!target || !touchState) return;

        var sameArea = target === touchState.target || target.contains(touchState.target) || touchState.target.contains(target);
        var wasScroll = touchState.moved || target.getAttribute('data-touch-scroll-cancel') === '1';

        if (sameArea && wasScroll) {
          event.preventDefault();
          event.stopImmediatePropagation();
          clearCancelled(target);
          clearCancelled(touchState.target);
          touchState = null;
        }
      }, true);

      document.addEventListener('touchend', function () {
        if (!touchState) return;
        var target = touchState.target;
        window.setTimeout(function () {
          clearCancelled(target);
          if (touchState && touchState.target === target) touchState = null;
        }, CLEAR_DELAY);
      }, { capture: true, passive: true });

      document.addEventListener('touchcancel', function () {
        if (touchState) clearCancelled(touchState.target);
        touchState = null;
      }, { capture: true, passive: true });
    })();

/* ========================================================= */

/* =========================================================
   CORRECCIÓN FINAL — BOTONES “APLICAR INGLÉS I/II/III/IV”
   - Al aplicar un nivel, refresca inmediatamente el banco visible.
   - Guarda WORD_BANK, TRANSLATIONS y CATEGORY_LEVELS en localStorage.
   - Mantiene el cambio aunque se cierre y se vuelva a abrir el HTML.
   ========================================================= */
(function () {
  "use strict";

  const PATCH_LEVELS = ["Inglés I", "Inglés II", "Inglés III", "Inglés IV"];

  function safeRun(fn) {
    try { return typeof fn === "function" ? fn() : undefined; }
    catch (error) { console.warn("Aplicar Inglés patch:", error); return undefined; }
  }

  function getPatchLevels() {
    try {
      if (typeof LEVEL_OPTIONS !== "undefined" && Array.isArray(LEVEL_OPTIONS) && LEVEL_OPTIONS.length) return LEVEL_OPTIONS;
    } catch (error) {}
    return PATCH_LEVELS;
  }

  function normalizePatchLevel(level) {
    const levels = getPatchLevels();
    return levels.includes(level) ? level : levels[0];
  }

  function directLocalSave() {
    try {
      if (typeof ensureCategoryLevels === "function") ensureCategoryLevels();
    } catch (error) {}

    try {
      if (typeof WORD_BANK_STORAGE_KEY !== "undefined" && typeof WORD_BANK !== "undefined") {
        localStorage.setItem(WORD_BANK_STORAGE_KEY, JSON.stringify(WORD_BANK));
      }
    } catch (error) {
      console.warn("No se pudo guardar WORD_BANK en localStorage.", error);
    }

    try {
      if (typeof TRANSLATIONS_STORAGE_KEY !== "undefined" && typeof TRANSLATIONS !== "undefined") {
        localStorage.setItem(TRANSLATIONS_STORAGE_KEY, JSON.stringify(TRANSLATIONS));
      }
    } catch (error) {
      console.warn("No se pudo guardar TRANSLATIONS en localStorage.", error);
    }

    try {
      if (typeof CATEGORY_LEVELS_STORAGE_KEY !== "undefined" && typeof CATEGORY_LEVELS !== "undefined") {
        localStorage.setItem(CATEGORY_LEVELS_STORAGE_KEY, JSON.stringify(CATEGORY_LEVELS));
      }
    } catch (error) {
      console.warn("No se pudo guardar CATEGORY_LEVELS en localStorage.", error);
    }
  }

  function callProjectSaveFunctions() {
    safeRun(() => typeof saveWordBank === "function" && saveWordBank());
    safeRun(() => typeof saveWordBankToStorage === "function" && saveWordBankToStorage());
    safeRun(() => typeof saveWordBankToLocalStorage === "function" && saveWordBankToLocalStorage());
    safeRun(() => typeof saveTranslationsToStorage === "function" && saveTranslationsToStorage());
    safeRun(() => typeof saveCategoryLevels === "function" && saveCategoryLevels());
    safeRun(() => typeof saveCategoryLevelsToStorage === "function" && saveCategoryLevelsToStorage());
    safeRun(() => typeof saveCategoryLevelsToLocalStorage === "function" && saveCategoryLevelsToLocalStorage());
    directLocalSave();
  }

  function callRenderSafely() {
    if (typeof renderCategories !== "function") return;
    const selected = safeRun(() => typeof getSelectedWordKeys === "function" ? getSelectedWordKeys() : null)
      || safeRun(() => typeof getSelectedBankWordKeys === "function" ? getSelectedBankWordKeys() : null)
      || safeRun(() => typeof getCurrentSelectedWordKeys === "function" ? getCurrentSelectedWordKeys() : null)
      || null;

    const attempts = [
      () => selected ? renderCategories(selected) : renderCategories(),
      () => renderCategories({ selectedKeys: selected || new Set() }),
      () => renderCategories(true),
      () => renderCategories()
    ];

    for (const attempt of attempts) {
      try { attempt(); return; }
      catch (error) {}
    }
  }

  function refreshBankInterface(level) {
    safeRun(() => typeof updateBankCategorySelects === "function" && updateBankCategorySelects());
    callRenderSafely();
    safeRun(() => typeof syncAllLevelCodeEditors === "function" && syncAllLevelCodeEditors(true));
    safeRun(() => typeof syncAllLevelBankCodes === "function" && syncAllLevelBankCodes(true));
    safeRun(() => typeof syncAllLevelStates === "function" && syncAllLevelStates());
    safeRun(() => typeof updateCategoryStates === "function" && updateCategoryStates());
    safeRun(() => typeof updateSetupSummary === "function" && updateSetupSummary());
    safeRun(() => typeof normalizeRenderedCategoryNames === "function" && normalizeRenderedCategoryNames());
    safeRun(() => typeof notifyParentPlatformStateUpdated === "function" && notifyParentPlatformStateUpdated());

    const finalLevel = normalizePatchLevel(level);
    const message = `✅ ${finalLevel} aplicado, visible en el banco y guardado en localStorage.`;
    safeRun(() => typeof setLevelCodeStatus === "function" && setLevelCodeStatus(finalLevel, message));
    safeRun(() => typeof setLevelBankCodeStatus === "function" && setLevelBankCodeStatus(finalLevel, message));
    safeRun(() => typeof setBankEditorStatus === "function" && setBankEditorStatus(message));
    safeRun(() => typeof setSetupStatus === "function" && setSetupStatus(message));
    safeRun(() => typeof showSetupMessage === "function" && showSetupMessage(message));
    safeRun(() => typeof showToast === "function" && showToast(message));
  }

  function afterSuccessfulApply(level) {
    callProjectSaveFunctions();
    refreshBankInterface(level);
  }

  function wrapApplyFunction(functionName) {
    const original = window[functionName];
    if (typeof original !== "function" || original.__aplicarInglesLocalStoragePatched) return;

    const patched = function patchedApplyIngles(level, downloadAfter) {
      const finalLevel = normalizePatchLevel(level);
      const result = original.apply(this, arguments);
      if (result !== false) {
        afterSuccessfulApply(finalLevel);
        setTimeout(() => afterSuccessfulApply(finalLevel), 60);
      }
      return result;
    };

    patched.__aplicarInglesLocalStoragePatched = true;
    patched.__originalApplyFunction = original;
    window[functionName] = patched;

    try { Function("fn", "window", `${functionName} = window.${functionName};`)(patched, window); }
    catch (error) {}
  }

  function installApplyButtonFallback() {
    if (document.__aplicarInglesButtonFallbackInstalled) return;
    document.__aplicarInglesButtonFallbackInstalled = true;

    document.addEventListener("click", function (event) {
      const button = event.target && event.target.closest ? event.target.closest("button") : null;
      if (!button) return;
      const text = (button.textContent || "").trim();
      const onclick = button.getAttribute("onclick") || "";
      if (!/^Aplicar\s+Inglés\s+(?:I|II|III|IV)$/i.test(text) && !/applyLevel(?:WordBankCode|CodeFromEditor|BankCode|BankCodeToBank)/.test(onclick)) return;

      const match = (onclick + " " + text).match(/Inglés\s+(?:IV|III|II|I)/i);
      const level = match ? match[0].replace(/ingles/i, "Inglés") : PATCH_LEVELS[0];
      setTimeout(() => afterSuccessfulApply(normalizePatchLevel(level)), 120);
    }, true);
  }

  function installPatch() {
    [
      "applyLevelWordBankCode",
      "applyLevelCodeFromEditor",
      "applyLevelBankCode",
      "applyLevelBankCodeToBank"
    ].forEach(wrapApplyFunction);
    installApplyButtonFallback();
  }

  installPatch();
  document.addEventListener("DOMContentLoaded", installPatch, { once: true });
  window.addEventListener("load", installPatch, { once: true });
})();

/* ========================================================= */

(function () {
  if (window.__hangmanUltraLiteRuntimePatch) return;
  window.__hangmanUltraLiteRuntimePatch = true;

  function isLiteDevice() {
    var ua = navigator.userAgent || "";
    var coarse = false;
    try { coarse = window.matchMedia && window.matchMedia("(hover: none) and (pointer: coarse)").matches; } catch (e) {}
    var lowMemory = false;
    try { lowMemory = navigator.deviceMemory && navigator.deviceMemory <= 4; } catch (e) {}
    return /Android|Mobile|Tablet/i.test(ua) || coarse || lowMemory;
  }

  function applyLiteMode() {
    var on = isLiteDevice();
    document.documentElement.classList.toggle("hangman-android-lite", !!on);
    if (document.body) document.body.classList.toggle("hangman-android-lite", !!on);
  }

  function stripRenderedCategoryListFromHtml(source) {
    var html = String(source || "");
    var start = html.indexOf('<div id="categoryList"');
    if (start < 0) return html;
    var openEnd = html.indexOf('>', start);
    if (openEnd < 0) return html;
    var marker = '</div>\n        </div>\n\n        <div class="setup-panel">\n          <h3>2. Configuración del juego</h3>';
    var markerIndex = html.indexOf(marker, openEnd + 1);
    if (markerIndex < 0) return html;
    return html.slice(0, openEnd + 1) + html.slice(markerIndex);
  }

  applyLiteMode();
  document.addEventListener("DOMContentLoaded", applyLiteMode, { once: true });
  window.addEventListener("resize", applyLiteMode, { passive: true });
  window.addEventListener("orientationchange", function () { setTimeout(applyLiteMode, 80); }, { passive: true });

  try {
    if (typeof buildUpdatedHtmlSource === "function" && !buildUpdatedHtmlSource.__hangmanUltraLiteCleaned) {
      var originalBuildUpdatedHtmlSource = buildUpdatedHtmlSource;
      buildUpdatedHtmlSource = function buildUpdatedHtmlSourceUltraLite() {
        var html = originalBuildUpdatedHtmlSource.apply(this, arguments);
        html = stripRenderedCategoryListFromHtml(html);
        html = html.replace(/<html([^>]*)class="([^"]*)\bhangman-android-lite\b\s*([^"]*)"/i, function (_, before, left, right) {
          var cls = (String(left || "") + " " + String(right || "")).replace(/\s+/g, " ").trim();
          return cls ? '<html' + before + 'class="' + cls + '"' : '<html' + before;
        });
        return html;
      };
      buildUpdatedHtmlSource.__hangmanUltraLiteCleaned = true;
      window.buildUpdatedHtmlSource = buildUpdatedHtmlSource;
    }
  } catch (error) {
    console.warn("No se pudo instalar limpieza de descarga ligera.", error);
  }
})();

/* ========================================================= */

(function () {
    if (window.__onePlayerSingleScreenRuntimeFix) return;
    window.__onePlayerSingleScreenRuntimeFix = true;

    function syncOnePlayerViewport() {
      var activeGame = document.getElementById('gameCard');
      var isGameVisible = !!(activeGame && !activeGame.classList.contains('empty'));
      var isTwoPlayer = document.body && document.body.classList.contains('two-player-mode');
      var lock = isGameVisible && !isTwoPlayer;
      document.documentElement.classList.toggle('one-player-single-screen', lock);
      if (document.body) {
        document.body.classList.toggle('one-player-single-screen', lock);
        document.body.style.overflowY = lock ? 'hidden' : '';
        document.body.style.overflowX = 'hidden';
      }
    }

    var observer = new MutationObserver(syncOnePlayerViewport);
    document.addEventListener('DOMContentLoaded', function () {
      syncOnePlayerViewport();
      if (document.body) observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }, { once: true });
    window.addEventListener('load', syncOnePlayerViewport, { once: true });
    window.addEventListener('resize', syncOnePlayerViewport, { passive: true });
    window.addEventListener('orientationchange', function () { setTimeout(syncOnePlayerViewport, 80); }, { passive: true });
  })();


/* =========================================================
   EXPORTACIÓN PARA PROYECTO GITHUB — descarga word-bank.js
   ========================================================= */
function buildWordBankJsSource() {
  const levels = (typeof CATEGORY_LEVELS !== "undefined" && CATEGORY_LEVELS) ? CATEGORY_LEVELS : {};
  const bank = (typeof WORD_BANK !== "undefined" && WORD_BANK) ? WORD_BANK : {};
  return `/* =========================================================\n` +
    `   BANCO DE PALABRAS — EDITA SOLO ESTE ARCHIVO\n` +
    `   Formato recomendado:\n` +
    `   "Categoría": [\n` +
    `     "palabra",\n` +
    `     { en: "hello", es: "hola" }\n` +
    `   ]\n` +
    `   ========================================================= */\n\n` +
    `window.HANGMAN_CATEGORY_LEVELS = ${JSON.stringify(levels, null, 2)};\n\n` +
    `window.HANGMAN_WORD_BANK = ${JSON.stringify(bank, null, 2)};\n`;
}

function downloadWordBankFile() {
  if (typeof saveWordBankToSession === "function") saveWordBankToSession(false);
  const blob = new Blob([buildWordBankJsSource()], { type: "text/javascript;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "word-bank.js";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (typeof setSetupStatus === "function") setSetupStatus("✅ Banco descargado. En GitHub reemplaza assets/js/word-bank.js con este archivo.");
}

// En esta versión de proyecto, el botón antiguo descarga el banco externo, no todo el HTML.
try { window.downloadUpdatedFile = downloadWordBankFile; } catch (error) {}
