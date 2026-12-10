(function (root) {
  'use strict';

  const STEPS = ['room', 'edit', 'camera', 'record'];
  const STEP_LABELS = ['Room', 'Edit', 'Camera', 'Record'];
  const MODE_PREFERENCE_KEY = 'stage3d.workspace-mode.v1';
  const ICONS = {
    room: ['M3 8 12 3l9 5v12H3V8Z', 'M3 8l9 5 9-5M12 13v7'],
    edit: ['m14 4 6 6M4 20l5-1L20 8a2 2 0 0 0-4-4L5 15l-1 5Z'],
    camera: ['M4 7h4l2-3h4l2 3h4v13H4V7Z', 'M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0'],
    record: ['M4 6h11v12H4V6Z', 'm15 10 6-3v10l-6-3'],
    plus: ['M12 5v14M5 12h14'],
    upload: ['M12 16V3m-5 5 5-5 5 5', 'M4 15v6h16v-6'],
    photo: ['M3 4h18v16H3V4Z', 'm3 16 5-5 5 5 3-3 5 5', 'M15 8h.01'],
    film: ['M4 3h16v18H4V3Z', 'M4 8h16M4 16h16M8 3v18M16 3v18'],
    arrow: ['M5 12h14m-5-5 5 5-5 5'],
    save: ['M4 3h13l3 3v15H4V3Z', 'M8 3v6h8V3M8 21v-8h8v8'],
    folder: ['M3 6h7l2 3h9v11H3V6Z'],
    undo: ['M8 5 3 10l5 5', 'M3 10h10a7 7 0 0 1 7 7'],
    settings: ['M4 7h16M4 17h16', 'M8 4v6M16 14v6'],
    expand: ['M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6'],
    check: ['m5 12 4 4L19 6'],
    walk: ['M12 3h.01', 'm10 7 4 1 3 4M10 7l-3 6M12 8l-1 6-4 7M11 14l5 7'],
    orbit: ['M20 12c0 3-4 6-8 6s-8-3-8-6 4-6 8-6 8 3 8 6Z', 'M12 8v8M8 12h8'],
    stop: ['M6 6h12v12H6V6Z'],
    light: ['M12 3v2M3 12h2M19 12h2M5.6 5.6 7 7M17 7l1.4-1.4', 'M16 12a4 4 0 1 0-8 0c0 2 2 3 2 5h4c0-2 2-3 2-5ZM10 20h4'],
    box: ['m12 3 9 5-9 5-9-5 9-5Z', 'M3 8v9l9 5 9-5V8M12 13v9'],
    focus: ['M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5', 'M12 8v8M8 12h8'],
    compare: ['M3 5h18v14H3V5Z', 'M12 2v20'],
    info: ['M12 8h.01M12 11v6', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'],
    download: ['M12 3v13m-5-5 5 5 5-5', 'M4 16v5h16v-5'],
    chevron: ['m8 4 8 8-8 8']
  };

  function mount(adapter) {
    if (!adapter || typeof adapter.getState !== 'function') throw new Error('Stage3D workspace needs a state adapter.');
    const doc = root.document;
    const workspace = doc.getElementById('studio-workspace');
    const viewport = doc.getElementById('pane-viewport');
    const stageWrap = doc.getElementById('viewport-stage-wrap');
    if (!workspace || !viewport || !stageWrap) throw new Error('Stage3D workspace containers were not found.');
    if (doc.getElementById('s3d-workspace-header')) throw new Error('Stage3D workspace is already mounted.');

    let step = 'room', simple = true, destroyed = false, latest = {}, sequence = 0;
    let historySignature = '', objectSignature = '', promptRevision = 0;
    const pending = new Set(), pendingOwners = new Map(), bindings = [], owned = [], objectRows = new Map();
    const refs = {};

    function node(tag, className, text) {
      const el = doc.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined) el.textContent = String(text);
      return el;
    }
    function putText(el, value) {
      const next = String(value == null ? '' : value);
      if (el.textContent !== next) el.textContent = next;
    }
    function icon(name) {
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
      for (const d of ICONS[name] || ICONS.box) {
        const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d); svg.appendChild(path);
      }
      return svg;
    }
    function textButton(label, className, action, iconName) {
      const b = node('button', 's3d-button ' + (className || '')); b.type = 'button';
      if (iconName) b.appendChild(icon(iconName));
      b.appendChild(node('span', '', label));
      if (action) b.addEventListener('click', action);
      return b;
    }
    function actionButton(label, action, args, className, iconName) {
      return textButton(label, className, () => run(action, ...(args || [])), iconName);
    }
    function note(text, className) { return node('p', 's3d-note ' + (className || ''), text); }
    function heading(host, eyebrow, title, description) {
      const head = node('div', 's3d-panel-heading');
      head.appendChild(node('span', 's3d-eyebrow', eyebrow));
      head.appendChild(node('h2', '', title));
      if (description) head.appendChild(note(description));
      host.appendChild(head); return head;
    }
    function section(host, title, description) {
      const block = node('section', 's3d-section');
      if (title) block.appendChild(node('h3', 's3d-section-title', title));
      if (description) block.appendChild(note(description));
      host.appendChild(block); return block;
    }
    function disclosure(host, title) {
      const details = node('details', 's3d-details');
      const summary = node('summary', '', title); summary.appendChild(icon('chevron'));
      details.appendChild(summary);
      const content = node('div', 's3d-details-body'); details.appendChild(content); host.appendChild(details);
      return content;
    }
    function row(host, className) { const r = node('div', className || 's3d-button-row'); host.appendChild(r); return r; }
    function safeImage(value) { return typeof value === 'string' && /^data:image\/(?:png|jpe?g|webp|avif);base64,/i.test(value) ? value : ''; }
    function updateImage(img, url) {
      const value = safeImage(url);
      if (value) { if (img.getAttribute('src') !== value) img.setAttribute('src', value); img.hidden = false; }
      else { img.removeAttribute('src'); img.hidden = true; }
      return !!value;
    }
    function format(value, precision, unit) {
      return Number.isFinite(Number(value)) ? Number(value).toFixed(precision || 0) + (unit || '') : '—';
    }
    function range(host, label, min, max, increment, read, write, precision, unit, controlId) {
      const wrap = node('div', 's3d-range-field');
      const top = node('div', 's3d-field-top');
      const id = controlId || 's3d-field-' + (++sequence);
      const name = node('label', '', label); name.htmlFor = id;
      const output = node('output', 's3d-field-output'); output.setAttribute('for', id);
      top.append(name, output);
      const input = node('input', 's3d-range'); input.id = id; input.type = 'range';
      input.min = String(min); input.max = String(max); input.step = String(increment); input.setAttribute('aria-label', label);
      input.addEventListener('input', () => putText(output, format(input.value, precision, unit)));
      input.addEventListener('change', () => write(Number(input.value)));
      input.addEventListener('keydown', e => e.stopPropagation());
      wrap.append(top, input); host.appendChild(wrap);
      bindings.push(state => {
        const value = Number(read(state));
        if (doc.activeElement !== input && Number.isFinite(value)) { input.value = String(Math.max(min, Math.min(max, value))); putText(output, format(value, precision, unit)); }
      });
      return input;
    }
    function numberField(host, label, id, min, max, increment, read, write) {
      const wrap = node('label', 's3d-number-field'); wrap.appendChild(node('span', '', label));
      const input = node('input', 's3d-number'); input.id = id; input.type = 'number';
      input.min = String(min); input.max = String(max); input.step = String(increment); input.setAttribute('aria-label', label);
      input.addEventListener('change', () => {
        const value = Number(input.value);
        if (input.value.trim() && Number.isFinite(value) && value >= min && value <= max) write(value);
        else { if (adapter.notify) adapter.notify('Enter a value between ' + min + ' and ' + max + '.'); refresh(); }
      });
      input.addEventListener('keydown', event => event.stopPropagation());
      wrap.appendChild(input); host.appendChild(wrap);
      bindings.push(state => { const value = read(state); if (doc.activeElement !== input && Number.isFinite(value)) input.value = String(Number(value.toFixed(3))); });
      return input;
    }
    function colorField(host, label, read, write, id) {
      const wrap = node('label', 's3d-color-field'); wrap.appendChild(node('span', '', label));
      const input = node('input'); input.type = 'color'; if (id) input.id = id; input.setAttribute('aria-label', label);
      input.addEventListener('change', () => write(input.value));
      input.addEventListener('keydown', event => event.stopPropagation());
      wrap.appendChild(input); host.appendChild(wrap);
      bindings.push(state => { const value = read(state); if (doc.activeElement !== input && /^#[a-f0-9]{6}$/i.test(value || '')) input.value = value; });
      return input;
    }
    function select(host, label, options, read, write) {
      const wrap = node('label', 's3d-select-field');
      wrap.appendChild(node('span', 's3d-field-label', label));
      const input = node('select', 's3d-select'); input.setAttribute('aria-label', label);
      for (const [value, text] of options) { const o = node('option', '', text); o.value = String(value); input.appendChild(o); }
      input.addEventListener('change', () => write(input.value));
      input.addEventListener('keydown', e => e.stopPropagation());
      wrap.appendChild(input); host.appendChild(wrap);
      bindings.push(state => { if (doc.activeElement !== input) { const value = read(state); if (value !== undefined && value !== null) input.value = String(value); } });
      return input;
    }
    function toggle(host, label, detail, read, write) {
      const wrap = node('label', 's3d-toggle');
      const copy = node('span', 's3d-toggle-copy'); copy.appendChild(node('strong', '', label)); if (detail) copy.appendChild(note(detail));
      const input = node('input', 's3d-switch'); input.type = 'checkbox'; input.setAttribute('aria-label', label);
      input.addEventListener('change', () => write(input.checked));
      input.addEventListener('keydown', e => e.stopPropagation());
      wrap.append(copy, input); host.appendChild(wrap);
      bindings.push(state => { if (doc.activeElement !== input) input.checked = !!read(state); });
      return input;
    }
    async function run(action, ...args) {
      if (destroyed) return false;
      if (typeof adapter[action] !== 'function') { if (adapter.notify) adapter.notify('This control is unavailable in the current studio.'); return false; }
      const serial = ['build', 'refine', 'direct', 'startCamera', 'record', 'exportBlender', 'exportVideo', 'matchBlur', 'customArtwork', 'presenterAction', 'uploadPresenter'];
      if (serial.includes(action) && pending.has(action)) return false;
      // Cancelling permission setup must not leave the UI locked until a browser prompt settles.
      if (action === 'stopCamera') { pending.delete('startCamera'); pendingOwners.delete('startCamera'); }
      const owner = {};
      pendingOwners.set(action, owner); pending.add(action); refresh();
      try {
        const result = await adapter[action](...args);
        return result !== false;
      } catch (error) {
        if (adapter.notify) adapter.notify(error && error.message ? error.message : 'That action could not finish. Please try again.');
        return false;
      } finally {
        if (pendingOwners.get(action) === owner) { pendingOwners.delete(action); pending.delete(action); }
        refresh();
      }
    }
    function resize() { if (!destroyed && typeof adapter.resize === 'function') adapter.resize(); }
    function cancelDictation() {
      if (destroyed || (!pending.has('dictate') && !latest.listening)) return;
      pendingOwners.delete('dictate'); pending.delete('dictate'); run('stopDictation');
    }

    const header = node('header', 's3d-workspace-chrome s3d-header'); header.id = 's3d-workspace-header'; owned.push(header);
    const brand = node('div', 's3d-brand');
    const mark = node('span', 's3d-brand-mark'); mark.appendChild(icon('room'));
    mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', 'Stage3D');
    const brandCopy = node('div', 's3d-brand-copy'); brandCopy.appendChild(node('span', 's3d-brand-name', 'Stage3D'));
    brandCopy.appendChild(node('span', 's3d-brand-subtitle', 'Video set studio'));
    brand.append(mark, brandCopy); header.appendChild(brand);
    const project = node('div', 's3d-project-title'); project.appendChild(node('span', 's3d-project-label', 'YOUR SCENE'));
    refs.title = node('span', 's3d-project-name', 'Untitled set'); project.appendChild(refs.title); header.appendChild(project);
    const headerActions = node('div', 's3d-header-actions');
    refs.undo = actionButton('Undo', 'undo', [], 's3d-quiet s3d-header-undo', 'undo'); refs.undo.id = 's3d-undo'; refs.undo.title = 'Undo the last scene edit'; refs.undo.setAttribute('aria-label', 'Undo the last scene edit');
    headerActions.appendChild(refs.undo);
    const fileMenu = node('details', 's3d-project-menu');
    const fileSummary = node('summary', 's3d-button s3d-quiet'); fileSummary.setAttribute('aria-label', 'Project menu'); fileSummary.append(icon('folder'), node('span', '', 'Project'));
    fileMenu.appendChild(fileSummary);
    const fileItems = node('div', 's3d-menu-popover');
    for (const [label, action, iconName] of [['Save project', 'save', 'save'], ['Open project', 'open', 'folder'], ['Redo', 'redo', 'undo']]) {
      const b = textButton(label, 's3d-menu-item', () => { fileMenu.open = false; run(action); }, iconName);
      b.id = 's3d-' + action; if (action === 'redo') refs.redo = b;
      fileItems.appendChild(b);
    }
    fileMenu.appendChild(fileItems); headerActions.appendChild(fileMenu);
    refs.ai = actionButton('AI settings', 'aiSettings', [], 's3d-quiet', 'settings'); refs.ai.id = 's3d-ai-settings'; refs.ai.setAttribute('aria-label', 'AI settings'); headerActions.appendChild(refs.ai);
    const modeSwitch = node('div', 's3d-mode-switch'); modeSwitch.id = 's3d-mode-switch';
    modeSwitch.setAttribute('role', 'group'); modeSwitch.setAttribute('aria-label', 'Workspace mode');
    const modeButtons = {};
    for (const [mode, label] of [['simple', 'Simple'], ['advanced', 'Advanced']]) {
      const button = node('button', 's3d-mode-button', label); button.type = 'button';
      button.id = 's3d-mode-' + mode;
      button.title = mode === 'simple' ? 'Simple video-set workspace' : 'Previous design with all studio tools';
      button.addEventListener('click', () => setMode(mode));
      button.addEventListener('keydown', event => {
        if (event.code === 'Space' || [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) event.stopPropagation();
      });
      modeSwitch.appendChild(button); modeButtons[mode] = button;
    }
    owned.push(modeSwitch); headerActions.appendChild(modeSwitch);
    header.appendChild(headerActions);
    workspace.parentNode.insertBefore(header, workspace);

    const advancedBar = node('div', 's3d-advanced-modebar'); advancedBar.id = 's3d-advanced-modebar'; owned.push(advancedBar);
    const advancedCopy = node('div', 's3d-advanced-mode-copy');
    advancedCopy.append(node('strong', '', 'Advanced studio'), node('span', '', 'All tools · Original layout'));
    advancedBar.appendChild(advancedCopy);
    const legacyToolbar = doc.getElementById('legacy-toolbar');
    if (legacyToolbar) legacyToolbar.parentNode.insertBefore(advancedBar, legacyToolbar);
    else workspace.parentNode.insertBefore(advancedBar, workspace);

    const nav = node('nav', 's3d-workspace-chrome s3d-workflow'); nav.id = 's3d-workspace-nav'; nav.setAttribute('aria-label', 'Video set workflow'); owned.push(nav);
    const tabs = node('div', 's3d-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Build your video set');
    const tabButtons = STEPS.map((name, index) => {
      const b = textButton(STEP_LABELS[index], 's3d-tab', () => setStep(name), null);
      b.id = 's3d-tab-' + name; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 's3d-step-' + name);
      const n = node('span', 's3d-step-number', String(index + 1).padStart(2, '0')); b.insertBefore(n, b.firstChild);
      b.addEventListener('keydown', e => {
        let next = index;
        if (e.key === 'ArrowRight') next = (index + 1) % STEPS.length;
        else if (e.key === 'ArrowLeft') next = (index + STEPS.length - 1) % STEPS.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = STEPS.length - 1;
        else return;
        e.preventDefault(); e.stopPropagation(); setStep(STEPS[next]); tabButtons[next].focus();
      });
      tabs.appendChild(b); return b;
    });
    nav.appendChild(tabs);
    const workflowCaption = node('p', 's3d-workflow-caption', 'Your space. A different scene.'); nav.appendChild(workflowCaption);
    workspace.parentNode.insertBefore(nav, workspace);

    const panel = node('aside', 's3d-workspace-chrome s3d-panel'); panel.id = 's3d-workspace-panel'; panel.setAttribute('aria-label', 'Video set tools'); owned.push(panel); workspace.appendChild(panel);
    const panels = {};
    for (const name of STEPS) {
      const page = node('div', 's3d-step-panel'); page.id = 's3d-step-' + name; page.setAttribute('role', 'tabpanel'); page.setAttribute('aria-labelledby', 's3d-tab-' + name); page.tabIndex = 0; panel.appendChild(page); panels[name] = page;
    }
    const footer = node('div', 's3d-panel-footer'); footer.appendChild(icon('info')); refs.status = node('p', '', 'Local tools are ready. AI is optional.'); refs.status.setAttribute('role', 'status'); refs.status.setAttribute('aria-live', 'polite'); footer.appendChild(refs.status); panel.appendChild(footer);

    const toolbar = node('div', 's3d-workspace-chrome s3d-preview-toolbar'); owned.push(toolbar);
    const previewTitle = node('div', 's3d-preview-title'); previewTitle.appendChild(node('span', 's3d-live-dot')); refs.previewTitle = node('span', '', 'Your scene'); previewTitle.appendChild(refs.previewTitle); toolbar.appendChild(previewTitle);
    const previewActions = node('div', 's3d-preview-actions');
    const viewSwitch = node('div', 's3d-view-switch'); viewSwitch.setAttribute('role', 'group'); viewSwitch.setAttribute('aria-label', 'Viewport navigation');
    refs.orbit = actionButton('Orbit', 'walk', [false], 's3d-view-button', 'orbit'); refs.orbit.id = 's3d-orbit';
    refs.walk = actionButton('Walk', 'walk', [true], 's3d-view-button', 'walk'); refs.walk.id = 's3d-walk'; viewSwitch.append(refs.orbit, refs.walk); previewActions.appendChild(viewSwitch);
    refs.globalCameraStop = actionButton('Stop camera', 'stopCamera', [], 's3d-stop s3d-global-stop', 'stop'); refs.globalCameraStop.id = 's3d-stop-camera';
    refs.globalRecordStop = actionButton('Stop recording', 'record', [], 's3d-record-stop s3d-global-stop', 'stop'); refs.globalRecordStop.id = 's3d-stop-recording';
    previewActions.append(refs.globalCameraStop, refs.globalRecordStop);
    toolbar.appendChild(previewActions); viewport.insertBefore(toolbar, viewport.firstChild);
    const previewGuide = node('div', 's3d-workspace-chrome s3d-preview-guide'); owned.push(previewGuide);
    refs.previewGuide = node('p', ''); previewGuide.appendChild(refs.previewGuide);
    refs.renderStatus = node('span', 's3d-preview-status'); previewGuide.appendChild(refs.renderStatus); viewport.appendChild(previewGuide);

    // ROOM — inputs and sources stay mounted, so imports never replace a focused control.
    heading(panels.room, '01 / YOUR SPACE', 'Start with a room.', 'Bring two views of your space. We’ll turn them into an editable set.');
    const importBlock = node('div', 's3d-import-box'); panels.room.appendChild(importBlock);
    const importMark = node('span', 's3d-import-mark'); importMark.appendChild(icon('upload')); importBlock.appendChild(importMark);
    importBlock.appendChild(node('h3', '', 'Drop your room here'));
    importBlock.appendChild(note('One video or up to two photos'));
    const fileRow = row(importBlock, 's3d-import-actions');
    const photoInput = node('input'); photoInput.type = 'file'; photoInput.multiple = true; photoInput.accept = 'image/png,image/jpeg,image/webp,image/avif'; photoInput.hidden = true; photoInput.id = 's3d-photo-input'; photoInput.setAttribute('aria-label', 'Choose room photos');
    const videoInput = node('input'); videoInput.type = 'file'; videoInput.accept = 'video/*'; videoInput.hidden = true; videoInput.id = 's3d-video-input'; videoInput.setAttribute('aria-label', 'Choose a room video');
    fileRow.append(textButton('Choose photos', 's3d-primary', () => photoInput.click(), 'photo'), textButton('Video', 's3d-outline', () => videoInput.click(), 'film'));
    importBlock.append(photoInput, videoInput);
    for (const input of [photoInput, videoInput]) input.addEventListener('change', () => { const files = Array.from(input.files || []); input.value = ''; if (files.length) run('importFiles', files); });
    importBlock.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); importBlock.classList.add('is-dragging'); });
    importBlock.addEventListener('dragleave', e => { if (!importBlock.contains(e.relatedTarget)) importBlock.classList.remove('is-dragging'); });
    importBlock.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); importBlock.classList.remove('is-dragging'); const files = Array.from(e.dataTransfer && e.dataTransfer.files || []); if (files.length) run('importFiles', files); });
    const references = row(panels.room, 's3d-references');
    for (const [key, letter, label] of [['frameA', 'A', 'First view'], ['frameB', 'B', 'Second view']]) {
      const frame = node('figure', 's3d-reference-card');
      const image = node('img'); image.alt = label + ' reference'; image.hidden = true;
      const empty = node('div', 's3d-reference-empty'); empty.appendChild(icon('photo'));
      frame.append(image, empty, node('span', 's3d-frame-letter', letter), node('figcaption', '', label)); references.appendChild(frame); refs[key] = { frame, image, empty };
    }
    refs.referenceLabel = note('Two overlapping views work best.', 's3d-reference-note'); panels.room.appendChild(refs.referenceLabel);
    const replaceRow = row(panels.room, 's3d-reference-replace');
    for (const slot of ['A', 'B']) {
      const input = node('input'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/avif'; input.hidden = true;
      input.id = 's3d-frame-' + slot.toLowerCase() + '-input'; input.setAttribute('aria-label', 'Choose reference view ' + slot);
      input.addEventListener('change', () => { const file = input.files && input.files[0]; input.value = ''; if (file) run('importFrame', slot, file); });
      replaceRow.append(textButton('Replace ' + slot, 's3d-text-button', () => input.click(), 'photo'), input);
    }
    const sourceMore = disclosure(panels.room, 'Use a camera or example');
    const captureRow = row(sourceMore); captureRow.append(actionButton('Capture view A', 'captureFrame', ['A'], 's3d-outline', 'camera'), actionButton('Capture view B', 'captureFrame', ['B'], 's3d-outline', 'camera'));
    sourceMore.appendChild(note('Move the camera before the second capture. Camera permission is requested only when you choose capture.'));
    const examples = row(sourceMore, 's3d-example-grid');
    for (const [key, name] of [['loft', 'Sunlit loft'], ['podcast', 'Podcast room'], ['gallery', 'Quiet gallery'], ['neon', 'Neon studio']]) examples.appendChild(actionButton(name, 'example', [key], 's3d-example', 'room'));
    sourceMore.appendChild(note('Examples use synthetic views; they are starting points.'));
    const buildBlock = section(panels.room);
    refs.build = actionButton('Build my set', 'build', [], 's3d-primary s3d-wide', 'arrow'); refs.build.id = 's3d-build'; buildBlock.appendChild(refs.build);
    const refineRow = row(buildBlock);
    refs.refine = actionButton('Refine', 'refine', [], 's3d-outline', 'settings'); refs.refine.id = 's3d-refine';
    refs.compare = actionButton('Compare', 'compare', [], 's3d-outline', 'compare'); refs.compare.id = 's3d-compare'; refineRow.append(refs.refine, refs.compare);
    refs.cancel = actionButton('Stop comparison', 'cancel', [], 's3d-stop s3d-wide', 'stop'); refs.cancel.id = 's3d-cancel'; refs.cancel.hidden = true; buildBlock.appendChild(refs.cancel);
    refs.buildNote = note('Add room references to begin.'); buildBlock.appendChild(refs.buildNote);
    refs.score = node('p', 's3d-score'); buildBlock.appendChild(refs.score);
    const historyBody = disclosure(buildBlock, 'Recent comparisons'); refs.historyDetails = historyBody.parentElement;
    refs.history = node('div', 's3d-history'); historyBody.appendChild(refs.history);
    historyBody.appendChild(note('Scores measure sampled RGB visual agreement with the reference. They do not measure geometric accuracy.'));
    const compareTools = disclosure(panels.room, 'Comparison & room alignment');
    refs.compareWipe = range(compareTools, 'Reference / 3D wipe', 5, 95, 1, s => (s.comparePosition ?? 0.5) * 100, value => run('comparePosition', value / 100), 0, '%', 's3d-compare-wipe');
    refs.compareWipeNote = note('Turn on Compare to move the divider between the reference and your rendered set.'); compareTools.appendChild(refs.compareWipeNote);
    refs.refinePasses = select(compareTools, 'Maximum AI refinement passes', [['1', '1 pass · lowest usage'], ['2', '2 passes'], ['3', '3 passes · more comparisons']], s => s.refinePasses ?? 3, value => run('refinePasses', Number(value))); refs.refinePasses.id = 's3d-refine-passes';
    compareTools.appendChild(note('Local matching works independently. Optional AI passes use your existing consent and quota settings.'));
    refs.calibrateRoom = actionButton('Align room corners', 'calibrateRoom', [], 's3d-outline s3d-wide', 'room'); refs.calibrateRoom.id = 's3d-calibrate-room'; compareTools.appendChild(refs.calibrateRoom);

    // EDIT — one directorial prompt and a concise, contextual object toolset.
    heading(panels.edit, '02 / ART DIRECTION', 'Make it your set.', 'Change the room, place an object, or describe the shot you have in mind.');
    const promptBox = node('form', 's3d-prompt-box'); panels.edit.appendChild(promptBox);
    const promptLabel = node('label', 's3d-field-label', 'What would you like to change?'); promptLabel.htmlFor = 's3d-prompt';
    refs.prompt = node('textarea', 's3d-prompt'); refs.prompt.id = 's3d-prompt'; refs.prompt.rows = 3; refs.prompt.placeholder = 'Make the room more spacious and add warm sunset lighting…'; refs.prompt.maxLength = 1500; refs.prompt.setAttribute('data-workspace-prompt', '');
    const promptFoot = node('div', 's3d-prompt-foot'); promptFoot.appendChild(node('span', '', 'Enter to apply · Shift+Enter for a new line'));
    refs.apply = textButton('Apply edit', 's3d-primary', null, 'arrow'); refs.apply.type = 'submit'; refs.apply.id = 's3d-apply-edit'; promptFoot.appendChild(refs.apply);
    promptBox.append(promptLabel, refs.prompt, promptFoot);
    refs.prompt.addEventListener('input', () => { promptRevision++; });
    const voiceActions = row(promptBox, 's3d-voice-actions');
    refs.dictate = textButton('Dictate edit', 's3d-text-button', async () => {
      if (destroyed || !latest.voiceSupported || pending.has('dictate') || typeof adapter.dictate !== 'function') return;
      const original = refs.prompt.value, revision = promptRevision, owner = {};
      pendingOwners.set('dictate', owner); pending.add('dictate'); refresh();
      try {
        const spoken = await adapter.dictate();
        if (destroyed || pendingOwners.get('dictate') !== owner || typeof spoken !== 'string' || !spoken.trim()) return;
        if (refs.prompt.value !== original || revision !== promptRevision) {
          if (adapter.notify) adapter.notify('Your typed draft has been kept. Dictate again when you are ready.');
          return;
        }
        const draft = [original.trimEnd(), spoken.trim()].filter(Boolean).join(' ');
        if (draft.length > 1500) { if (adapter.notify) adapter.notify('The combined edit is over 1,500 characters. Your draft has been kept.'); return; }
        refs.prompt.value = draft; promptRevision++;
      } catch (error) {
        if (!destroyed && pendingOwners.get('dictate') === owner && adapter.notify) adapter.notify(error && error.message ? error.message : 'Voice input could not finish. You can type your edit.');
      } finally {
        if (pendingOwners.get('dictate') === owner) { pendingOwners.delete('dictate'); pending.delete('dictate'); }
        refresh();
      }
    }); refs.dictate.id = 's3d-dictate';
    refs.stopDictation = textButton('Stop dictation', 's3d-text-button', cancelDictation, 'stop'); refs.stopDictation.id = 's3d-stop-dictation'; voiceActions.append(refs.dictate, refs.stopDictation);
    refs.voiceNote = note('Optional dictation may send audio to your browser’s speech service. Review the text before applying it.', 's3d-voice-note'); promptBox.appendChild(refs.voiceNote);
    async function submitPrompt(e) {
      if (e) e.preventDefault(); const text = refs.prompt.value.trim(); if (!text || pending.has('direct')) return;
      if (text.length > 1500) { if (adapter.notify) adapter.notify('Keep your edit under 1,500 characters. Your draft has been kept.'); return; }
      const original = refs.prompt.value;
      if (await run('direct', text)) { if (refs.prompt.value === original) { refs.prompt.value = ''; promptRevision++; } }
    }
    promptBox.addEventListener('submit', submitPrompt);
    refs.prompt.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) submitPrompt(e); });
    const suggestions = row(panels.edit, 's3d-suggestions');
    for (const [label, text] of [['More spacious', 'make room more spacious'], ['Warm sunset', 'warm sunset lighting'], ['Change wall art', 'change picture on wall to ocean']]) {
      suggestions.appendChild(textButton(label, 's3d-chip', () => { refs.prompt.value = text; promptRevision++; refs.prompt.focus(); }));
    }
    const add = section(panels.edit, 'Add a little character');
    const props = row(add, 's3d-prop-grid');
    for (const [kind, label] of [['plant', 'Plant'], ['lamp', 'Lamp'], ['sofa', 'Sofa'], ['bookshelf', 'Shelf'], ['table', 'Table'], ['neon', 'Neon']]) props.appendChild(actionButton(label, 'addProp', [kind], 's3d-outline', 'plus'));
    range(add, 'Room spaciousness', 0.8, 2.2, 0.05, s => s.spaciousness ?? 1, v => run('spaciousness', v), 2, '×');
    const artwork = disclosure(panels.edit, 'Wall art & personal images');
    const artStyles = row(artwork, 's3d-example-grid');
    for (const [style, label] of [['bauhaus', 'Warm geometry'], ['ocean', 'Ocean'], ['tokyo', 'Neon city'], ['botanical', 'Botanical'], ['mono', 'Monochrome'], ['gold', 'Gold abstract']]) {
      const button = actionButton(label, 'wallArt', [style], 's3d-example', 'photo'); button.dataset.artStyle = style; artStyles.appendChild(button);
    }
    const artworkInput = node('input'); artworkInput.type = 'file'; artworkInput.accept = 'image/png,image/jpeg,image/webp,image/avif'; artworkInput.hidden = true; artworkInput.id = 's3d-artwork-input'; artworkInput.setAttribute('aria-label', 'Choose wall artwork');
    artworkInput.addEventListener('change', () => { const file = artworkInput.files && artworkInput.files[0]; artworkInput.value = ''; if (file) run('uploadArtwork', file); });
    artwork.append(textButton('Use my own image', 's3d-outline s3d-wide', () => artworkInput.click(), 'upload'), artworkInput, note('Your image stays local unless you later choose an AI action that includes the scene.'));
    const artForm = node('form', 's3d-inline-form'); const artLabel = node('label', 's3d-field-label', 'Or describe new artwork'); artLabel.htmlFor = 's3d-artwork-prompt';
    refs.artPrompt = node('textarea', 's3d-prompt s3d-small-prompt'); refs.artPrompt.id = 's3d-artwork-prompt'; refs.artPrompt.rows = 2; refs.artPrompt.maxLength = 800; refs.artPrompt.placeholder = 'A quiet ocean at sunset, with fine gold lines…';
    refs.artPrompt.addEventListener('keydown', event => event.stopPropagation());
    refs.createArtwork = textButton('Create artwork with AI', 's3d-outline s3d-wide', null, 'photo'); refs.createArtwork.type = 'submit'; refs.createArtwork.id = 's3d-create-artwork';
    artForm.append(artLabel, refs.artPrompt, refs.createArtwork); artwork.append(artForm, note('Optional AI action. Existing consent, availability and quota limits apply.'));
    artForm.addEventListener('submit', async event => {
      event.preventDefault(); const original = refs.artPrompt.value, prompt = original.trim();
      if (!prompt || prompt.length > 800 || pending.has('customArtwork')) return;
      if (await run('customArtwork', prompt)) { if (refs.artPrompt.value === original) refs.artPrompt.value = ''; }
    });
    const objectSection = section(panels.edit, 'Objects in your scene');
    refs.objectList = node('div', 's3d-object-list'); refs.objectList.setAttribute('aria-label', 'Scene objects'); objectSection.appendChild(refs.objectList);
    refs.objectEmpty = note('Select an object in the preview or add one above.'); objectSection.appendChild(refs.objectEmpty);
    refs.selection = node('div', 's3d-selection'); objectSection.appendChild(refs.selection);
    refs.selectedName = node('h3', 's3d-selection-title', 'Selected object'); refs.selection.appendChild(refs.selectedName);
    const transformModes = row(refs.selection, 's3d-transform-modes');
    if (typeof adapter.gizmo === 'function') for (const [mode, label] of [['move', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']]) transformModes.appendChild(actionButton(label, 'gizmo', [mode], 's3d-outline'));
    const nudges = row(refs.selection, 's3d-nudges');
    for (const [command, label, title] of [['moveLeft', '←', 'Move selected object left'], ['moveUp', '↑', 'Move selected object up'], ['moveDown', '↓', 'Move selected object down'], ['moveRight', '→', 'Move selected object right'], ['scaleDown', '−', 'Make selected object smaller'], ['scaleUp', '+', 'Make selected object larger']]) {
      const b = actionButton(label, 'objectCommand', [command], 's3d-nudge'); b.title = title; b.setAttribute('aria-label', title); nudges.appendChild(b);
    }
    const selectedActions = row(refs.selection, 's3d-selection-actions');
    selectedActions.append(actionButton('Focus', 'objectCommand', ['focus'], 's3d-text-button'), actionButton('Duplicate', 'objectCommand', ['duplicate'], 's3d-text-button'), actionButton('Remove', 'objectCommand', ['remove'], 's3d-text-button s3d-danger-text'));
    const objectFine = disclosure(refs.selection, 'Position, rotation & materials');
    const nameLabel = node('label', 's3d-text-field'); nameLabel.appendChild(node('span', 's3d-field-label', 'Object name'));
    const depthActions = row(objectFine, 's3d-depth-actions');
    for (const [command, label] of [['moveForward', 'Forward'], ['moveBack', 'Back'], ['rotateLeft', 'Rotate left'], ['rotateRight', 'Rotate right']]) depthActions.appendChild(actionButton(label, 'objectCommand', [command], 's3d-outline'));
    refs.objectName = node('input', 's3d-text-input'); refs.objectName.id = 's3d-object-name'; refs.objectName.type = 'text'; refs.objectName.maxLength = 100; refs.objectName.setAttribute('aria-label', 'Object name');
    refs.objectName.addEventListener('change', () => run('objectSettings', { name: refs.objectName.value })); refs.objectName.addEventListener('keydown', event => event.stopPropagation()); nameLabel.appendChild(refs.objectName); objectFine.appendChild(nameLabel);
    bindings.push(s => { if (doc.activeElement !== refs.objectName) refs.objectName.value = s.selection?.name || ''; });
    for (const [field, title, min, max, increment] of [['pos', 'Position', -50, 50, 0.05], ['rot', 'Rotation', -180, 180, 1], ['scale', 'Scale', 0.05, 12, 0.05]]) {
      const group = node('div', 's3d-axis-group'); group.appendChild(node('h4', 's3d-field-label', title)); const axes = row(group, 's3d-axis-fields');
      ['X', 'Y', 'Z'].forEach((axis, index) => numberField(axes, title + ' ' + axis, 's3d-object-' + field + axis, min, max, increment, s => s.selection?.[field]?.[index], value => run('objectSettings', { [field + axis]: value })));
      objectFine.appendChild(group);
    }
    colorField(objectFine, 'Object color', s => s.selection?.color, value => run('objectSettings', { color: value }), 's3d-object-color');
    for (const [key, label, min] of [['roughness', 'Surface roughness', 0.04], ['metallic', 'Metallic finish', 0], ['opacity', 'Object opacity', 0]]) range(objectFine, label, min, 1, 0.02, s => s.selection?.[key], value => run('objectSettings', { [key]: value }), 2, '', 's3d-object-' + key);
    toggle(objectFine, 'Show this object', '', s => s.selection?.visible !== false, value => run('objectSettings', { visible: value }));
    const walkTools = disclosure(panels.edit, 'Walk through the set');
    refs.enterWalk = actionButton('Enter walkthrough', 'walk', [true], 's3d-outline s3d-wide', 'walk'); walkTools.appendChild(refs.enterWalk);
    toggle(walkTools, 'Stay inside the room', 'Room boundaries do not add furniture collisions.', s => s.walkBounds !== false, value => run('walkBounds', value));
    refs.walkButtons = [];
    const walkPad = row(walkTools, 's3d-walk-pad');
    for (const [direction, label] of [['forward', 'Forward'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'], ['up', 'Rise'], ['down', 'Lower'], ['lookLeft', 'Look left'], ['lookRight', 'Look right']]) {
      const button = actionButton(label, 'walkStep', [direction], 's3d-outline'); button.id = 's3d-walk-' + direction; refs.walkButtons.push(button); walkPad.appendChild(button);
    }
    walkTools.appendChild(note('Use these touch-friendly steps, or WASD and drag-to-look. Choose Orbit above the preview to leave walkthrough.'));

    // CAMERA — useful controls first, exact settings available without crowding the scene.
    heading(panels.camera, '03 / THE SHOT', 'Find the right frame.', 'Set the angle, soften the background, and shape the light.');
    const framing = section(panels.camera, 'Framing');
    const lensButtons = row(framing, 's3d-lens-grid'); lensButtons.setAttribute('role', 'group'); lensButtons.setAttribute('aria-label', 'Lens framing presets');
    for (const [mm, label] of [[24, 'Wide'], [35, 'Natural'], [50, 'Close'], [85, 'Detail']]) {
      const button = actionButton(label, 'lens', [mm], 's3d-outline'); button.id = 's3d-lens-' + mm; lensButtons.appendChild(button);
    }
    range(framing, 'Camera distance', 0.5, 30, 0.1, s => s.camera && s.camera.dist, v => run('camera', { dist: v }), 1);
    const focus = section(panels.camera, 'Focus & softness');
    range(focus, 'Focus distance', 0.2, 30, 0.1, s => s.camera && s.camera.focusDist, v => run('camera', { focusDist: v }), 1);
    range(focus, 'Background blur', 0, 1, 0.01, s => s.camera && s.camera.dofStrength, v => run('camera', { dofStrength: v }), 2);
    refs.matchBlur = actionButton('Match reference blur', 'matchBlur', [], 's3d-text-button', 'compare'); focus.appendChild(refs.matchBlur);
    refs.blurStatus = note('', 's3d-light-status'); refs.blurStatus.id = 's3d-blur-status'; refs.blurStatus.setAttribute('aria-live', 'polite'); focus.appendChild(refs.blurStatus);
    refs.focusSelected = actionButton('Focus on selected object', 'focusSelected', [], 's3d-text-button', 'focus'); refs.focusSelected.id = 's3d-focus-selected'; focus.appendChild(refs.focusSelected);
    const lighting = section(panels.camera, 'Lighting');
    const moods = row(lighting, 's3d-mood-grid');
    for (const [key, label] of [['daylight', 'Daylight'], ['sunset', 'Golden hour'], ['night', 'Night'], ['gallery', 'Soft gallery']]) {
      const b = actionButton(label, 'mood', [key], 's3d-mood'); b.dataset.mood = key;
      b.insertBefore(node('span', 's3d-mood-swatch'), b.firstChild); moods.appendChild(b);
    }
    range(lighting, 'Key light strength', 0, 4.5, 0.05, s => s.lighting && s.lighting.keyIntensity, v => run('light', { keyIntensity: v }), 2);
    const fine = disclosure(panels.camera, 'Fine camera & lighting controls');
    select(fine, 'Shot width', [['', 'Custom framing'], ['60', 'Wide · show the room'], ['42', 'Natural · balanced view'], ['28', 'Close · focus on the subject']], s => [60, 42, 28].includes(Number(s.camera && s.camera.fov)) ? s.camera.fov : '', v => { if (v) run('camera', { fov: Number(v) }); });
    for (const [label, key, lo, hi, inc, precision, unit] of [
      ['Field of view', 'fov', 18, 90, 0.5, 1, '°'], ['Camera yaw', 'yaw', -180, 180, 1, 0, '°'],
      ['Camera pitch', 'pitch', -80, 80, 0.5, 1, '°'], ['Camera roll', 'roll', -45, 45, 0.5, 1, '°'],
      ['Focus depth range', 'focusRange', 0.1, 20, 0.1, 1, '']
    ]) range(fine, label, lo, hi, inc, s => s.camera && s.camera[key], v => run('camera', { [key]: v }), precision, unit);
    const targetGroup = node('div', 's3d-axis-group'); targetGroup.appendChild(node('h4', 's3d-field-label', 'Camera target'));
    const targetAxes = row(targetGroup, 's3d-axis-fields');
    ['X', 'Y', 'Z'].forEach((axis, index) => numberField(targetAxes, 'Target ' + axis, 's3d-camera-target-' + axis, -50, 50, 0.1, s => s.camera?.target?.[index] ?? 0, value => {
      const target = [...(latest.camera?.target || [0, 0, 0])]; target[index] = value; run('camera', { target });
    })); fine.appendChild(targetGroup);
    const moreMoods = row(fine, 's3d-mood-grid');
    for (const [key, label] of [['neon', 'Neon'], ['dramatic', 'Dramatic']]) {
      const button = actionButton(label, 'mood', [key], 's3d-mood'); button.dataset.mood = key;
      button.insertBefore(node('span', 's3d-mood-swatch'), button.firstChild); moreMoods.appendChild(button);
    }
    for (const [label, key, lo, hi, inc, precision, unit] of [
      ['Key light direction', 'keyAzimuth', -180, 180, 1, 0, '°'], ['Key light height', 'keyElevation', 12, 80, 1, 0, '°'],
      ['Fill light', 'fillIntensity', 0, 3, 0.05, 2, ''], ['Rim light', 'rimIntensity', 0, 4, 0.05, 2, ''],
      ['Shadow softness', 'shadowSoftness', 0.2, 4, 0.05, 2, '']
    ]) range(fine, label, lo, hi, inc, s => s.lighting && s.lighting[key], v => run('light', { [key]: v }), precision, unit);
    const colorRow = node('label', 's3d-color-field'); colorRow.appendChild(node('span', '', 'Key light color'));
    const color = node('input'); color.type = 'color'; color.setAttribute('aria-label', 'Key light color');
    color.addEventListener('change', () => run('light', { keyColor: color.value })); colorRow.appendChild(color); fine.appendChild(colorRow);
    bindings.push(s => { const v = s.lighting && s.lighting.keyColor; if (doc.activeElement !== color && /^#[a-f0-9]{6}$/i.test(v || '')) color.value = v; });
    const cameraPresets = row(fine); cameraPresets.append(actionButton('Save this camera', 'saveCamera', [], 's3d-outline', 'save'), actionButton('Recall camera', 'recallCamera', [], 's3d-outline', 'undo'));
    fine.appendChild(note('Distances are scene units. Lens buttons provide framing presets within the displayed field-of-view range. Blur comparison is an estimate.'));

    // RECORD — hardware activation remains an explicit action.
    heading(panels.record, '04 / ON SET', 'Ready when you are.', 'Bring yourself into the scene, record a take, or continue in Blender.');
    const presenter = section(panels.record, 'Presenter source');
    refs.cameraStart = textButton('Add yourself to the set', 's3d-primary s3d-wide', () => run('startCamera', { audio: refs.microphone.checked }), 'camera'); refs.cameraStart.id = 's3d-start-camera'; presenter.appendChild(refs.cameraStart);
    refs.cameraStop = actionButton('Stop camera & microphone', 'stopCamera', [], 's3d-stop s3d-wide', 'stop'); presenter.appendChild(refs.cameraStop);
    presenter.appendChild(note('Camera access starts only when you choose it.'));
    const micLabel = node('label', 's3d-microphone-choice');
    refs.microphone = node('input'); refs.microphone.type = 'checkbox'; refs.microphone.id = 's3d-include-microphone'; refs.microphone.checked = false;
    refs.microphone.setAttribute('aria-label', 'Include microphone when starting the camera');
    refs.microphone.addEventListener('keydown', e => e.stopPropagation());
    const micCopy = node('span'); micCopy.appendChild(node('strong', '', 'Include microphone'));
    refs.microphoneNote = note('Off by default. Applies when you start the camera.'); micCopy.appendChild(refs.microphoneNote);
    micLabel.append(refs.microphone, micCopy); presenter.appendChild(micLabel);
    const presenterInput = node('input'); presenterInput.type = 'file'; presenterInput.accept = 'image/png,image/jpeg,image/webp,image/avif,video/mp4,video/webm,video/quicktime'; presenterInput.hidden = true; presenterInput.id = 's3d-presenter-input'; presenterInput.setAttribute('aria-label', 'Choose a presenter photo or video');
    presenterInput.addEventListener('change', () => { const file = presenterInput.files && presenterInput.files[0]; presenterInput.value = ''; if (file) run('uploadPresenter', file); });
    refs.uploadPresenter = textButton('Use a photo or video', 's3d-outline s3d-wide', () => presenterInput.click(), 'upload'); refs.uploadPresenter.id = 's3d-upload-presenter'; presenter.append(refs.uploadPresenter, presenterInput);
    presenter.appendChild(note('Images up to 20 MB. MP4, WebM or QuickTime clips up to 128 MB and 10 minutes. Clip audio is muted. Files stay local unless you choose an AI action that includes them.'));
    refs.presenterSource = note('Choose a live camera, portrait or clip.'); presenter.appendChild(refs.presenterSource);
    refs.presenterMode = select(presenter, 'Background removal', [['green', 'Green screen'], ['adaptive', 'Adaptive matte · local'], ['original', 'Keep original background'], ['custom', 'Detailed matte settings']], s => s.presenterMode || 'adaptive', value => {
      if (value === 'custom') optionalLight.parentElement.open = true;
      else run('presenterMode', value);
    });
    toggle(presenter, 'Follow my lighting', 'Match the set locally. No continuous camera uploads.', s => s.followLighting, v => run('followLighting', v));
    refs.lightStatus = note('Camera is off.', 's3d-light-status'); presenter.appendChild(refs.lightStatus);
    const optionalLight = disclosure(presenter, 'Presenter matte & placement');
    refs.matchLight = actionButton('Analyze one frame with AI', 'matchLight', [], 's3d-outline', 'light'); optionalLight.appendChild(refs.matchLight);
    optionalLight.appendChild(note('Optional AI processing follows your existing consent settings.'));
    refs.presenterSettings = node('fieldset', 's3d-presenter-settings'); refs.presenterSettings.id = 's3d-presenter-settings'; optionalLight.appendChild(refs.presenterSettings);
    refs.presenterSettings.appendChild(node('legend', 's3d-field-label', 'Background & subject controls'));
    select(refs.presenterSettings, 'Matte method', [['6', 'Adaptive person matte · local'], ['0', 'Chroma key · green or blue'], ['4', 'Clean room difference'], ['5', 'Automatic color key'], ['1', 'Remove dark background'], ['2', 'Remove white background'], ['3', 'Keep original frame']], s => s.presenter?.keyMode ?? 6, value => run('presenterSettings', { keyMode: Number(value) }));
    colorField(refs.presenterSettings, 'Backdrop key color', s => s.presenter?.keyColor, value => run('presenterSettings', { keyColor: value }), 's3d-presenter-key-color');
    const matteActions = row(refs.presenterSettings);
    refs.sampleKey = actionButton('Sample backdrop', 'presenterAction', ['sampleKey'], 's3d-outline'); refs.sampleKey.id = 's3d-sample-key';
    refs.cleanPlate = actionButton('Capture empty room', 'presenterAction', ['cleanPlate'], 's3d-outline'); refs.cleanPlate.id = 's3d-clean-plate'; matteActions.append(refs.sampleKey, refs.cleanPlate);
    refs.cleanPlateNote = note('Capture an empty-room plate before choosing Clean room difference. Step out, keep the camera fixed, capture, then return to your mark.'); refs.presenterSettings.appendChild(refs.cleanPlateNote);
    for (const [key, label, min, max, increment] of [
      ['similarity', 'Backdrop tolerance', 0.04, 0.72, 0.01], ['smoothness', 'Edge softness', 0.01, 0.45, 0.01],
      ['spill', 'Color spill suppression', 0, 1, 0.02], ['choke', 'Edge shrink / expand', -0.25, 0.25, 0.01],
      ['sceneBlend', 'Match scene lighting', 0, 1, 0.02], ['lightWrap', 'Light wrap', 0, 1.4, 0.02],
      ['exposure', 'Presenter exposure', 0.4, 1.8, 0.02], ['saturation', 'Presenter saturation', 0, 1.8, 0.02],
      ['width', 'Presenter width', 0.8, 7, 0.05], ['height', 'Presenter height', 0.5, 5, 0.05]
    ]) range(refs.presenterSettings, label, min, max, increment, s => s.presenter?.[key], value => run('presenterSettings', { [key]: value }), 2, '', 's3d-presenter-' + key);
    for (const [key, label] of [['groundShadow', 'Contact shadow'], ['billboard', 'Face the scene camera'], ['flipX', 'Mirror presenter'], ['matteView', 'Inspect black-and-white matte']]) toggle(refs.presenterSettings, label, '', s => !!s.presenter?.[key], value => run('presenterSettings', { [key]: value }));
    const placementActions = row(refs.presenterSettings);
    placementActions.append(actionButton('Blend into set', 'presenterAction', ['autoBlend'], 's3d-outline'), actionButton('Frame presenter', 'presenterAction', ['frame'], 's3d-outline', 'focus'));
    const output = section(panels.record, 'Your output');
    select(output, 'Frame shape', [['16:9', '16:9 · landscape'], ['9:16', '9:16 · vertical'], ['1:1', '1:1 · square'], ['4:5', '4:5 · portrait'], ['21:9', '21:9 · cinematic']], s => s.aspect || '16:9', v => run('setAspect', v));
    refs.playback = actionButton('Play scene', 'playback', [], 's3d-outline s3d-wide', 'film'); refs.playback.id = 's3d-playback'; refs.playback.title = 'Preview imported clips and animated tracks'; output.appendChild(refs.playback);
    refs.record = actionButton('Record a take', 'record', [], 's3d-record-button s3d-wide', 'record'); refs.record.id = 's3d-record'; output.appendChild(refs.record);
    refs.recordLabel = refs.record.querySelector('span');
    refs.recordNote = note('Records the live set using your browser’s supported format.'); output.appendChild(refs.recordNote);
    const outputs = row(output); refs.cleanFeed = actionButton('Clean feed', 'cleanFeed', [], 's3d-outline', 'expand'); refs.snapshot = actionButton('Save image', 'snapshot', [], 's3d-outline', 'photo'); outputs.append(refs.cleanFeed, refs.snapshot);
    const broadcast = disclosure(output, 'Use in Zoom, Meet or OBS');
    broadcast.appendChild(note('Open Clean feed, capture this window in OBS, then start OBS Virtual Camera. Select that camera in your meeting app. You can also share this window directly.'));
    const blender = section(panels.record, 'Continue in Blender');
    blender.appendChild(note('Editable meshes, selected images, camera and lights. Live presenter layers are excluded.'));
    refs.blender = actionButton('Export Blender scene', 'exportBlender', [], 's3d-outline s3d-wide', 'box'); refs.blender.id = 's3d-export-blender'; blender.appendChild(refs.blender);
    const blenderGuide = disclosure(blender, 'Open your set in Blender');
    const blenderSteps = node('ol', 's3d-instructions');
    for (const instruction of ['Export the current scene to download its .py importer.', 'In Blender, choose Scripting, open the downloaded file, then Run Script.', 'The importer creates a new scene with editable geometry, camera and lights. Save it as a .blend project.']) blenderSteps.appendChild(node('li', '', instruction));
    blenderGuide.append(blenderSteps, note('This exports the current evaluated frame. Live presenter layers are omitted; shader appearance can differ between renderers.'));
    const exportMore = disclosure(panels.record, 'More export options');
    exportMore.append(actionButton('Render an animated video', 'exportVideo', [], 's3d-outline s3d-wide', 'film'), actionButton('Save editable project', 'save', [], 's3d-text-button', 'save'));

    function setStep(next) {
      if (destroyed || !STEPS.includes(next)) return false;
      if (step === 'edit' && next !== 'edit') cancelDictation();
      const changed = step !== next; step = next;
      for (let i = 0; i < STEPS.length; i++) {
        const active = STEPS[i] === step;
        tabButtons[i].setAttribute('aria-selected', String(active)); tabButtons[i].tabIndex = active ? 0 : -1;
        panels[STEPS[i]].hidden = !active;
      }
      panel.dataset.step = step;
      if (changed) panel.scrollTop = 0;
      refresh(); resize(); return true;
    }
    function setMode(mode, remember = true) {
      if (mode === 'full') mode = 'advanced'; // Existing advanced-tool links use this alias.
      if (destroyed || !['simple', 'advanced'].includes(mode)) return false;
      if (mode === 'advanced') cancelDictation();
      const restoreFocus = modeSwitch.contains(doc.activeElement);
      simple = mode === 'simple'; doc.body.classList.toggle('simple-studio', simple);
      advancedBar.hidden = simple;
      const host = simple ? headerActions : advancedBar;
      if (modeSwitch.parentNode !== host) host.appendChild(modeSwitch);
      for (const [name, button] of Object.entries(modeButtons)) button.setAttribute('aria-pressed', String(name === mode));
      if (remember) { try { root.localStorage?.setItem(MODE_PREFERENCE_KEY, mode); } catch (_) { /* Layout switching works even when storage is unavailable. */ } }
      if (simple) setStep(step);
      else resize();
      if (restoreFocus) modeButtons[mode].focus();
      return true;
    }
    function syncObjects(state) {
      const all = Array.isArray(state.objects) ? state.objects : [];
      const selected = all.find(o => o.id === state.selectedId);
      const objects = all.slice(0, 80);
      if (selected && !objects.includes(selected)) objects.push(selected);
      const signature = JSON.stringify([objects.map(o => [o.id, o.name, o.type, o.visible]), state.selectedId]);
      if (signature !== objectSignature) {
        objectSignature = signature;
        const wanted = new Set(objects.map(o => String(o.id)));
        for (const [id, entry] of objectRows) if (!wanted.has(id)) { entry.button.remove(); objectRows.delete(id); }
        objects.forEach((object, index) => {
          const id = String(object.id); let entry = objectRows.get(id);
          if (!entry) {
            const button = textButton('', 's3d-object', () => run('selectObject', object.id), 'box');
            const label = button.querySelector('span'); label.className = 's3d-object-name';
            const detail = node('span', 's3d-object-detail'); button.appendChild(detail);
            entry = { button, label, detail }; objectRows.set(id, entry);
          }
          putText(entry.label, object.name || 'Untitled object'); putText(entry.detail, object.visible === false ? 'Hidden' : (object.type === 'video_subject' ? 'Camera' : ''));
          entry.button.setAttribute('aria-pressed', String(object.id === state.selectedId)); entry.button.title = String(object.name || 'Untitled object');
          if (refs.objectList.children[index] !== entry.button) refs.objectList.insertBefore(entry.button, refs.objectList.children[index] || null);
        });
      }
      refs.objectEmpty.hidden = !!objects.length;
      refs.selection.hidden = !selected;
      putText(refs.selectedName, state.selectedName || (selected && selected.name) || 'Selected object');
    }
    function syncHistory(state) {
      const history = Array.isArray(state.history) ? state.history.slice(-4) : [];
      refs.historyDetails.hidden = !history.length;
      const signature = JSON.stringify(history.map(h => [h.label, h.thumb, h.score, h.critique, h.source, h.accepted]));
      if (signature === historySignature) return;
      historySignature = signature; refs.history.replaceChildren();
      for (const item of history) {
        const figure = node('figure', 's3d-history-item');
        const image = node('img'); image.alt = String(item.label || 'Reference comparison'); updateImage(image, item.thumb);
        const score = Number.isFinite(item.score) ? ' · ' + item.score.toFixed(1) + '%' : '';
        figure.append(image, node('figcaption', '', (item.label || 'Comparison') + score));
        const source = item.source === 'remote' ? 'AI' : (item.source === 'local' ? 'Local' : '');
        const decision = item.accepted === true ? 'Accepted' : (item.accepted === false ? 'Rejected' : '');
        if (source || decision) figure.appendChild(note([source, decision].filter(Boolean).join(' · '), 's3d-history-meta'));
        if (item.critique) figure.appendChild(note(String(item.critique).slice(0, 600), 's3d-history-critique'));
        refs.history.appendChild(figure);
      }
    }
    function refresh() {
      if (destroyed) return;
      try { latest = adapter.getState() || {}; } catch (_) { return; }
      const s = latest, renderer = !!s.rendererReady, matching = !!s.matching || pending.has('build') || pending.has('refine');
      putText(refs.title, s.title || 'Untitled set'); refs.title.title = String(s.title || 'Untitled set');
      refs.undo.disabled = !s.canUndo; refs.redo.disabled = !s.canRedo;
      refs.ai.classList.toggle('is-connected', !!s.remoteReady); refs.ai.title = s.remoteReady ? 'Optional AI is enabled for this tab' : 'Local tools are ready; remote AI is optional';
      refs.previewTitle.textContent = s.hasRoom ? 'Your video set' : 'Scene preview';
      refs.orbit.setAttribute('aria-pressed', String(!s.walkActive)); refs.walk.setAttribute('aria-pressed', String(!!s.walkActive)); refs.walk.disabled = !renderer || !s.hasRoom;
      const cameraPending = !!s.cameraPending || pending.has('startCamera');
      refs.globalCameraStop.hidden = !s.webcamActive && !cameraPending; refs.globalRecordStop.hidden = !s.recording;
      putText(refs.globalCameraStop.querySelector('span'), cameraPending && !s.webcamActive ? 'Cancel camera' : 'Stop camera');
      if (s.recording) putText(refs.globalRecordStop.querySelector('span'), 'Stop · ' + (s.recordTime || 'Recording'));
      putText(refs.previewGuide, !renderer ? 'References and project tools are available. A WebGL2-capable browser is needed for the 3D preview.' : (s.walkActive ? 'WASD to move · Drag to look · E / C up and down' : (s.hasRoom ? 'Drag to orbit · Scroll to zoom · Click an object to edit' : 'Keep your current scene, or add room references to build a video set.')));
      putText(refs.renderStatus, renderer ? '3D preview' : 'Preview unavailable');
      refs.renderStatus.classList.toggle('is-unavailable', !renderer);
      for (const key of ['frameA', 'frameB']) { const has = updateImage(refs[key].image, s[key]); refs[key].empty.hidden = has; refs[key].frame.classList.toggle('is-loaded', has); }
      putText(refs.referenceLabel, s.referenceLabel || 'Two overlapping views work best.');
      refs.build.disabled = !renderer || !s.hasFrames || matching;
      refs.refine.disabled = !renderer || !s.hasRoom || matching;
      refs.compare.disabled = !renderer || !s.hasFrames || !s.hasRoom;
      refs.compare.setAttribute('aria-pressed', String(!!s.compareActive));
      refs.compareWipe.disabled = !renderer || !s.compareActive;
      refs.refinePasses.disabled = matching;
      refs.calibrateRoom.disabled = !renderer || !s.hasRoom;
      refs.cancel.hidden = !matching; refs.cancel.disabled = pending.has('cancel');
      putText(refs.build.querySelector('span'), matching ? 'Working on your set…' : (s.hasRoom ? 'Rebuild from references' : 'Build my set'));
      putText(refs.buildNote, !renderer ? 'Building and comparison need WebGL2. Your scene stays unchanged.' : (matching ? 'Comparing the reference and render. You can stop at any time.' : (!s.hasFrames ? 'Add room references to begin.' : (s.hasRoom ? 'Refine keeps your edits. Rebuild creates a new room from the references.' : 'Creates an approximate room and editable props. Hidden surfaces remain estimates.'))));
      putText(refs.score, Number.isFinite(s.score) ? Number(s.score).toFixed(1) + '% visual agreement · not a geometry score' : '');
      refs.score.hidden = !Number.isFinite(s.score);
      syncHistory(s); syncObjects(s);
      refs.apply.disabled = pending.has('direct'); putText(refs.apply.querySelector('span'), pending.has('direct') ? 'Applying…' : 'Apply edit');
      const listening = !!s.listening || pending.has('dictate');
      refs.dictate.disabled = !s.voiceSupported || listening; refs.stopDictation.hidden = !listening;
      putText(refs.dictate.querySelector('span'), listening ? 'Listening…' : 'Dictate edit');
      putText(refs.voiceNote, s.voiceSupported ? 'Optional dictation may send audio to your browser’s speech service. Review the text before applying it.' : 'Voice dictation is unavailable in this browser. Type your edit above.');
      refs.createArtwork.disabled = !s.remoteReady || pending.has('customArtwork');
      putText(refs.createArtwork.querySelector('span'), pending.has('customArtwork') ? 'Creating artwork…' : 'Create artwork with AI');
      refs.createArtwork.title = s.remoteReady ? 'Generate artwork using the enabled AI connection' : 'Enable optional AI in AI settings to create artwork';
      refs.enterWalk.disabled = !renderer || !s.hasRoom || !!s.walkActive;
      refs.walkButtons.forEach(button => { button.disabled = !renderer || !s.hasRoom || !s.walkActive; });
      refs.matchBlur.disabled = !renderer || !s.hasFrames || matching || !!s.blurRunning || pending.has('matchBlur');
      putText(refs.blurStatus, s.blurStatus || ''); refs.blurStatus.hidden = !s.blurStatus;
      refs.focusSelected.disabled = !s.selection;
      const presenterLoading = !!s.presenterLoading || pending.has('uploadPresenter');
      refs.cameraStart.hidden = !!s.webcamActive || cameraPending; refs.cameraStart.disabled = !renderer || cameraPending || presenterLoading;
      refs.uploadPresenter.disabled = !renderer || cameraPending || presenterLoading;
      putText(refs.uploadPresenter.querySelector('span'), presenterLoading ? 'Loading presenter…' : 'Use a photo or video');
      putText(refs.presenterSource, presenterLoading ? 'Preparing the selected presenter file…' : (s.presenter ? 'Presenter layer ready. Use Edit to position it in the set.' : 'Choose a live camera, portrait or clip.'));
      refs.cameraStop.hidden = !s.webcamActive && !cameraPending;
      putText(refs.cameraStop.querySelector('span'), cameraPending && !s.webcamActive ? 'Cancel camera setup' : 'Stop camera & microphone');
      refs.microphone.disabled = !!s.webcamActive || cameraPending;
      putText(refs.microphoneNote, s.webcamActive ? (s.microphoneActive ? 'Microphone is active. Stop the camera to change this.' : 'Camera only. Stop and restart to include a microphone.') : 'Off by default. Applies when you start the camera.');
      putText(refs.lightStatus, s.lightStatus || (s.webcamActive ? 'Camera is ready.' : 'Camera is off.'));
      refs.matchLight.disabled = !s.webcamActive;
      refs.presenterMode.disabled = !s.presenter;
      refs.presenterSettings.disabled = !s.presenter;
      putText(refs.cleanPlateNote, s.presenter?.hasCleanPlate ? 'An empty-room plate is ready. Keep the camera fixed for Clean room difference.' : 'Capture an empty-room plate before choosing Clean room difference. Step out, keep the camera fixed, capture, then return to your mark.');
      refs.playback.disabled = !renderer || pending.has('playback'); refs.playback.setAttribute('aria-pressed', String(!!s.playing));
      putText(refs.playback.querySelector('span'), s.playing ? 'Pause scene' : 'Play scene');
      refs.record.disabled = !s.recording && (!renderer || pending.has('record'));
      refs.record.classList.toggle('is-recording', !!s.recording);
      putText(refs.recordLabel, s.recording ? 'Stop & save take' : 'Record a take');
      putText(refs.recordNote, s.recording ? 'Recording ' + (s.recordTime || '') + ' · stop to save your take.' : 'Records the live set using your browser’s supported format.');
      refs.cleanFeed.disabled = !renderer; refs.snapshot.disabled = !renderer; refs.blender.disabled = !renderer || pending.has('exportBlender');
      putText(refs.status, s.status || (s.remoteReady ? 'Optional AI is ready. Your consent settings still apply.' : 'Local tools are ready. AI is optional.'));
      for (const update of bindings) update(s);
      nav.dataset.roomReady = String(!!s.hasRoom);
    }
    function destroy() {
      if (destroyed) return; destroyed = true;
      if (pending.has('dictate') && typeof adapter.stopDictation === 'function') {
        pendingOwners.delete('dictate'); pending.delete('dictate');
        try { Promise.resolve(adapter.stopDictation()).catch(() => {}); } catch (_) { /* The workspace can still unmount after speech service errors. */ }
      }
      if (root.removeEventListener) { root.removeEventListener('resize', resize); root.removeEventListener('blur', cancelDictation); }
      doc.body.classList.remove('simple-studio'); for (const el of owned) el.remove();
      if (typeof adapter.resize === 'function') adapter.resize();
    }

    if (root.addEventListener) { root.addEventListener('resize', resize); root.addEventListener('blur', cancelDictation); }
    let initialMode = 'simple';
    try { if (root.localStorage?.getItem(MODE_PREFERENCE_KEY) === 'advanced') initialMode = 'advanced'; } catch (_) {}
    setMode(initialMode, false);
    return Object.freeze({ refresh, setStep, setMode, destroy });
  }

  root.Stage3DWorkspace = Object.freeze({ mount });
})(globalThis);
