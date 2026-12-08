(function () {
  'use strict';

  if (window.ALPQMDBootState) return;
  window.ALPQMDBootState = 'booting';

  function getAvailableConfig() {
    if (window.ALPQMDQuickModules) return window.ALPQMDQuickModules;

    try {
      if (window.top && window.top !== window && window.top.ALPQMDQuickModules) {
        return window.top.ALPQMDQuickModules;
      }
    } catch (e) {}

    return null;
  }

  function start(cfg) {
    if (!cfg || window.ALPQMDBootState === 'active') return;
    window.ALPQMDBootState = 'active';
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const COMPONENT_STORAGE_PREFIX = 'alpqmd-component|';

    function parseComponentStoredIdentity(value) {
      const raw = String(value || '');
      if (!raw.startsWith(COMPONENT_STORAGE_PREFIX)) return null;

      const parts = raw.slice(COMPONENT_STORAGE_PREFIX.length).split('|');
      if (parts.length < 4) return null;

      const id = parts.shift();
      const libraryType = normalize(parts.shift()).toLowerCase();
      const moduleName = normalize(parts.shift());
      const name = normalize(parts.join('|'));

      if (!/^\d+$/.test(id) || Number(id) < 1 || !libraryType || !moduleName || !name) return null;

      return { id, libraryType, moduleName, name };
    }

    function serializeComponentStoredIdentity(meta, displayName) {
      if (!meta || !/^\d+$/.test(String(meta.id || ''))) return '';

      const libraryType = normalize(meta.libraryType || '').toLowerCase().replace(/\|/g, '');
      const moduleName = normalize(meta.moduleName || '').replace(/\|/g, '');
      const name = normalize(displayName || meta.name || '');
      if (!libraryType || !moduleName || !name) return '';

      return COMPONENT_STORAGE_PREFIX + [
        String(meta.id),
        libraryType,
        moduleName,
        name,
      ].join('|');
    }

    function componentIdentityKey(value) {
      const meta = typeof value === 'string' ? parseComponentStoredIdentity(value) : value;
      if (!meta) return '';
      return String(meta.libraryType || '').toLowerCase() + ':' + String(meta.id || '');
    }

    function sameComponentIdentity(left, right) {
      const leftKey = componentIdentityKey(left);
      const rightKey = componentIdentityKey(right);
      return !!leftKey && leftKey === rightKey;
    }

    function canonicalizeStoredIdentity(value) {
      const component = parseComponentStoredIdentity(value);
      if (component) return serializeComponentStoredIdentity(component, component.name);
      return getCanonicalLegacyModuleName(value);
    }

    const cleanStoredList = (items) => {
      const clean = [];
      (Array.isArray(items) ? items : []).forEach((item) => {
        const name = normalize(item).replace(/\s*[★☆]+\s*$/g, '').trim();
        if (name && !clean.includes(name)) clean.push(name);
      });
      return clean;
    };

    const savedSchemaVersion = Number(cfg.schemaVersionSaved || 0);
    const rawFavorites = Array.isArray(cfg.favorites) ? cfg.favorites.slice() : [];
    const rawRecent = Array.isArray(cfg.recent) ? cfg.recent.slice() : [];
    const canonicalizeStoredList = (items) => {
      const stable = [];
      cleanStoredList(items).forEach((item) => {
        const name = canonicalizeStoredIdentity(item);
        if (name && !stable.includes(name)) stable.push(name);
      });
      return stable;
    };

    let migratedFavorites = canonicalizeStoredList(rawFavorites);
    const migratedRecent = canonicalizeStoredList(rawRecent);

    if (savedSchemaVersion < 3 && migratedFavorites.length > 1) {
      migratedFavorites = migratedFavorites.reverse();
    }

    const state = {
      favorites: migratedFavorites,
      recent: migratedRecent,
      needsMigration: savedSchemaVersion < 4 || rawFavorites.join('\u0000') !== migratedFavorites.join('\u0000') || rawRecent.join('\u0000') !== migratedRecent.join('\u0000'),
      modal: null,
      activeQuickTab: null,
      saveTimer: null,
      feedbackTimer: null,
      enhanceQueued: false,
      pointerDrag: null,
      suppressNextShortcutClick: false,
      quickUiBound: false,
      launchLocked: false,
      localizedLabels: Object.create(null),
      componentLabels: Object.create(null),
    };

    function format(template, value) {
      return String(template || '').replace('%s', value);
    }

    function save() {
      clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(() => {
        const body = new URLSearchParams();
        body.set('action', 'alpqmd_save_preferences');
        body.set('nonce', cfg.nonce);
        body.set('favorites', JSON.stringify(state.favorites));
        body.set('recent', JSON.stringify(state.recent));

        fetch(cfg.ajaxUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: body.toString(),
        }).catch(() => {});
      }, 160);
    }


    function parseColor(color) {
      const match = String(color || '').match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (!match) return null;
      return {
        r: Number(match[1]),
        g: Number(match[2]),
        b: Number(match[3]),
        a: match[4] === undefined ? 1 : Number(match[4]),
      };
    }

    function colorBrightness(color) {
      const rgb = parseColor(color);
      if (!rgb) return null;
      return (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000;
    }

    function hasUsableBackground(el) {
      if (!(el instanceof HTMLElement)) return null;
      const parsed = parseColor(getComputedStyle(el).backgroundColor);
      if (!parsed || parsed.a < .18) return null;
      return (parsed.r * 299 + parsed.g * 587 + parsed.b * 114) / 1000;
    }

    function detectLightTheme(modal) {
      if (!(modal instanceof HTMLElement)) return false;

      // Divi 5 may put the visible background on an inner wrapper while the
      // dialog itself remains transparent. Inspect the dialog, search field,
      // header-ish children and ancestors instead of trusting one element.
      const probes = [modal];
      const input = getSearchInput(modal);
      if (input) {
        probes.push(input);
        if (input.parentElement) probes.push(input.parentElement);
      }

      Array.from(modal.children).slice(0, 8).forEach((el) => {
        if (el instanceof HTMLElement) probes.push(el);
      });

      let ancestor = modal.parentElement;
      for (let i = 0; ancestor && i < 3; i += 1, ancestor = ancestor.parentElement) probes.push(ancestor);

      const backgrounds = probes.map(hasUsableBackground).filter((value) => value !== null);
      if (backgrounds.some((value) => value >= 190)) return true;
      if (backgrounds.some((value) => value <= 85)) return false;

      // Fallback: light Divi mode uses dark interface text, dark mode uses light text.
      const textCandidates = [modal, input].filter(Boolean);
      for (const el of textCandidates) {
        const brightness = colorBrightness(getComputedStyle(el).color);
        if (brightness !== null) {
          if (brightness <= 135) return true;
          if (brightness >= 185) return false;
        }
      }

      // Last fallback: inspect a few visible text-bearing descendants.
      const descendants = Array.from(modal.querySelectorAll('button, input, span, div')).slice(0, 30);
      let darkText = 0;
      let lightText = 0;
      descendants.forEach((el) => {
        if (!(el instanceof HTMLElement) || !normalize(el.innerText || el.value || '')) return;
        const brightness = colorBrightness(getComputedStyle(el).color);
        if (brightness === null) return;
        if (brightness <= 135) darkText += 1;
        if (brightness >= 185) lightText += 1;
      });
      return darkText > lightText;
    }

    function syncTheme(modal, ui) {
      if (!(modal instanceof HTMLElement)) return;
      const isLight = detectLightTheme(modal);
      modal.classList.toggle('alp-dqm-theme-light', isLight);
      modal.classList.toggle('alp-dqm-theme-dark', !isLight);
      modal.dataset.alpDqmTheme = isLight ? 'light' : 'dark';
      if (ui instanceof HTMLElement) {
        ui.classList.toggle('alp-dqm-theme-light', isLight);
        ui.classList.toggle('alp-dqm-theme-dark', !isLight);
        ui.dataset.alpDqmTheme = isLight ? 'light' : 'dark';
      }
    }

    function getUiLocale() {
      return String(cfg.locale || document.documentElement.lang || 'en').replace('-', '_').toLowerCase();
    }

    function isEnglishUi() {
      return /^en(?:_|$)/i.test(getUiLocale());
    }

    function hasSettingsPanelSignature(el) {
      if (!(el instanceof HTMLElement)) return false;

      // Divi element-settings panels contain breadcrumbs / settings-oriented
      // wrappers. The module library does not. This guard is intentionally based
      // on DOM structure/classes rather than translated labels.
      if (el.querySelector('[class*="breadcrumb" i], [class*="settings-panel" i], [class*="module-settings" i]')) return true;

      const ownClass = String(el.className || '');
      if (/breadcrumb|settings-panel|module-settings/i.test(ownClass)) return true;

      return false;
    }

    function looksLikeEnglishModuleModal(el) {
      if (!(el instanceof HTMLElement)) return false;
      const text = normalize(el.innerText);
      if (!/Insert Module Or Row/i.test(text)) return false;
      return !!el.querySelector('input[placeholder*="module" i], input[type="search"], input');
    }

    function getLocaleBase() {
      return getUiLocale().split('_')[0];
    }

    function foldText(value) {
      const text = normalize(value || '').toLowerCase();
      try {
        return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      } catch (error) {
        return text;
      }
    }

    function compactToken(value) {
      return foldText(value || '').replace(/[^a-z0-9\u00c0-\u024f\u0400-\u04ff\u0600-\u06ff\u0900-\u097f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/gi, '');
    }

    function getCanonicalLegacyModuleName(name) {
      const normalized = normalize(name);
      const key = foldText(normalized);
      const reverse = {
        // French labels that may have been persisted by earlier versions.
        bouton: 'Button',
        resume: 'Blurb',
        groupe: 'Group',
        texte: 'Text',
        accordeon: 'Accordion',
        'carrousel groupe': 'Group Carousel',
        galerie: 'Gallery',
        // Spanish labels. These also make a later language switch seamless.
        boton: 'Button',
        grupo: 'Group',
        texto: 'Text',
        imagen: 'Image',
        acordeon: 'Accordion',
        'carrusel agrupado': 'Group Carousel',
        resumen: 'Blurb',
        galeria: 'Gallery',
      };
      return reverse[key] || normalized;
    }

    function getBuiltinModuleAliases(name) {
      const locale = getLocaleBase();
      const canonical = getCanonicalLegacyModuleName(name);

      // Verified fallbacks for labels that may not be available from Divi's
      // gettext catalog during the first picker render. Keep this deliberately
      // conservative so a third-party module can never be mistaken for core Divi.
      const localized = {
        fr: {
          Blurb: ['Résumé', 'Resume'],
          Button: ['Bouton'],
          Group: ['Groupe'],
          Text: ['Texte'],
          Accordion: ['Accordéon', 'Accordeon'],
          'Group Carousel': ['Carrousel Groupe'],
          Gallery: ['Galerie'],
        },
        es: {
          Button: ['Botón', 'Boton'],
          Group: ['Grupo'],
          Text: ['Texto'],
          Image: ['Imagen'],
          Accordion: ['Acordeón', 'Acordeon'],
          'Group Carousel': ['Carrusel Agrupado'],
          Blurb: ['Resumen'],
          Gallery: ['Galería', 'Galeria'],
        },
      };

      const aliases = localized[locale] && localized[locale][canonical];
      return Array.isArray(aliases) ? aliases.slice() : [];
    }

    function getModuleAliasCandidates(name) {
      const normalized = normalize(name);
      const canonical = getCanonicalLegacyModuleName(normalized);
      const candidates = [];
      [normalized, canonical].forEach((candidate) => {
        if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
      });

      const source = cfg.moduleAliases && typeof cfg.moduleAliases === 'object' ? cfg.moduleAliases : {};
      const sourceAliases = [];
      [name, normalized, canonical].forEach((key) => {
        const value = source[key];
        (Array.isArray(value) ? value : [value]).forEach((alias) => {
          alias = normalize(alias);
          if (alias && !sourceAliases.includes(alias)) sourceAliases.push(alias);
        });
      });

      sourceAliases.concat(getBuiltinModuleAliases(canonical)).forEach((alias) => {
        alias = normalize(alias);
        if (alias && !candidates.includes(alias)) candidates.push(alias);
      });
      return candidates;
    }

    function getModuleSearchTerms(name) {
      const component = parseComponentStoredIdentity(name);
      if (component) return component.name ? [component.name] : [];

      const original = normalize(name);
      const canonical = getCanonicalLegacyModuleName(original);
      const aliases = getModuleAliasCandidates(canonical || original);
      if (getLocaleBase() === 'en') return aliases;

      // Search the current localized label first, then the stable English source
      // label. Divi's search commonly accepts the source label even when the tile
      // itself is translated, while the exact localized alias avoids collisions
      // such as Blurb vs Advanced Blurb.
      return aliases
        .filter((alias) => foldText(alias) !== foldText(canonical))
        .concat(canonical ? [canonical] : [], original && original !== canonical ? [original] : [])
        .filter((value, index, list) => value && list.indexOf(value) === index);
    }

    function getCardIdentityTokens(el) {
      if (!(el instanceof HTMLElement)) return [];
      const tokens = new Set();
      const nodes = [el].concat(Array.from(el.querySelectorAll('*')).slice(0, 36));

      const addValue = (raw) => {
        const value = String(raw || '').toLowerCase();
        if (!value || value.length > 500) return;

        let match;
        const diviPattern = /(?:^|[^a-z0-9])divi[\/:_-]+([a-z0-9_-]{2,80})/g;
        while ((match = diviPattern.exec(value))) tokens.add(compactToken(match[1]));

        const legacyPattern = /(?:^|[^a-z0-9])et[_-]pb[_-]([a-z0-9_-]{2,80})/g;
        while ((match = legacyPattern.exec(value))) tokens.add(compactToken(match[1]));

        value.split(/[\s|,;:="'()[\]{}<>/\\]+/).forEach((part) => {
          const token = compactToken(part);
          if (token.length >= 2 && token.length <= 80) tokens.add(token);
        });
      };

      nodes.forEach((node) => {
        if (!(node instanceof Element)) return;
        Array.from(node.attributes || []).forEach((attr) => {
          const attrName = String(attr.name || '').toLowerCase();
          if (/^(data-|id$|class$|name$|title$|aria-label$)/.test(attrName) || /module|slug|type|block/.test(attrName)) {
            addValue(attr.value);
          }
        });
      });

      return Array.from(tokens).filter(Boolean);
    }

    function getStableStoredNameForCard(el, visibleName) {
      const visibleCanonical = getCanonicalLegacyModuleName(visibleName);
      if (!(el instanceof HTMLElement)) return visibleCanonical;

      // Prefer Divi's legacy/core slug when it is present. Third-party extensions
      // use their own prefixes, so an exact et_pb_* slug is a much safer identity
      // than the translated visible label.
      const coreNames = {
        text: 'Text',
        image: 'Image',
        button: 'Button',
        blurb: 'Blurb',
        gallery: 'Gallery',
        accordion: 'Accordion',
        audio: 'Audio',
        code: 'Code',
        slider: 'Slider',
        video_slider: 'Video Slider',
        contact_form: 'Contact Form',
        email_optin: 'Email Optin',
        bar_counters: 'Bar Counters',
        countdown_timer: 'Countdown Timer',
      };

      const nodes = [el].concat(Array.from(el.querySelectorAll('*')).slice(0, 48));
      for (const node of nodes) {
        if (!(node instanceof Element)) continue;
        for (const attr of Array.from(node.attributes || [])) {
          const value = String(attr.value || '').toLowerCase();
          const match = value.match(/(?:^|[^a-z0-9])et[_-]pb[_-]([a-z0-9_-]{2,80})/i);
          if (!match) continue;
          const slug = match[1].replace(/-/g, '_');
          if (coreNames[slug]) return coreNames[slug];
        }
      }

      return visibleCanonical;
    }

    function cardIdentityScore(card, requestedName) {
      if (!card || !(card.el instanceof HTMLElement)) return 0;
      const wanted = compactToken(getCanonicalLegacyModuleName(requestedName));
      if (!wanted || wanted.length < 2) return 0;

      let best = 0;
      getCardIdentityTokens(card.el).forEach((token) => {
        if (!token) return;
        // Exact stable identity is strong enough to select a module whose visible
        // label has been translated. Partial identities are intentionally kept
        // below the activation threshold: "advancedblurb" must never be treated
        // as the native "blurb" module just because it ends with the same word.
        if (token === wanted) best = Math.max(best, 125);
        else if (token.length >= 4 && (token.endsWith(wanted) || wanted.endsWith(token))) best = Math.max(best, 78);
        else if (wanted.length >= 5 && token.includes(wanted)) best = Math.max(best, 68);
      });
      return best;
    }

    function levenshteinDistance(a, b) {
      a = foldText(a || '');
      b = foldText(b || '');
      if (!a) return b.length;
      if (!b) return a.length;
      const row = Array.from({ length: b.length + 1 }, (_, index) => index);
      for (let i = 1; i <= a.length; i += 1) {
        let previous = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j += 1) {
          const old = row[j];
          row[j] = Math.min(
            row[j] + 1,
            row[j - 1] + 1,
            previous + (a[i - 1] === b[j - 1] ? 0 : 1)
          );
          previous = old;
        }
      }
      return row[b.length];
    }

    function labelSimilarityScore(label, requestedName) {
      const labelFolded = foldText(label);
      const requestedFolded = foldText(requestedName);
      if (!labelFolded || !requestedFolded) return 0;
      if (labelFolded === requestedFolded) return 115;
      if (labelFolded.startsWith(requestedFolded) || requestedFolded.startsWith(labelFolded)) {
        const difference = Math.abs(labelFolded.length - requestedFolded.length);
        if (difference <= 3) return 92 - difference;
      }
      const maxLength = Math.max(labelFolded.length, requestedFolded.length);
      if (maxLength > 16) return 0;
      const similarity = 1 - (levenshteinDistance(labelFolded, requestedFolded) / maxLength);
      return similarity >= 0.78 ? Math.round(70 + similarity * 20) : 0;
    }

    function hasLocalizedModuleSearchSignal(input) {
      if (!(input instanceof HTMLInputElement)) return false;
      const haystack = foldText([
        input.getAttribute('placeholder') || '',
        input.getAttribute('aria-label') || '',
        input.getAttribute('title') || '',
      ].join(' '));

      const tokens = {
        fr: ['module'],
        es: ['modulo'],
        pt: ['modulo'],
        de: ['modul'],
        it: ['modulo'],
        nl: ['module'],
        pl: ['modul'],
        ru: ['модул'],
        tr: ['modul'],
        id: ['modul'],
        ja: ['モジュール'],
        ko: ['모듈'],
        zh: ['模块', '模組'],
        ar: ['وحدة'],
        hi: ['मॉड्यूल', 'माड्यूल'],
      };

      const localeTokens = tokens[getLocaleBase()] || [];
      // Divi currently leaves the module-search placeholder in English in some
      // translated builder locales (for example Spanish and French). Treat the
      // English word as a valid module-search signal for every locale, then add
      // the locale-specific tokens as extra signals.
      if (haystack.includes('module')) return true;
      return localeTokens.some((token) => haystack.includes(foldText(token)));
    }

    function looksLikeKnownLocalizedModuleModal(el) {
      if (!(el instanceof HTMLElement)) return false;
      const input = el.querySelector('input[type="search"], input[placeholder]');
      if (!(input instanceof HTMLInputElement) || !hasLocalizedModuleSearchSignal(input)) return false;

      const text = foldText(el.innerText);
      const locale = getLocaleBase();
      const titlePatterns = {
        fr: [/inserer\s+(?:un\s+)?module/i],
        es: [/insertar\s+(?:un\s+)?modulo/i],
        pt: [/inserir\s+(?:um\s+)?modulo/i],
        de: [/modul\s+einfugen/i, /einfugen.*modul/i],
        it: [/inserisci\s+(?:un\s+)?modulo/i],
        nl: [/module\s+invoegen/i, /voeg.*module/i],
        pl: [/wstaw.*modul/i],
        ru: [/встав.*модул/i],
        tr: [/modul.*ekle/i, /ekle.*modul/i],
        id: [/sisipkan.*modul/i, /tambah.*modul/i],
        ja: [/モジュール.*挿入/i, /モジュール.*追加/i],
        ko: [/모듈.*삽입/i, /모듈.*추가/i],
        zh: [/插入.*模[块組]/i, /添加.*模[块組]/i],
        ar: [/إدراج.*وحدة/i, /إضافة.*وحدة/i],
        hi: [/मॉड्यूल.*(?:डाल|जोड़|सम्मिलित)/i],
      };

      const patterns = titlePatterns[locale] || [];
      if (!patterns.some((pattern) => pattern.test(text))) return false;

      const rect = el.getBoundingClientRect();
      return rect.width >= 280 && rect.height >= 260;
    }

    function looksLikeTranslatedModuleModal(el) {
      if (!(el instanceof HTMLElement)) return false;

      const rect = el.getBoundingClientRect();
      if (rect.width < 280 || rect.height < 260) return false;

      const input = el.querySelector('input[type="search"], input[placeholder]');
      if (!(input instanceof HTMLInputElement)) return false;
      const localizedSearch = hasLocalizedModuleSearchSignal(input);

      // A translated module picker may be opened from inside an element settings
      // panel (nested modules, Woo modules, etc.). In that case the picker can
      // legitimately contain settings-oriented wrappers in its subtree. Only use
      // that signature as a rejection signal when the search field itself does
      // not clearly identify a localized module search.
      if (!localizedSearch && hasSettingsPanelSignature(el)) return false;

      const inputRect = input.getBoundingClientRect();
      if (inputRect.width < rect.width * 0.45) return false;
      if (inputRect.top < rect.top || inputRect.top > rect.top + rect.height * 0.78) return false;

      // Only the real Divi picker owns the close control near the upper-right
      // corner. Inner result/grid wrappers do not, which prevents them from ever
      // receiving Quick Modules' modal width class during live search.
      const hasCloseControl = Array.from(el.querySelectorAll('button, [role="button"]')).some((button) => {
        if (!(button instanceof HTMLElement)) return false;
        const r = button.getBoundingClientRect();
        return r.width >= 18 && r.width <= 72
          && r.height >= 18 && r.height <= 72
          && r.top >= rect.top - 2
          && r.top <= rect.top + Math.min(110, rect.height * 0.22)
          && r.right >= rect.right - Math.min(120, rect.width * 0.25);
      });
      if (!hasCloseControl) return false;

      const tiles = [];
      const candidates = Array.from(el.querySelectorAll('button, [role="button"], [tabindex], div'));
      for (const candidate of candidates) {
        if (!(candidate instanceof HTMLElement) || candidate.closest('.alp-dqm-ui')) continue;
        const r = candidate.getBoundingClientRect();
        if (r.top <= inputRect.bottom - 4) continue;
        if (r.width < 70 || r.width > Math.min(260, rect.width * 0.55)) continue;
        if (r.height < 45 || r.height > 185) continue;
        const text = normalize(candidate.innerText);
        if (!text || text.length > 80) continue;

        // Module-library cards are visual/clickable tiles. Settings fields and
        // option groups should not qualify merely because they happen to fit the
        // same rectangle dimensions.
        const hasVisual = !!candidate.querySelector('svg, img, [class*="icon" i]');
        if (!hasVisual && !isClickable(candidate)) continue;
        tiles.push(r);
      }

      if (tiles.length < (localizedSearch ? 4 : 6)) return false;

      // Require an actual grid: at least two distinct columns and two rows. This
      // rules out Divi's vertically stacked Content/Design/Advanced settings UI.
      const lefts = [];
      const tops = [];
      const addDistinct = (list, value, tolerance) => {
        if (!list.some((existing) => Math.abs(existing - value) <= tolerance)) list.push(value);
      };
      tiles.forEach((r) => {
        addDistinct(lefts, r.left, 24);
        addDistinct(tops, r.top, 28);
      });

      return lefts.length >= 2 && tops.length >= 2;
    }

    function headerLooksLikeModulePicker(header) {
      if (!(header instanceof HTMLElement)) return false;
      const text = foldText(header.innerText || header.textContent || '');
      if (!text) return false;

      // English remains the source UI and is also used by Divi for some strings
      // even when the rest of the builder is translated.
      if (/insert\s+(?:a\s+)?module(?:\s+or\s+row)?/i.test(text)) return true;

      const locale = getLocaleBase();
      const patterns = {
        fr: [/inserer\s+(?:un\s+)?module/i],
        es: [/insertar\s+(?:un\s+)?modulo/i],
        pt: [/inserir\s+(?:um\s+)?modulo/i],
        de: [/modul\s+einfugen/i, /einfugen.*modul/i],
        it: [/inserisci\s+(?:un\s+)?modulo/i],
        nl: [/module\s+invoegen/i, /voeg.*module/i],
        pl: [/wstaw.*modul/i],
        ru: [/встав.*модул/i],
        tr: [/modul.*ekle/i, /ekle.*modul/i],
        id: [/sisipkan.*modul/i, /tambah.*modul/i],
        ja: [/モジュール.*挿入/i, /モジュール.*追加/i],
        ko: [/모듈.*삽입/i, /모듈.*추가/i],
        zh: [/插入.*模[块組]/i, /添加.*模[块組]/i],
        ar: [/إدراج.*وحدة/i, /إضافة.*وحدة/i],
        hi: [/मॉड्यूल.*(?:डाल|जोड़|सम्मिलित)/i],
      };

      return (patterns[locale] || []).some((pattern) => pattern.test(text));
    }

    function headerHasCloseControl(header) {
      if (!(header instanceof HTMLElement)) return false;
      const headerRect = header.getBoundingClientRect();
      return Array.from(header.querySelectorAll('button, [role="button"], [tabindex], [class*="close" i], svg')).some((control) => {
        if (!(control instanceof Element)) return false;
        const target = control instanceof HTMLElement ? control : control.parentElement;
        if (!(target instanceof HTMLElement)) return false;
        const rect = target.getBoundingClientRect();
        if (rect.width < 12 || rect.width > 96 || rect.height < 12 || rect.height > 96) return false;
        return rect.top >= headerRect.top - 6
          && rect.bottom <= headerRect.bottom + 16
          && rect.right >= headerRect.right - Math.min(130, headerRect.width * 0.30);
      });
    }

    function getModalHeaders(root) {
      if (!(root instanceof Element)) return [];
      return Array.from(root.querySelectorAll('.et-vb-modal-header, [class*="et-vb-modal-header"], [class*="modal-header"]'))
        .filter((header) => header instanceof HTMLElement && headerLooksLikeModulePicker(header));
    }

    function findAnchoredModuleModal() {
      const inputs = Array.from(document.querySelectorAll('input[type="search"], input[placeholder], input[aria-label]'));

      for (const input of inputs) {
        if (!(input instanceof HTMLInputElement) || !hasLocalizedModuleSearchSignal(input)) continue;
        const inputRect = input.getBoundingClientRect();
        if (inputRect.width < 180 || inputRect.height < 20) continue;
        if (inputRect.bottom <= 0 || inputRect.right <= 0 || inputRect.top >= window.innerHeight || inputRect.left >= window.innerWidth) continue;

        // The safest identity for Divi's picker is the nearest common ancestor of
        // its module-search input and its standard modal header. This is stable
        // across translations and, unlike the old smallest-area heuristic, cannot
        // jump to an inner result wrapper while React virtualizes the list.
        let node = input.parentElement;
        let depth = 0;
        while (node && node !== document.body && depth < 18) {
          if (node instanceof HTMLElement) {
            const rect = node.getBoundingClientRect();
            if (rect.width >= 280 && rect.height >= 260) {
              const headers = getModalHeaders(node);
              const header = headers.find((candidate) => {
                if (!headerHasCloseControl(candidate)) return false;
                const hr = candidate.getBoundingClientRect();
                return hr.top >= rect.top - 8
                  && hr.top <= rect.top + Math.min(140, rect.height * 0.25)
                  && hr.left >= rect.left - 8
                  && hr.right <= rect.right + 8;
              });

              if (header) {
                node.dataset.alpDqmModalAnchor = 'header-search';
                return node;
              }
            }
          }
          node = node.parentElement;
          depth += 1;
        }
      }

      return null;
    }

    function findBestModal(candidates, matcher) {
      let best = null;
      let bestArea = Infinity;

      for (const el of candidates) {
        if (!matcher(el)) continue;
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (r.bottom <= 0 || r.right <= 0 || r.top >= window.innerHeight || r.left >= window.innerWidth) continue;
        const area = r.width * r.height;
        if (r.width > 280 && r.height > 260 && area < bestArea) {
          best = el;
          bestArea = area;
        }
      }
      return best;
    }

    function findModal() {
      // Primary path for Divi 5.11+: use the real add-module shell itself.
      // This is the element that owns the background, header, tabs and scroll
      // viewport. Keeping Quick Modules anchored here prevents an inner wrapper
      // from becoming the sizing reference.
      const nativeShell = getNativeAddModuleShell(null);
      if (nativeShell) {
        // Divi 5.15.1 keeps the same divi/add-module shell while switching
        // between New Module, New Row and Add From Library. The library search
        // field is intentionally not a "module" search field, so use Divi's
        // modal store as the primary identity when it is available.
        const diviState = getDiviAddModuleState();
        if (diviState.tab) return nativeShell;

        const nativeSearch = getSearchInput(nativeShell);
        if (nativeSearch instanceof HTMLInputElement && hasLocalizedModuleSearchSignal(nativeSearch)) {
          return nativeShell;
        }
      }

      // Fallback for older/different Divi builds.
      const anchoredModal = findAnchoredModuleModal();
      if (anchoredModal) return anchoredModal;

      const candidates = Array.from(document.querySelectorAll('[role="dialog"], body > div, body *'));

      // Backward-compatible English fallback for older/different Divi builds.
      const englishModal = findBestModal(candidates, looksLikeEnglishModuleModal);
      if (isEnglishUi()) return englishModal;
      if (englishModal) return englishModal;

      // If the current translated Divi build does not expose the standard modal
      // header classes, retain the positive localized detector before the final
      // hardened structural fallback.
      const localizedModal = findBestModal(candidates, looksLikeKnownLocalizedModuleModal);
      if (localizedModal) return localizedModal;

      return findBestModal(candidates, looksLikeTranslatedModuleModal);
    }

    function resetElementEnhancements(root) {
      if (!(root instanceof Element)) return;

      root.querySelectorAll('.alp-dqm-ui').forEach((node) => node.remove());
      root.querySelectorAll('.alp-dqm-star').forEach((node) => node.remove());
      document.querySelectorAll('.alp-dqm-star-overlay-layer').forEach((layer) => {
        if (layer._alpDqmModal === root) layer.remove();
      });
      root.querySelectorAll('[data-alp-dqm-card="1"]').forEach((node) => {
        node.classList.remove('alp-dqm-card');
        delete node.dataset.alpDqmCard;
        delete node.dataset.alpDqmName;
      });

      if (root instanceof HTMLElement) {
        root.classList.remove('alp-dqm-modal', 'alp-dqm-host', 'alp-dqm-theme-light', 'alp-dqm-theme-dark', 'alp-dqm-compact', 'alp-dqm-is-narrow', 'alp-dqm-is-xnarrow');
        delete root.dataset.alpDqmTheme;
        delete root.dataset.alpDqmPreviewWidth;
        delete root.dataset.alpDqmModalAnchor;
        delete root.dataset.alpDqmPlacementReady;
        delete root.dataset.alpDqmUserMoved;
        delete root.dataset.alpDqmTranslateX;
        delete root.dataset.alpDqmTranslateY;
        root.style.removeProperty('--alp-dqm-compact-width');
        root.style.removeProperty('--alp-dqm-modal-width');
        root.classList.remove('alp-dqm-width-override');
        // Divi owns inline width and max-width on its native modal. Do not
        // remove these values when cleaning up Quick Modules' own UI.
        root.style.removeProperty('translate');
      }
    }

    function cleanupInactiveEnhancements(activeModal) {
      document.querySelectorAll('.alp-dqm-ui').forEach((ui) => {
        if (!activeModal || !activeModal.contains(ui)) ui.remove();
      });

      document.querySelectorAll('.alp-dqm-host, .alp-dqm-modal').forEach((modal) => {
        if (modal !== activeModal) resetElementEnhancements(modal);
      });

      // Body-level Favorite overlays deliberately live outside Divi's React tree.
      // Keep only the layer associated with the currently active Add Module modal.
      document.querySelectorAll('.alp-dqm-star-overlay-layer').forEach((layer) => {
        if (!activeModal || layer._alpDqmModal !== activeModal) layer.remove();
      });

      // Remove any legacy in-modal star left by an older cached build.
      document.querySelectorAll('.alp-dqm-star').forEach((star) => {
        if (star.closest('.alp-dqm-star-overlay-layer')) return;
        if (!activeModal || !activeModal.contains(star)) star.remove();
      });
    }

    function getSearchInput(modal) {
      return modal.querySelector('input[placeholder*="module" i], input[type="search"], input');
    }

    function getSearchBlock(modal) {
      const input = getSearchInput(modal);
      if (!input) return null;

      let node = input.parentElement;
      let best = node;
      const modalRect = modal.getBoundingClientRect();

      while (node && node !== modal) {
        const rect = node.getBoundingClientRect();
        if (rect.width >= modalRect.width * 0.55 && rect.height <= 90) best = node;
        if (rect.height > 110) break;
        node = node.parentElement;
      }

      return best;
    }

    function getComponentMetaFromCard(el, visibleName) {
      if (!(el instanceof HTMLElement)) return null;

      // Divi 5.15 currently puts component metadata directly on the native
      // picker button. Also accept a descendant/ancestor as a defensive fallback
      // so a future wrapper change does not make Components fall back to name-only
      // detection.
      let componentCard = el.matches('[data-component-id]') ? el : null;
      if (!(componentCard instanceof HTMLElement)) {
        const descendant = el.querySelector('[data-component-id]');
        if (descendant instanceof HTMLElement) componentCard = descendant;
      }
      if (!(componentCard instanceof HTMLElement)) {
        const ancestor = el.closest('[data-component-id]');
        if (ancestor instanceof HTMLElement) componentCard = ancestor;
      }

      if (!(componentCard instanceof HTMLElement)) return null;

      const id = String(componentCard.getAttribute('data-component-id') || '').trim();
      const libraryType = normalize(componentCard.getAttribute('data-component-library-type') || '').toLowerCase();
      const moduleName = normalize(componentCard.getAttribute('data-module-name') || '');
      if (!/^\d+$/.test(id) || Number(id) < 1 || !libraryType || !moduleName) return null;

      return {
        id,
        libraryType,
        moduleName,
        name: normalize(visibleName || ''),
        el: componentCard,
      };
    }

    function getStoredIdentityForCard(el, visibleName) {
      const component = getComponentMetaFromCard(el, visibleName);
      if (component) return serializeComponentStoredIdentity(component, visibleName);
      return getStableStoredNameForCard(el, visibleName);
    }

    function getCardName(el) {
      if (!(el instanceof HTMLElement)) return '';
      const stored = normalize(el.dataset.alpDqmName || '');
      // Native module labels are effectively static while the picker is open, but
      // Divi Components can be renamed while keeping the same stable component ID.
      // Re-read Component card text so saved shortcut labels can follow the rename.
      if (!getComponentMetaFromCard(el) && stored && !/[★☆]\s*$/.test(stored)) return stored;

      const clone = el.cloneNode(true);
      clone.querySelectorAll('.alp-dqm-star, .alp-dqm-ui').forEach((node) => node.remove());
      return normalize(clone.innerText).replace(/\s*[★☆]+\s*$/g, '').trim();
    }

    function isClickable(el) {
      if (!(el instanceof HTMLElement)) return false;
      const style = getComputedStyle(el);
      return el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.tabIndex >= 0 || style.cursor === 'pointer';
    }

    function getDirectComponentName(el) {
      if (!(el instanceof HTMLElement)) return '';

      // Divi 5.15.1 renders Component names as direct text inside the native
      // picker button. Use textContent for Components instead of relying on
      // innerText from a detached clone. This stays reliable across React
      // reconciliation, duplicate labels, renamed Components and selected tiles.
      const text = normalize(el.textContent || '').replace(/\s*[★☆]+\s*$/g, '').trim();
      if (text) return text;

      const value = normalize(el.getAttribute('value') || '');
      return value && !/^component-\d+$/i.test(value) ? value : '';
    }

    function getModuleCards(modal) {
      if (!modal) return [];

      // Divi 5.15.1 renders the picker options as direct BUTTON children of
      // .et-vb-module-picker-options. Collect those direct children first instead
      // of relying on a CSS class being present on every React render. This is
      // intentionally per DOM tile: no de-duplication by label or component ID.
      const optionsRoot = modal.querySelector('.et-vb-module-picker-options');
      const directOptions = optionsRoot instanceof HTMLElement
        ? Array.from(optionsRoot.children).filter((el) => (
            el instanceof HTMLButtonElement && !el.closest('.alp-dqm-ui')
          ))
        : [];

      // Also include any canonical picker buttons that are not direct children,
      // preserving compatibility with older or future Divi markup.
      const explicitOptions = Array.from(modal.querySelectorAll('.et-vb-module-picker-option'))
        .filter((el) => el instanceof HTMLElement && !el.closest('.alp-dqm-ui'));

      const pickerOptions = directOptions.concat(
        explicitOptions.filter((el) => !directOptions.includes(el))
      );

      if (pickerOptions.length) {
        const cards = [];
        const seenElements = new Set();

        const pushCard = (el) => {
          if (!(el instanceof HTMLElement) || seenElements.has(el)) return;

          const value = normalize(el.getAttribute('value') || '');
          const isComponent = el.matches('[data-component-id]')
            || /^component-[^\s]+$/i.test(value)
            || el.classList.contains('et-vb-module-picker-option--component');

          const text = isComponent ? getDirectComponentName(el) : getCardName(el);
          if (!text || text.length > 70) return;

          seenElements.add(el);
          cards.push({ el, name: text });
        };

        pickerOptions.forEach(pushCard);

        if (cards.length) return cards;
      }

      // Compatibility fallback for older/changed Divi picker markup.
      const modalRect = modal.getBoundingClientRect();
      const searchInput = getSearchInput(modal);
      const searchRect = searchInput instanceof HTMLElement ? searchInput.getBoundingClientRect() : null;
      const all = Array.from(modal.querySelectorAll('button, [role="button"], [tabindex], div'));
      const seen = new Set();
      const cards = [];

      for (const el of all) {
        if (!(el instanceof HTMLElement) || el.closest('.alp-dqm-ui')) continue;
        const text = getCardName(el);
        if (!text || text.length > 70) continue;
        if (/^(New Module|New Row|Add From Library|Favorites|Recent)$/i.test(text)) continue;
        if (/Search for a module/i.test(text)) continue;

        const r = el.getBoundingClientRect();
        if (searchRect && r.top <= searchRect.bottom - 4) continue;
        if (r.width < 70 || r.width > Math.min(250, modalRect.width * 0.52)) continue;
        if (r.height < 48 || r.height > 180) continue;
        if (r.left < modalRect.left - 2 || r.right > modalRect.right + 2) continue;

        const hasVisual = !!el.querySelector('svg, img, [class*="icon" i]');
        if (!hasVisual && !isClickable(el)) continue;

        const component = getComponentMetaFromCard(el, text);
        const key = component ? 'component:' + componentIdentityKey(component) : text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cards.push({ el, name: text });
      }

      return cards;
    }

    function isQualifiedVariantLabel(label, aliases) {
      const folded = foldText(label);
      if (!folded) return false;

      return aliases.some((alias) => {
        const needle = foldText(alias);
        if (!needle || folded === needle || needle.length < 3) return false;
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp('(?:^|\\s)' + escaped + '(?:$|\\s)', 'i').test(folded) && folded.split(/\s+/).length > needle.split(/\s+/).length;
      });
    }

    function findCardByName(modal, name) {
      const cards = getModuleCards(modal);
      const requestedComponent = parseComponentStoredIdentity(name);

      if (requestedComponent) {
        return cards.find((card) => {
          const candidate = getComponentMetaFromCard(card.el, card.name);
          return candidate && sameComponentIdentity(candidate, requestedComponent);
        }) || null;
      }

      const canonicalName = getCanonicalLegacyModuleName(name);
      const aliases = getModuleAliasCandidates(canonicalName || name);
      const foldedAliases = aliases.map((alias) => foldText(alias));

      // First choice: exact visible label, including a Divi-provided localized
      // alias when the stored favorite was created under another UI language.
      const exact = cards.find((card) => foldedAliases.includes(foldText(card.name)));
      if (exact) return exact;

      // Divi 5 module tiles normally expose their block/module slug somewhere in
      // data attributes or classes. Only exact/stable identities may select a tile
      // by themselves. A partial identity such as "advancedblurb" is not enough
      // to stand in for the native "blurb" module.
      let best = null;
      let bestScore = 0;
      cards.forEach((card) => {
        let score = Math.max(cardIdentityScore(card, name), cardIdentityScore(card, canonicalName));
        aliases.forEach((alias) => {
          score = Math.max(score, cardIdentityScore(card, alias), labelSimilarityScore(card.name, alias));
        });

        // A visible qualified/third-party variant ("Advanced Blurb",
        // "Supreme Button", etc.) must never win a fuzzy resolution for a shorter
        // stored native module name. Exact visible aliases were already handled
        // above, so capping here is safe.
        if (isQualifiedVariantLabel(card.name, aliases)) score = Math.min(score, 82);

        if (score > bestScore) {
          best = card;
          bestScore = score;
        }
      });

      // Wrong insertion is worse than a visible "not found" message. Require an
      // exact stable identity or an exceptionally strong localized-label match.
      return bestScore >= 100 ? best : null;
    }

    function resolveNativeCardFromTarget(target) {
      if (!state.modal || !(target instanceof Element) || !state.modal.contains(target)) return null;

      const decorated = target.closest('[data-alp-dqm-card="1"]');
      if (decorated) {
        const name = decorated.dataset.alpDqmName || getCardName(decorated);
        return { el: decorated, name, storedName: getStoredIdentityForCard(decorated, name) };
      }

      const containing = getModuleCards(state.modal)
        .filter((card) => card.el.contains(target) || target.contains(card.el))
        .sort((a, b) => {
          const ar = a.el.getBoundingClientRect();
          const br = b.el.getBoundingClientRect();
          return (ar.width * ar.height) - (br.width * br.height);
        });

      const card = containing[0] || null;
      if (!card) return null;
      return {
        el: card.el,
        name: card.name,
        storedName: getStoredIdentityForCard(card.el, card.name),
      };
    }

    function addRecent(name) {
      name = canonicalizeStoredIdentity(normalize(name).replace(/\s*[★☆]+\s*$/g, '').trim());
      if (!name) return;

      const next = [name].concat(state.recent.filter((item) => item !== name)).slice(0, Number(cfg.maxRecent) || 8);
      if (next.join('\u0000') === state.recent.join('\u0000')) return;

      state.recent = next;
      save();
      renderQuickUI(state.modal);
    }

    function showFeedback(message, type) {
      if (!state.modal || !document.contains(state.modal)) return;
      const feedback = state.modal.querySelector('.alp-dqm-feedback');
      if (!feedback) return;

      clearTimeout(state.feedbackTimer);
      feedback.textContent = message;
      feedback.classList.remove('is-success', 'is-error');
      if (type === 'success') feedback.classList.add('is-success');
      if (type === 'error') feedback.classList.add('is-error');
      feedback.classList.add('is-visible');
      state.feedbackTimer = setTimeout(() => {
        feedback.classList.remove('is-visible', 'is-success', 'is-error');
      }, 1900);
    }

    function removeFavorite(name) {
      name = canonicalizeStoredIdentity(normalize(name));
      if (!name || !state.favorites.includes(name)) return;

      state.favorites = state.favorites.filter((item) => item !== name);
      save();
      enhanceModal(state.modal);
      showFeedback(format(cfg.strings.removedFavorite, getLocalizedDisplayName(name)), 'error');
    }

    function toggleFavorite(name) {
      name = canonicalizeStoredIdentity(normalize(name));
      if (!name) return;

      if (state.favorites.includes(name)) {
        removeFavorite(name);
        return;
      }

      state.favorites.push(name);
      state.activeQuickTab = 'favorites';
      save();
      enhanceModal(state.modal);
      showFeedback(format(cfg.strings.addedFavorite, getLocalizedDisplayName(name)), 'success');
    }

    function reorderFavorite(sourceName, targetName, placeAfter) {
      const sourceIndex = state.favorites.indexOf(sourceName);
      const targetIndex = state.favorites.indexOf(targetName);
      if (sourceIndex < 0 || targetIndex < 0 || sourceName === targetName) return;

      const next = state.favorites.slice();
      next.splice(sourceIndex, 1);
      let insertIndex = next.indexOf(targetName);
      if (placeAfter) insertIndex += 1;
      next.splice(insertIndex, 0, sourceName);

      if (next.join('\u0000') === state.favorites.join('\u0000')) return;
      state.favorites = next;
      save();
      renderQuickUI(state.modal);
    }

    function setInputValue(input, value) {
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (descriptor && descriptor.set) descriptor.set.call(input, value);
      else input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function getActivationTarget(card) {
      if (!card || !(card.el instanceof HTMLElement)) return null;

      // Divi Components read their stable identity from data-component-* on the
      // native picker button. Trigger that button directly so React receives the
      // exact currentTarget Divi expects.
      const component = getComponentMetaFromCard(card.el, card.name);
      if (component && component.el instanceof HTMLElement) return component.el;

      // Prefer the element that is physically under the middle of the Divi tile.
      // This is more reliable with Divi 5 than guessing which wrapper owns React's
      // click/pointer handler, because the event can bubble to the correct wrapper.
      const rect = card.el.getBoundingClientRect();
      const points = [
        [rect.left + rect.width * 0.50, rect.top + rect.height * 0.58],
        [rect.left + rect.width * 0.50, rect.top + rect.height * 0.42],
        [rect.left + rect.width * 0.35, rect.top + rect.height * 0.55],
      ];

      for (const point of points) {
        let hit = document.elementFromPoint(Math.round(point[0]), Math.round(point[1]));
        if (!(hit instanceof Element) || hit.closest('.alp-dqm-star, .alp-dqm-ui')) continue;
        if (!(card.el.contains(hit) || hit.contains(card.el))) continue;

        while (hit && !(hit instanceof HTMLElement)) hit = hit.parentElement;
        if (hit instanceof HTMLElement) return hit;
      }

      const child = Array.from(card.el.querySelectorAll('button, [role="button"], [tabindex]'))
        .find((el) => el instanceof HTMLElement && !el.closest('.alp-dqm-star'));
      return child instanceof HTMLElement ? child : card.el;
    }

    function dispatchDiviActivation(target) {
      if (!(target instanceof HTMLElement)) return false;

      try { target.focus({ preventScroll: true }); } catch (e) {}

      // A single synthetic click is enough for Divi's React onClick handler.
      // Earlier builds replayed pointerdown/mousedown/pointerup/mouseup *and* click,
      // which can cause Divi 5 to treat one shortcut activation as two insertions.
      try {
        target.click();
        return true;
      } catch (e) {
        try {
          target.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            button: 0,
          }));
          return true;
        } catch (ignored) {
          return false;
        }
      }
    }

    function activateNativeCard(card, name) {
      const target = getActivationTarget(card);
      if (!(target instanceof HTMLElement)) return false;

      addRecent(getStoredIdentityForCard(card.el, card.name || name));
      return dispatchDiviActivation(target);
    }

    function waitForCard(name, timeout) {
      const started = performance.now();
      return new Promise((resolve) => {
        const check = () => {
          if (!state.modal || !document.contains(state.modal)) return resolve(null);
          const card = findCardByName(state.modal, name);
          if (card) return resolve(card);
          if (performance.now() - started >= timeout) return resolve(null);
          setTimeout(check, 45);
        };
        check();
      });
    }

    function getScrollableAncestor(el) {
      let node = el instanceof HTMLElement ? el : null;

      while (node) {
        const style = getComputedStyle(node);
        if (['auto', 'scroll'].includes(style.overflow) || ['auto', 'scroll'].includes(style.overflowY)) return node;
        node = node.parentElement;
      }

      return null;
    }

    async function waitForComponentCardById(name, timeout) {
      const component = parseComponentStoredIdentity(name);
      if (!component || !state.modal || !document.contains(state.modal)) return null;

      const started = performance.now();
      const input = getSearchInput(state.modal);

      if (input instanceof HTMLInputElement && input.value) {
        setInputValue(input, '');
        await new Promise((resolve) => setTimeout(resolve, 60));
      }

      const options = state.modal.querySelector('.et-vb-module-picker-options');
      const scroller = getScrollableAncestor(options);
      const originalScrollTop = scroller instanceof HTMLElement ? scroller.scrollTop : 0;

      while (performance.now() - started < timeout) {
        const card = findCardByName(state.modal, name);
        if (card) return card;

        if (!(scroller instanceof HTMLElement)) break;

        const beforeHeight = scroller.scrollHeight;
        scroller.scrollTop = scroller.scrollHeight;
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }));

        await new Promise((resolve) => setTimeout(resolve, 180));

        const afterCard = findCardByName(state.modal, name);
        if (afterCard) return afterCard;

        if (scroller.scrollHeight === beforeHeight && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break;
      }

      if (scroller instanceof HTMLElement) scroller.scrollTop = originalScrollTop;
      return findCardByName(state.modal, name);
    }

    async function clickModuleByName(name) {
      if (!state.modal || !document.contains(state.modal) || state.launchLocked) return;

      state.launchLocked = true;
      const unlock = () => {
        setTimeout(() => { state.launchLocked = false; }, 350);
      };

      let activated = false;

      try {
        let card = findCardByName(state.modal, name);
        if (card && activateNativeCard(card, name)) {
          activated = true;
          return;
        }

        const input = getSearchInput(state.modal);
        if (!input) return;
        const oldValue = input.value;
        const searchTerms = getModuleSearchTerms(name);

        for (const term of searchTerms) {
          setInputValue(input, term);
          card = await waitForCard(name, 900);
          if (card && activateNativeCard(card, name)) {
            activated = true;
            return;
          }
        }

        // Component names can be changed after they are favorited. Their stable
        // Divi component ID does not change, so clear the text filter and let
        // Divi lazy-load component cards until the matching ID appears.
        if (parseComponentStoredIdentity(name)) {
          card = await waitForComponentCardById(name, 1800);
          if (card && activateNativeCard(card, name)) {
            activated = true;
            return;
          }
        }

        setInputValue(input, oldValue || '');
        showFeedback(format(cfg.strings.moduleNotFound || 'Could not find %s in the current module list.', getLocalizedDisplayName(name)), 'error');
      } finally {
        // Keep a brief lock after activation so a pointer/click sequence, keyboard
        // repeat, or a fast double click cannot insert the same module twice.
        unlock();
        if (!activated && state.modal && document.contains(state.modal)) scheduleEnhance();
      }
    }

    function getLocalizedDisplayName(name) {
      const component = parseComponentStoredIdentity(name);
      if (component) {
        return state.componentLabels[componentIdentityKey(component)] || component.name;
      }

      const canonical = getCanonicalLegacyModuleName(name);
      if (!canonical) return normalize(name);

      if (state.localizedLabels[canonical]) return state.localizedLabels[canonical];

      const builtin = getBuiltinModuleAliases(canonical);
      if (builtin.length) return builtin[0];

      const aliases = getModuleAliasCandidates(canonical);
      const currentAlias = aliases.find((alias) => foldText(alias) !== foldText(canonical));
      return currentAlias || canonical;
    }

    function getStoredFavoriteForCard(cardName, el) {
      const component = getComponentMetaFromCard(el, cardName);
      if (component) {
        return state.favorites.find((storedName) => sameComponentIdentity(storedName, component)) || '';
      }

      const stableCardName = getStableStoredNameForCard(el, cardName);
      const foldedCard = foldText(cardName);
      return state.favorites.find((storedName) => {
        if (parseComponentStoredIdentity(storedName)) return false;
        if (getCanonicalLegacyModuleName(storedName) === stableCardName) return true;
        return getModuleAliasCandidates(storedName).some((alias) => foldText(alias) === foldedCard);
      }) || '';
    }

    function makeFavoriteShortcut(name) {
      const item = document.createElement('div');
      item.className = 'alp-dqm-shortcut alp-dqm-favorite-shortcut';
      item.dataset.alpDqmFavoriteItem = name;
      item.dataset.alpDqmAction = 'launch-favorite';
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      const displayName = getLocalizedDisplayName(name);
      item.setAttribute('aria-label', displayName);

      const handle = document.createElement('span');
      handle.className = 'alp-dqm-drag-handle';
      handle.dataset.alpDqmDragHandle = '1';
      handle.setAttribute('aria-hidden', 'true');
      handle.textContent = '⋮⋮';
      handle.title = cfg.strings.dragFavorite || 'Drag to reorder';

      const label = document.createElement('span');
      label.className = 'alp-dqm-shortcut-label';
      label.textContent = displayName;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'alp-dqm-remove-favorite';
      remove.dataset.alpDqmAction = 'remove-favorite';
      remove.dataset.alpDqmName = name;
      remove.textContent = '★';
      remove.title = format(cfg.strings.removeFavoriteNamed || 'Remove %s from favorites', displayName);
      remove.setAttribute('aria-label', remove.title);

      item.appendChild(handle);
      item.appendChild(label);
      item.appendChild(remove);
      return item;
    }


    function setClockIcon(container) {
      if (!(container instanceof HTMLElement)) return;

      const svgNamespace = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNamespace, 'svg');
      svg.setAttribute('class', 'alp-dqm-clock-svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');

      const circle = document.createElementNS(svgNamespace, 'circle');
      circle.setAttribute('cx', '12');
      circle.setAttribute('cy', '12');
      circle.setAttribute('r', '8.5');

      const path = document.createElementNS(svgNamespace, 'path');
      path.setAttribute('d', 'M12 7.5v5l3.25 2');

      svg.appendChild(circle);
      svg.appendChild(path);
      container.replaceChildren(svg);
    }

    function makeRecentShortcut(name) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'alp-dqm-shortcut alp-dqm-recent-shortcut';
      button.dataset.alpDqmAction = 'launch-recent';
      button.dataset.alpDqmName = name;
      const displayName = getLocalizedDisplayName(name);
      button.title = displayName;

      const icon = document.createElement('span');
      icon.className = 'alp-dqm-shortcut-icon';
      icon.setAttribute('aria-hidden', 'true');
      setClockIcon(icon);

      const label = document.createElement('span');
      label.className = 'alp-dqm-shortcut-label';
      label.textContent = displayName;

      button.appendChild(icon);
      button.appendChild(label);
      return button;
    }

    function makeQuickTab(key, label, count) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'alp-dqm-tab';
      button.dataset.alpDqmAction = 'quick-tab';
      button.dataset.alpDqmTab = key;
      button.setAttribute('aria-pressed', state.activeQuickTab === key ? 'true' : 'false');

      const icon = document.createElement('span');
      icon.className = 'alp-dqm-tab-icon';
      icon.setAttribute('aria-hidden', 'true');
      if (key === 'favorites') {
        icon.textContent = '★';
      } else {
        setClockIcon(icon);
      }

      const text = document.createElement('span');
      text.textContent = label;

      const badge = document.createElement('span');
      badge.className = 'alp-dqm-count';
      badge.textContent = String(count);

      button.appendChild(icon);
      button.appendChild(text);
      button.appendChild(badge);
      return button;
    }

    function getAccessibleBuilderDocuments() {
      const docs = [document];
      try {
        if (window.top && window.top.document && window.top.document !== document) {
          docs.push(window.top.document);
        }
      } catch (e) {}
      try {
        if (window.parent && window.parent.document && !docs.includes(window.parent.document)) {
          docs.push(window.parent.document);
        }
      } catch (e) {}
      return docs;
    }

    function collectOpenRoots(doc) {
      const roots = [doc];
      const queue = [doc.documentElement];
      const seen = new Set();

      while (queue.length) {
        const node = queue.shift();
        if (!node || node.nodeType !== 1 || seen.has(node)) continue;
        seen.add(node);

        if (node.shadowRoot) {
          roots.push(node.shadowRoot);
          Array.from(node.shadowRoot.querySelectorAll('*')).forEach((child) => queue.push(child));
        }

        Array.from(node.children || []).forEach((child) => queue.push(child));
      }

      return roots;
    }

    function extractPreviewPx(el) {
      if (!el || el.nodeType !== 1) return null;
      const values = [];
      if ('value' in el && typeof el.value === 'string') values.push(el.value);
      ['value', 'aria-label', 'title', 'placeholder', 'data-value'].forEach((attr) => {
        const value = el.getAttribute && el.getAttribute(attr);
        if (value) values.push(value);
      });
      if (el.textContent) values.push(el.textContent);

      for (const raw of values) {
        const normalized = String(raw || '').replace(/\s+/g, ' ').trim();
        const match = normalized.match(/(?:^|\s)(\d{3,4})\s*px(?:$|\s)/i) || normalized.match(/^(\d{3,4})\s*px$/i);
        if (!match) continue;
        const value = parseInt(match[1], 10);
        if (Number.isFinite(value) && value >= 260 && value <= 1600) return value;
      }
      return null;
    }

    function getDiviPreviewWidth() {
      const matches = [];

      getAccessibleBuilderDocuments().forEach((doc) => {
        const view = doc.defaultView || window;
        collectOpenRoots(doc).forEach((root) => {
          let candidates = [];
          try {
            candidates = Array.from(root.querySelectorAll('input, [contenteditable="true"], button, [role="button"], span, div'));
          } catch (e) {}

          candidates.forEach((el) => {
            let rect;
            try { rect = el.getBoundingClientRect(); } catch (e) { return; }
            if (!rect || rect.width <= 0 || rect.height <= 0) return;
            if (rect.top < -2 || rect.top > 130) return;
            if (rect.left < -2 || rect.left > view.innerWidth) return;
            if (rect.width > 260 || rect.height > 90) return;

            const value = extractPreviewPx(el);
            if (value === null) return;

            // Prefer compact controls near the center/top toolbar over large wrappers.
            const score = rect.top + (rect.width * 0.05) + Math.abs(value - 484) * 0.001;
            matches.push({ value, score });
          });
        });
      });

      if (!matches.length) return null;
      matches.sort((a, b) => a.score - b.score);
      return matches[0].value;
    }

    function getNativeAddModuleShell(modal) {
      const selector = '.et-vb-modal.et-vb-modal--main.et-vb-modal--add-module';

      if (modal instanceof HTMLElement) {
        if (modal.matches(selector)) return modal;
        const ancestor = modal.closest(selector);
        if (ancestor instanceof HTMLElement) return ancestor;
      }

      const search = modal instanceof HTMLElement ? getSearchInput(modal) : null;
      if (search instanceof HTMLElement) {
        const ancestor = search.closest(selector);
        if (ancestor instanceof HTMLElement) return ancestor;
      }

      const shells = Array.from(document.querySelectorAll(selector));
      return shells.find((shell) => {
        if (!(shell instanceof HTMLElement)) return false;
        const rect = shell.getBoundingClientRect();
        const style = getComputedStyle(shell);
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && rect.width > 280
          && rect.height > 260
          && rect.bottom > 0
          && rect.right > 0
          && rect.top < window.innerHeight
          && rect.left < window.innerWidth;
      }) || null;
    }


    function getDiviAddModuleState() {
      const views = [window];

      try {
        if (window.top && window.top !== window) views.push(window.top);
      } catch (e) {}

      // Divi 5.19.1 owns the modal-library store in window.divi.data.
      // Keep WordPress' data registry as a fallback for older integrations.
      // Prefer an actual tab value to avoid treating native Library/Row tabs
      // as Quick Modules when another registry contains only stale dimensions.
      let fallbackDimension = null;
      for (const view of views) {
        const registries = [
          view && view.divi && view.divi.data,
          view && view.wp && view.wp.data,
        ];

        for (const data of registries) {
          try {
            if (!data || typeof data.select !== 'function') continue;

            const store = data.select('divi/modal-library');
            if (!store || typeof store.getModalProperty !== 'function') continue;

            const tab = store.getModalProperty({
              modalName: 'divi/add-module',
              property: 'tab',
            });
            const dimension = store.getModalProperty({
              modalName: 'divi/add-module',
              property: 'dimension',
            });
            const validDimension = dimension && typeof dimension === 'object' ? dimension : null;

            if (typeof tab === 'string' && tab) {
              return { tab, dimension: validDimension };
            }
            if (!fallbackDimension && validDimension) fallbackDimension = validDimension;
          } catch (e) {}
        }
      }

      return { tab: '', dimension: fallbackDimension };
    }

    function isQuickModulesPickerTab(modal) {
      const diviState = getDiviAddModuleState();

      // Divi 5.15.1 exposes these exact internal tab IDs:
      // add-module, add-nested-row and add-from-library.
      if (diviState.tab) return diviState.tab === 'add-module';

      // DOM fallback for builds where the data store is not reachable.
      if (modal instanceof HTMLElement) {
        const activeTab = modal.querySelector('.et-vb-modal-tab--active');
        if (activeTab instanceof HTMLElement) {
          const text = foldText(activeTab.innerText || activeTab.textContent || '');
          if (/add\s+from\s+library|new\s+row/i.test(text)) return false;
          if (/new\s+module/i.test(text)) return true;
        }

        const input = getSearchInput(modal);
        if (input instanceof HTMLInputElement) return hasLocalizedModuleSearchSignal(input);
      }

      // Preserve compatibility with older Divi builds when no reliable tab
      // identity is exposed.
      return true;
    }

    function restoreDiviManagedShellForNativeTab(modal) {
      if (!(modal instanceof HTMLElement)) return;

      const nativeShell = getNativeAddModuleShell(modal);
      if (!(nativeShell instanceof HTMLElement)) return;

      // Never write Divi's native width back from the modal store. In 5.15.1 the
      // Add From Library tab calculates a fluid width from the current top-window
      // width, builder bar and sidebars. Re-applying a stale stored width can make
      // the library dramatically narrower than Divi intended.
      //
      // Quick Modules now owns only this temporary class/custom property. Removing
      // them instantly reveals Divi's untouched native inline width.
      nativeShell.classList.remove('alp-dqm-width-override');
      nativeShell.style.removeProperty('--alp-dqm-modal-width');
      nativeShell.style.removeProperty('--alp-dqm-compact-width');
      delete nativeShell.dataset.alpDqmCompact;
      delete nativeShell.dataset.alpDqmXCompact;

      // The draggable/recentering behavior belongs only to the module picker.
      // Library and row tabs should use Divi's own placement untouched.
      modal.style.removeProperty('translate');
      delete modal.dataset.alpDqmTranslateX;
      delete modal.dataset.alpDqmTranslateY;
      delete modal.dataset.alpDqmPlacementReady;
      delete modal.dataset.alpDqmUserMoved;
      modal.classList.remove('alp-dqm-modal-dragging');
      document.documentElement.classList.remove('alp-dqm-dragging-active');
    }

    function suspendQuickModulesForNativeTab(modal) {
      if (!(modal instanceof HTMLElement)) return;

      modal.querySelectorAll('.alp-dqm-ui').forEach((node) => node.remove());
      modal.querySelectorAll('.alp-dqm-star').forEach((node) => node.remove());

      document.querySelectorAll('.alp-dqm-star-overlay-layer').forEach((layer) => {
        if (layer._alpDqmModal === modal) layer.remove();
      });

      modal.querySelectorAll('[data-alp-dqm-card="1"]').forEach((node) => {
        node.classList.remove('alp-dqm-card');
        delete node.dataset.alpDqmCard;
        delete node.dataset.alpDqmName;
      });

      modal.classList.remove(
        'alp-dqm-modal',
        'alp-dqm-host',
        'alp-dqm-theme-light',
        'alp-dqm-theme-dark',
        'alp-dqm-draggable',
        'alp-dqm-compact',
        'alp-dqm-is-narrow',
        'alp-dqm-is-xnarrow',
        'alp-dqm-width-override'
      );

      delete modal.dataset.alpDqmTheme;
      delete modal.dataset.alpDqmPreviewWidth;
      state.activeQuickTab = null;

      restoreDiviManagedShellForNativeTab(modal);
    }

    function syncPreviewModalWidth(modal) {
      if (!(modal instanceof HTMLElement)) return;

      if (!isQuickModulesPickerTab(modal)) {
        restoreDiviManagedShellForNativeTab(modal);
        return;
      }

      const previewWidth = getDiviPreviewWidth();
      modal.dataset.alpDqmPreviewWidth = previewWidth === null ? '' : String(previewWidth);

      const nativeShell = getNativeAddModuleShell(modal);
      if (!(nativeShell instanceof HTMLElement)) return;

      // Divi 5.11.1 keeps some internal picker wrappers at their own geometry.
      // The reliable fix is to size the real native dialog shell, exactly like
      // the manual DevTools rule that fixes the overflow. Never size an inferred
      // inner wrapper.
      let desiredWidth = 600;
      if (previewWidth !== null && previewWidth <= 520) desiredWidth = 500;
      else if (previewWidth !== null && previewWidth <= 900) desiredWidth = 550;

      // A genuinely narrow browser window still wins over the builder preview.
      const viewportCap = Math.max(300, Math.floor(window.innerWidth - 24));
      const finalWidth = Math.min(desiredWidth, viewportCap);

      // Do not overwrite Divi's inline width. Divi changes that same property
      // when switching to Add From Library, where the modal becomes fluid/full.
      // A removable class gives Quick Modules its 500/550/600px module-picker
      // width without ever destroying the native library width.
      nativeShell.style.removeProperty('--alp-dqm-compact-width');
      nativeShell.style.setProperty('--alp-dqm-modal-width', finalWidth + 'px');
      nativeShell.classList.add('alp-dqm-width-override');

      // Never leave a width override marker on a fallback/inner host.
      if (modal !== nativeShell) {
        modal.classList.remove('alp-dqm-width-override');
        modal.style.removeProperty('--alp-dqm-modal-width');
        modal.style.removeProperty('--alp-dqm-compact-width');
      }

      nativeShell.dataset.alpDqmCompact = finalWidth < 560 ? '1' : '0';
      nativeShell.dataset.alpDqmXCompact = finalWidth < 430 ? '1' : '0';
      modal.dataset.alpDqmCompact = nativeShell.dataset.alpDqmCompact;
      modal.dataset.alpDqmXCompact = nativeShell.dataset.alpDqmXCompact;
    }

    function syncUiWidth(modal, ui) {
      syncPreviewModalWidth(modal);
      if (!(ui instanceof HTMLElement)) return;

      const shell = getNativeAddModuleShell(modal);
      const searchInput = shell instanceof HTMLElement ? getSearchInput(shell) : getSearchInput(modal);
      let targetWidth = 0;

      if (shell instanceof HTMLElement && searchInput instanceof HTMLElement) {
        const shellRect = shell.getBoundingClientRect();
        const inputRect = searchInput.getBoundingClientRect();
        let inset = Math.round(inputRect.left - shellRect.left);
        if (!Number.isFinite(inset) || inset < 8 || inset > 48) inset = 16;
        targetWidth = Math.floor(shellRect.width - (inset * 2));
      }

      if (targetWidth < 250 && shell instanceof HTMLElement) {
        targetWidth = Math.floor(shell.getBoundingClientRect().width - 32);
      }

      if (targetWidth > 250) {
        ui.style.width = targetWidth + 'px';
        ui.style.maxWidth = targetWidth + 'px';
        ui.style.minWidth = '0';
        ui.dataset.alpDqmCompact = targetWidth < 520 ? '1' : '0';
        ui.dataset.alpDqmXCompact = targetWidth < 360 ? '1' : '0';
      }
    }

    function bindQuickUI(ui) {
      if (!ui || ui.dataset.alpDqmBound === '1') return;
      ui.dataset.alpDqmBound = '1';

      // These listeners live on our persistent wrapper instead of document capture.
      // That keeps Divi's React event delegation away from our controls while still
      // allowing normal browser click synthesis for buttons.
      ui.addEventListener('mousedown', (event) => event.stopPropagation());
      ui.addEventListener('touchstart', (event) => event.stopPropagation(), { passive: true });

      ui.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
        if (event.button !== 0) return;

        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        if (target.closest('.alp-dqm-remove-favorite, .alp-dqm-tab, .alp-dqm-recent-shortcut')) return;

        const item = target.closest('.alp-dqm-favorite-shortcut');
        if (!item) return;
        state.pointerDrag = {
          sourceEl: item,
          sourceName: item.dataset.alpDqmFavoriteItem || '',
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
          targetName: null,
          placeAfter: false,
        };
      });

      ui.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();

        const tab = target.closest('[data-alp-dqm-action="quick-tab"]');
        if (tab) {
          const key = tab.dataset.alpDqmTab || '';
          state.activeQuickTab = state.activeQuickTab === key ? null : key;
          renderQuickUI(state.modal, true);
          return;
        }

        const remove = target.closest('[data-alp-dqm-action="remove-favorite"]');
        if (remove) {
          removeFavorite(remove.dataset.alpDqmName || '');
          return;
        }

        const recent = target.closest('[data-alp-dqm-action="launch-recent"]');
        if (recent) {
          clickModuleByName(recent.dataset.alpDqmName || '');
          return;
        }

        const favorite = target.closest('[data-alp-dqm-action="launch-favorite"]');
        if (favorite) {
          if (state.suppressNextShortcutClick) {
            state.suppressNextShortcutClick = false;
            return;
          }
          clickModuleByName(favorite.dataset.alpDqmFavoriteItem || '');
        }
      });

      ui.addEventListener('keydown', (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        const favorite = target.closest('.alp-dqm-favorite-shortcut');
        if (favorite && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          event.stopPropagation();
          clickModuleByName(favorite.dataset.alpDqmFavoriteItem || '');
        }
      });
    }

    function ensureUI(modal) {
      let ui = modal.querySelector(':scope .alp-dqm-ui');
      if (ui) {
        bindQuickUI(ui);
        syncUiWidth(modal, ui);
        syncTheme(modal, ui);
        return ui;
      }

      ui = document.createElement('div');
      ui.className = 'alp-dqm-ui';

      const tabs = document.createElement('div');
      tabs.className = 'alp-dqm-tabs';
      tabs.setAttribute('aria-label', 'ALP Quick Modules for Divi');

      const feedback = document.createElement('div');
      feedback.className = 'alp-dqm-feedback';
      feedback.setAttribute('role', 'status');
      feedback.setAttribute('aria-live', 'polite');

      const panel = document.createElement('div');
      panel.className = 'alp-dqm-panel';

      ui.appendChild(tabs);
      ui.appendChild(feedback);
      ui.appendChild(panel);

      const searchBlock = getSearchBlock(modal);
      if (searchBlock && searchBlock.parentElement) searchBlock.insertAdjacentElement('beforebegin', ui);
      else modal.prepend(ui);

      bindQuickUI(ui);
      syncUiWidth(modal, ui);
      syncTheme(modal, ui);
      return ui;
    }

    // Favorites/Recent can add or remove a complete grid row above Divi's
    // native module results. The stars live in a body-level overlay, so they
    // must be realigned AFTER our grid has changed the native cards' positions.
    // ALP mutations are intentionally ignored by the global observer, and
    // relying on its next callback can leave stars over the search field.
    function syncOverlayStarPositions(modal) {
      if (!(modal instanceof HTMLElement)) return;
      const layer = document.querySelector('body > .alp-dqm-star-overlay-layer');
      if (!(layer instanceof HTMLElement) || layer._alpDqmModal !== modal) return;

      // Read ALL tile coordinates before writing overlay styles. During rapid
      // wheel/touch scrolling, interleaving layout reads and DOM writes can
      // trigger repeated reflows and make the stars visibly lag behind tiles.
      const visible = getPickerVisibleRect(modal);
      const updates = [];
      const detached = [];
      layer.querySelectorAll(':scope > .alp-dqm-star[data-alp-dqm-overlay="1"]').forEach((star) => {
        const card = star._alpDqmTargetCard;
        if (card instanceof HTMLElement && modal.contains(card) && document.contains(card)) {
          updates.push({ star, placement: measureStarOverlayPosition(card, modal, visible) });
        } else {
          detached.push(star);
        }
      });

      updateStarOverlayBounds(layer, modal, visible);
      updates.forEach(({ star, placement }) => applyStarOverlayPosition(star, placement));
      detached.forEach((star) => star.remove());
    }

    function renderQuickUI(modal, force) {
      if (!modal || !document.contains(modal)) return;

      if (!isQuickModulesPickerTab(modal)) {
        suspendQuickModulesForNativeTab(modal);
        return;
      }

      const ui = ensureUI(modal);
      syncTheme(modal, ui);
      const tabs = ui.querySelector('.alp-dqm-tabs');
      const panel = ui.querySelector('.alp-dqm-panel');
      if (!tabs || !panel) return;

      const signature = [
        state.activeQuickTab || '',
        state.favorites.join('\u0001'),
        state.recent.join('\u0001'),
      ].join('\u0002');

      // The Divi modal mutates frequently. Rebuilding our buttons on every Divi
      // mutation can replace the element between pointerdown and click, causing a
      // perfectly visible control to appear dead. Only rebuild when our own state
      // actually changed.
      if (!force && ui.dataset.alpDqmSignature === signature) {
        syncUiWidth(modal, ui);
        return;
      }
      ui.dataset.alpDqmSignature = signature;

      tabs.replaceChildren();
      tabs.appendChild(makeQuickTab('favorites', cfg.strings.favorites, state.favorites.length));
      tabs.appendChild(makeQuickTab('recent', cfg.strings.recent, state.recent.length));

      panel.replaceChildren();
      panel.classList.toggle('is-open', !!state.activeQuickTab);
      if (!state.activeQuickTab) {
        syncOverlayStarPositions(modal);
        return;
      }

      const items = state.activeQuickTab === 'favorites' ? state.favorites : state.recent;
      const emptyText = state.activeQuickTab === 'favorites' ? cfg.strings.emptyFav : cfg.strings.emptyRecent;

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'alp-dqm-empty';
        empty.textContent = emptyText;
        panel.appendChild(empty);
        syncOverlayStarPositions(modal);
        return;
      }

      const list = document.createElement('div');
      list.className = 'alp-dqm-list';
      list.dataset.alpDqmList = state.activeQuickTab;
      items.forEach((name) => list.appendChild(state.activeQuickTab === 'favorites' ? makeFavoriteShortcut(name) : makeRecentShortcut(name)));
      panel.appendChild(list);
      syncOverlayStarPositions(modal);
    }

    function replaceComponentIdentityInList(items, currentIdentity) {
      const current = parseComponentStoredIdentity(currentIdentity);
      if (!current) return { items, changed: false };

      let changed = false;
      const next = [];
      (Array.isArray(items) ? items : []).forEach((item) => {
        if (sameComponentIdentity(item, current)) {
          if (!next.includes(currentIdentity)) next.push(currentIdentity);
          if (item !== currentIdentity) changed = true;
          return;
        }
        if (!next.includes(item)) next.push(item);
      });

      return { items: next, changed };
    }

    function intersectRects(left, right) {
      if (!left || !right) return null;

      const top = Math.max(left.top, right.top);
      const rightEdge = Math.min(left.right, right.right);
      const bottom = Math.min(left.bottom, right.bottom);
      const leftEdge = Math.max(left.left, right.left);

      if (rightEdge <= leftEdge || bottom <= top) return null;
      return {
        top,
        right: rightEdge,
        bottom,
        left: leftEdge,
        width: rightEdge - leftEdge,
        height: bottom - top,
      };
    }

    function getPickerVisibleRect(modal) {
      if (!(modal instanceof HTMLElement)) return null;

      let visible = modal.getBoundingClientRect();
      const body = modal.querySelector('.et-vb-modal-body');
      if (body instanceof HTMLElement) {
        visible = intersectRects(visible, body.getBoundingClientRect());
      }

      const activePanel = modal.querySelector('.et-vb-modal-panel--add-module.et-vb-active')
        || modal.querySelector('.et-vb-modal-panel.et-vb-active');
      if (activePanel instanceof HTMLElement) {
        visible = intersectRects(visible, activePanel.getBoundingClientRect());
      }

      return visible;
    }

    function updateStarOverlayBounds(layer, modal, visibleRect) {
      if (!(layer instanceof HTMLElement) || !(modal instanceof HTMLElement)) return;

      const visible = visibleRect === undefined ? getPickerVisibleRect(modal) : visibleRect;
      if (!visible) {
        layer.style.setProperty('clip-path', 'inset(100% 0 0 0)');
        return;
      }

      // The layer remains body-level so React cannot reconcile it away, but clip
      // it to the actual module-picker body. This prevents stars from floating
      // over Divi's toolbar, page canvas or modal tabs while cards scroll.
      const top = Math.max(0, visible.top);
      const right = Math.max(0, window.innerWidth - visible.right);
      const bottom = Math.max(0, window.innerHeight - visible.bottom);
      const left = Math.max(0, visible.left);
      layer.style.setProperty(
        'clip-path',
        'inset(' + Math.round(top) + 'px ' + Math.round(right) + 'px ' + Math.round(bottom) + 'px ' + Math.round(left) + 'px)'
      );

      const modalZ = Number.parseInt(getComputedStyle(modal).zIndex || '', 10);
      layer.style.zIndex = String(Number.isFinite(modalZ) ? modalZ + 1 : 100026);
    }

    function getGlobalStarOverlayLayer(modal) {
      if (!(modal instanceof HTMLElement) || !document.body || !isQuickModulesPickerTab(modal)) return null;

      let layer = document.querySelector('body > .alp-dqm-star-overlay-layer');
      if (!(layer instanceof HTMLElement)) {
        layer = document.createElement('div');
        layer.className = 'alp-dqm-star-overlay-layer';
        layer.setAttribute('aria-hidden', 'false');
        document.body.appendChild(layer);
      }

      // If Divi replaced the Add Module modal, clear stale buttons before rebinding.
      if (layer._alpDqmModal && layer._alpDqmModal !== modal) {
        layer.replaceChildren();
      }
      layer._alpDqmModal = modal;

      const isLight = detectLightTheme(modal);
      layer.classList.toggle('alp-dqm-theme-light', isLight);
      layer.classList.toggle('alp-dqm-theme-dark', !isLight);
      layer.dataset.alpDqmTheme = isLight ? 'light' : 'dark';
      updateStarOverlayBounds(layer, modal);

      return layer;
    }

    function measureStarOverlayPosition(card, modal, visible) {
      if (!(card instanceof HTMLElement) || !(modal instanceof HTMLElement)) return null;

      if (!isQuickModulesPickerTab(modal)
        || !document.contains(card)
        || !modal.contains(card)
        || card.getClientRects().length === 0) return null;

      const panel = card.closest('.et-vb-modal-panel');
      if (panel instanceof HTMLElement && !panel.classList.contains('et-vb-active')) return null;

      const style = getComputedStyle(card);
      if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') <= 0.01) return null;

      const cardRect = card.getBoundingClientRect();
      if (!visible || cardRect.width < 20 || cardRect.height < 20) return null;

      const top = cardRect.top + 5;
      const left = cardRect.right - 29;

      // Body-level controls must never escape the visible native picker.
      if (left + 24 <= visible.left
        || left >= visible.right
        || top + 24 <= visible.top
        || top >= visible.bottom) return null;

      return { top: Math.round(top), left: Math.round(left) };
    }

    function applyStarOverlayPosition(star, placement) {
      if (!(star instanceof HTMLElement)) return;
      if (!placement) {
        star.hidden = true;
        return;
      }
      star.style.top = placement.top + 'px';
      star.style.left = placement.left + 'px';
      star.style.right = 'auto';
      star.hidden = false;
    }

    function positionStarOverlay(star, card, modal) {
      if (!(star instanceof HTMLElement)) return;
      const visible = getPickerVisibleRect(modal);
      applyStarOverlayPosition(star, measureStarOverlayPosition(card, modal, visible));
    }

    function getOrCreateOverlayStar(card, layer) {
      if (!(card instanceof HTMLElement) || !(layer instanceof HTMLElement)) return null;

      const stars = Array.from(layer.querySelectorAll(':scope > .alp-dqm-star[data-alp-dqm-overlay="1"]'));
      let star = stars.find((candidate) => candidate._alpDqmTargetCard === card) || null;

      if (!star) {
        star = document.createElement('button');
        star.type = 'button';
        star.className = 'alp-dqm-star';
        star.dataset.alpDqmOverlay = '1';
        star.textContent = '★';
        star._alpDqmTargetCard = card;
        layer.appendChild(star);
      }

      positionStarOverlay(star, card, state.modal || card.closest('.et-vb-modal'));
      return star;
    }

    function decorateCards(modal) {
      let componentIdentityChanged = false;
      const usedOverlayStars = new Set();
      const overlayLayer = getGlobalStarOverlayLayer(modal);
      if (overlayLayer) updateStarOverlayBounds(overlayLayer, modal);

      getModuleCards(modal).forEach(({ el, name }) => {
        el.dataset.alpDqmCard = '1';
        el.dataset.alpDqmName = name;
        el.classList.add('alp-dqm-card');

        const component = getComponentMetaFromCard(el, name);
        const stableName = getStoredIdentityForCard(el, name);

        if (component) {
          const key = componentIdentityKey(component);
          if (key) state.componentLabels[key] = name;

          const favoriteSync = replaceComponentIdentityInList(state.favorites, stableName);
          const recentSync = replaceComponentIdentityInList(state.recent, stableName);
          if (favoriteSync.changed) {
            state.favorites = favoriteSync.items;
            componentIdentityChanged = true;
          }
          if (recentSync.changed) {
            state.recent = recentSync.items;
            componentIdentityChanged = true;
          }
        } else if (stableName && name) {
          state.localizedLabels[stableName] = name;
        }

        const storedFavorite = getStoredFavoriteForCard(name, el);
        const active = !!storedFavorite;

        // Never place Favorite controls inside Divi's React-managed picker tree.
        // Divi 5.15.1 can reconcile the Component list after search/selection and
        // remove unknown sibling/child nodes. A single body-level overlay layer
        // gives every visible card its own stable, accessible button.
        el.querySelectorAll(':scope > .alp-dqm-star').forEach((oldStar) => oldStar.remove());
        const star = overlayLayer ? getOrCreateOverlayStar(el, overlayLayer) : null;
        if (!star) return;
        usedOverlayStars.add(star);

        star.dataset.alpDqmFavorite = storedFavorite || stableName || name;
        star.classList.toggle('is-active', active);
        star.setAttribute('aria-label', active ? cfg.strings.unfavorite : cfg.strings.favorite);
        star.setAttribute('aria-pressed', active ? 'true' : 'false');
        star.title = active ? cfg.strings.unfavorite : cfg.strings.favorite;
      });

      // React can briefly render the Component list in partial batches while
      // search/selection state changes. Do not delete an overlay merely because
      // its tile was absent from one transient collection pass. Keep it while the
      // exact target card is still connected to the active modal, and reposition
      // it (positionStarOverlay hides it automatically when the tile is not visible).
      if (overlayLayer) {
        overlayLayer.querySelectorAll(':scope > .alp-dqm-star[data-alp-dqm-overlay="1"]').forEach((star) => {
          if (usedOverlayStars.has(star)) return;
          const targetCard = star._alpDqmTargetCard;
          if (targetCard instanceof HTMLElement && document.contains(targetCard) && modal.contains(targetCard)) {
            positionStarOverlay(star, targetCard, modal);
            return;
          }
          star.remove();
        });
      }

      if (componentIdentityChanged) save();
    }

    function getModalDragHandle(modal) {
      if (!(modal instanceof HTMLElement)) return null;
      return modal.querySelector(':scope > .et-vb-modal-header, :scope > [class*="et-vb-modal-header"], .et-vb-modal-header');
    }

    function getModalTranslate(modal) {
      if (!(modal instanceof HTMLElement)) return { x: 0, y: 0 };
      const x = parseFloat(modal.dataset.alpDqmTranslateX || '0');
      const y = parseFloat(modal.dataset.alpDqmTranslateY || '0');
      return {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
      };
    }

    function applyModalTranslate(modal, x, y) {
      if (!(modal instanceof HTMLElement)) return;
      const safeX = Number.isFinite(x) ? Math.round(x) : 0;
      const safeY = Number.isFinite(y) ? Math.round(y) : 0;
      modal.dataset.alpDqmTranslateX = String(safeX);
      modal.dataset.alpDqmTranslateY = String(safeY);
      // Use the individual translate property so Divi keeps ownership of its
      // transform/animation stack. This avoids rewriting native modal transforms.
      modal.style.setProperty('translate', safeX + 'px ' + safeY + 'px', 'important');
    }

    function clampModalTranslate(modal, desiredX, desiredY, baseRect) {
      if (!(modal instanceof HTMLElement)) return { x: desiredX, y: desiredY };
      const current = getModalTranslate(modal);
      const rect = baseRect || modal.getBoundingClientRect();
      const rawLeft = rect.left - current.x;
      const rawTop = rect.top - current.y;
      const margin = 12;
      const maxX = window.innerWidth - margin - rect.width - rawLeft;
      const minX = margin - rawLeft;
      const maxY = window.innerHeight - margin - Math.min(rect.height, window.innerHeight - (margin * 2)) - rawTop;
      const minY = margin - rawTop;
      return {
        x: Math.min(Math.max(desiredX, minX), maxX),
        y: Math.min(Math.max(desiredY, minY), Math.max(minY, maxY)),
      };
    }

    function normalizeModalPlacement(modal) {
      if (!(modal instanceof HTMLElement)) return;
      if (modal.dataset.alpDqmPlacementReady === '1' || modal.dataset.alpDqmUserMoved === '1') return;

      const rect = modal.getBoundingClientRect();
      if (rect.width < 280 || rect.height < 180) return;

      const viewportCenter = window.innerWidth / 2;
      const modalCenter = rect.left + (rect.width / 2);
      const deltaFromCenter = viewportCenter - modalCenter;
      const threshold = Math.max(120, window.innerWidth * 0.10);

      let desiredX = 0;
      let desiredY = 0;

      // Divi normally centers the add-module picker. Nested Add Element flows can
      // pin it far to one side. Recenter only when it is clearly displaced so the
      // standard picker position remains untouched.
      if (Math.abs(deltaFromCenter) > threshold) desiredX = deltaFromCenter;

      if (rect.top < 12) desiredY = 12 - rect.top;
      else if (rect.top > window.innerHeight - 120) desiredY = Math.max(12, (window.innerHeight - Math.min(rect.height, window.innerHeight - 24)) / 2) - rect.top;

      const clamped = clampModalTranslate(modal, desiredX, desiredY, rect);
      applyModalTranslate(modal, clamped.x, clamped.y);
      modal.dataset.alpDqmPlacementReady = '1';
    }

    function bindModalDragging(modal) {
      if (!(modal instanceof HTMLElement) || modal.dataset.alpDqmDragBound === '1') return;
      const handle = getModalDragHandle(modal);
      if (!(handle instanceof HTMLElement)) return;

      modal.dataset.alpDqmDragBound = '1';
      modal.classList.add('alp-dqm-draggable');

      handle.addEventListener('pointerdown', (event) => {
        if (!isQuickModulesPickerTab(modal)) return;
        if (event.button !== 0) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target && target.closest('button, a, input, select, textarea, [role="button"], [contenteditable="true"], [class*="close" i]')) return;

        const rect = modal.getBoundingClientRect();
        const startTranslate = getModalTranslate(modal);
        const startX = event.clientX;
        const startY = event.clientY;
        let moved = false;

        modal.classList.add('alp-dqm-modal-dragging');
        document.documentElement.classList.add('alp-dqm-dragging-active');

        const onMove = (moveEvent) => {
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;
          if (!moved && Math.hypot(dx, dy) < 3) return;
          moved = true;
          moveEvent.preventDefault();

          const desiredX = startTranslate.x + dx;
          const desiredY = startTranslate.y + dy;
          const clamped = clampModalTranslate(modal, desiredX, desiredY, rect);
          applyModalTranslate(modal, clamped.x, clamped.y);
        };

        const onEnd = () => {
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onEnd, true);
          window.removeEventListener('pointercancel', onEnd, true);
          modal.classList.remove('alp-dqm-modal-dragging');
          document.documentElement.classList.remove('alp-dqm-dragging-active');
          if (moved) modal.dataset.alpDqmUserMoved = '1';
        };

        window.addEventListener('pointermove', onMove, { capture: true, passive: false });
        window.addEventListener('pointerup', onEnd, true);
        window.addEventListener('pointercancel', onEnd, true);
      });
    }

    function primeModal(modal) {
      if (!modal || !document.contains(modal)) return null;

      if (!isQuickModulesPickerTab(modal)) {
        suspendQuickModulesForNativeTab(modal);
        return modal;
      }

      // Apply the final dialog width synchronously, before the next browser paint.
      // Previously this class was first added inside requestAnimationFrame(), which
      // allowed Divi's native narrower dialog to be visible for a frame and made the
      // picker appear to grow / show a transparent strip on the right.
      // Never reuse the legacy class. Older Quick Modules styles associated
      // .alp-dqm-modal with a forced dialog width. Keeping the class alive can
      // resurrect that width from browser/proxy cache even after the current
      // stylesheet stops defining it.
      modal.classList.remove('alp-dqm-modal');
      modal.classList.add('alp-dqm-host');
      syncPreviewModalWidth(modal);
      bindModalDragging(modal);
      normalizeModalPlacement(modal);
      return modal;
    }

    function primeCurrentModal() {
      return primeModal(findModal());
    }

    function enhanceModal(modal) {
      modal = primeModal(modal);
      if (!modal || !isQuickModulesPickerTab(modal)) return;
      // Learn the current Divi-localized labels first, then render Favorites and
      // Recent. This prevents a previously saved French/Spanish label from being
      // shown for one frame after the builder language changes.
      decorateCards(modal);
      renderQuickUI(modal);
    }

    let activeRefreshQueued = false;
    function refreshActiveModalCards() {
      if (activeRefreshQueued) return;
      activeRefreshQueued = true;
      requestAnimationFrame(() => {
        activeRefreshQueued = false;
        const modal = state.modal;
        if (!modal || !document.contains(modal)) return;
        primeModal(modal);
        if (!isQuickModulesPickerTab(modal)) return;
        decorateCards(modal);
        renderQuickUI(modal);
      });
    }

    function scheduleEnhance() {
      if (state.enhanceQueued) return;
      state.enhanceQueued = true;

      requestAnimationFrame(() => {
        state.enhanceQueued = false;
        const modal = findModal();

        if (!modal) {
          if (state.modal && document.contains(state.modal)) resetElementEnhancements(state.modal);
          cleanupInactiveEnhancements(null);
          state.modal = null;
          state.activeQuickTab = null;
          return;
        }

        if (state.modal !== modal) {
          if (state.modal && document.contains(state.modal)) resetElementEnhancements(state.modal);
          cleanupInactiveEnhancements(modal);
          state.modal = modal;
          state.activeQuickTab = state.favorites.length ? 'favorites' : (state.recent.length ? 'recent' : null);
        }

        enhanceModal(modal);
      });
    }

    function clearDragClasses() {
      document.querySelectorAll('.alp-dqm-favorite-shortcut').forEach((node) => {
        node.classList.remove('is-dragging', 'drop-before', 'drop-after');
      });
    }

    function updatePointerDrag(event) {
      const drag = state.pointerDrag;
      if (!drag) return;

      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      drag.sourceEl.classList.add('is-dragging');

      clearDragClasses();
      drag.sourceEl.classList.add('is-dragging');

      const underPointer = document.elementFromPoint(event.clientX, event.clientY);
      const target = underPointer instanceof Element ? underPointer.closest('.alp-dqm-favorite-shortcut') : null;
      if (!target || target === drag.sourceEl) {
        drag.targetName = null;
        return;
      }

      const rect = target.getBoundingClientRect();
      const after = event.clientX > rect.left + rect.width / 2;
      target.classList.add(after ? 'drop-after' : 'drop-before');
      drag.targetName = target.dataset.alpDqmFavoriteItem || '';
      drag.placeAfter = after;
    }

    function finishPointerDrag() {
      const drag = state.pointerDrag;
      if (!drag) return;
      state.pointerDrag = null;

      if (drag.moved && drag.targetName) {
        reorderFavorite(drag.sourceName, drag.targetName, drag.placeAfter);
        state.suppressNextShortcutClick = true;
        setTimeout(() => { state.suppressNextShortcutClick = false; }, 250);
      }
      clearDragClasses();
    }

    // Keep clicks on the native module-card star from reaching Divi's tile and
    // inserting the module. Quick Modules' own UI is handled on its wrapper above.
    ['pointerdown', 'mousedown', 'touchstart'].forEach((eventName) => {
      document.addEventListener(eventName, (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const moduleStar = target.closest('.alp-dqm-star');
        if (!moduleStar) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
    });

    document.addEventListener('pointermove', (event) => {
      if (!state.pointerDrag) return;
      event.preventDefault();
      event.stopPropagation();
      updatePointerDrag(event);
    }, true);

    document.addEventListener('pointerup', (event) => {
      if (!state.pointerDrag) return;
      if (state.pointerDrag.moved) event.preventDefault();
      event.stopPropagation();
      finishPointerDrag();
    }, true);

    document.addEventListener('pointercancel', () => {
      state.pointerDrag = null;
      clearDragClasses();
    }, true);

    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      // Our persistent quick wrapper has its own click handler. Do not intercept it
      // at document capture, otherwise browsers can lose the click after a Divi render.
      if (target.closest('.alp-dqm-ui')) return;

      const moduleStar = target.closest('.alp-dqm-star');
      if (moduleStar) {
        event.preventDefault();
        event.stopImmediatePropagation();
        toggleFavorite(moduleStar.dataset.alpDqmFavorite || '');
        return;
      }

      const card = resolveNativeCardFromTarget(target);
      if (card) addRecent(card.storedName || getStoredIdentityForCard(card.el, card.name));
    }, true);

    // Native Divi tabs collapse our quick panel without clearing data.
    document.addEventListener('click', (event) => {
      if (!state.modal || !(event.target instanceof Element) || !state.modal.contains(event.target)) return;
      if (event.target.closest('.alp-dqm-ui')) return;

      const candidate = event.target.closest('button, [role="tab"], [role="button"], a, div');
      if (!candidate || !state.activeQuickTab) return;
      const text = normalize(candidate.innerText);

      if (/^(New Module|New Row|Add From Library)$/i.test(text)) {
        state.activeQuickTab = null;
        scheduleEnhance();
        return;
      }

      // Localized Divi tab labels: only accept an actual button/tab positioned
      // above the module search field. This adds language support without touching
      // the native module/results layout.
      const nativeControl = event.target.closest('button, [role="tab"]');
      const searchInput = getSearchInput(state.modal);
      if (!(nativeControl instanceof HTMLElement) || !(searchInput instanceof HTMLElement)) return;
      const controlRect = nativeControl.getBoundingClientRect();
      const searchRect = searchInput.getBoundingClientRect();
      if (controlRect.bottom <= searchRect.top - 6 && controlRect.height <= 72) {
        state.activeQuickTab = null;
        scheduleEnhance();
      }
    }, false);

    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) => {
        const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        return !(target instanceof Element)
          || (!target.closest('.alp-dqm-ui') && !target.closest('.alp-dqm-star-overlay-layer'));
      });
      if (!relevant) return;

      // MutationObserver callbacks run before paint. Prime the modal here instead
      // of waiting for requestAnimationFrame(), so users never see Divi's original
      // narrow dialog before Quick Modules applies its final width.
      primeCurrentModal();
      scheduleEnhance();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    // Divi virtualizes module tiles while scrolling/searching. Refresh only the
    // already-confirmed active modal here; do not rerun findModal(), which was the
    // source of the translated-UI width regression in earlier RC builds.
    document.addEventListener('scroll', (event) => {
      const modal = state.modal;
      const target = event.target instanceof Element ? event.target : null;
      if (modal && document.contains(modal) && (!target || target === document || modal.contains(target))) {
        // A queued animation frame is too late for fast, compositor-driven
        // scrolling: the tiles have already moved while their fixed-position
        // stars are still at their previous coordinates. Align immediately on
        // the native scroll event, then refresh virtualized tile identities in
        // the normal (once-per-frame) pass.
        if (isQuickModulesPickerTab(modal)) syncOverlayStarPositions(modal);
        refreshActiveModalCards();
      }
    }, { capture: true, passive: true });

    document.addEventListener('input', (event) => {
      const modal = state.modal;
      const target = event.target instanceof HTMLInputElement ? event.target : null;
      if (!modal || !target || !modal.contains(target) || target !== getSearchInput(modal)) return;
      refreshActiveModalCards();
      setTimeout(refreshActiveModalCards, 40);
      setTimeout(refreshActiveModalCards, 120);
    }, true);

    window.addEventListener('resize', scheduleEnhance, { passive: true });

    // Divi's responsive toolbar can live in the top builder window while the
    // module picker runs in the app window. Poll only while the picker exists so
    // a change such as Desktop -> 484px Phone preview updates the width promptly.
    setInterval(() => {
      if (state.modal && document.contains(state.modal)) {
        syncPreviewModalWidth(state.modal);
      }
    }, 250);

    if (state.needsMigration) setTimeout(save, 80);

    // Handle the uncommon case where the picker already exists when our script
    // finishes loading, without imposing the old 450 ms bootstrap delay.
    primeCurrentModal();
    scheduleEnhance();
  }

  const availableConfig = getAvailableConfig();
  if (availableConfig) {
    start(availableConfig);
    return;
  }

  // Theme Builder can load this script inside its app window slightly before
  // the top-window localized configuration becomes visible. Wait briefly for
  // the WordPress-localized object instead of constructing or guessing an AJAX
  // endpoint in JavaScript.
  let configRetryCount = 0;
  const configRetryTimer = window.setInterval(() => {
    const retryConfig = getAvailableConfig();
    if (retryConfig) {
      window.clearInterval(configRetryTimer);
      start(retryConfig);
      return;
    }

    configRetryCount += 1;
    if (configRetryCount >= 20) {
      window.clearInterval(configRetryTimer);
      window.ALPQMDBootState = null;
    }
  }, 100);
})();
