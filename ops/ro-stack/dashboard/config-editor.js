import {
  CONFIG_FORM_SCHEMA,
  CONFIG_ROW_SCHEMAS,
  COMBAT_PROFILES,
  PROFILE_DEFINITIONS,
  applyProfileTemplate,
  assertCanonicalConfig,
  clone,
  defaultConfigRow,
  defaultCanonicalConfig,
  validateCanonicalConfig,
} from './config-schema.mjs';
import { CONFIG_SECTIONS, configCapability, configCapabilityCounts, configControlVisible,
  configRowFieldSupported, configSection } from './config-capabilities.mjs';
import { CONFIG_SETTING_TABS, settingTabForSection } from './config-setting-tabs.mjs';

const $ = (root, selector) => root.querySelector(selector);
const text = (value) => String(value ?? '');
const pathParts = (path) => path.split('.');

function getPath(value, path) {
  return pathParts(path).reduce((node, key) => node?.[key], value);
}

function setPath(value, path, next) {
  const parts = pathParts(path);
  const last = parts.pop();
  let cursor = value;
  for (const part of parts) {
    if (!cursor[part] || typeof cursor[part] !== 'object') cursor[part] = {};
    cursor = cursor[part];
  }
  cursor[last] = next;
}

function fieldInput(field, value) {
  if (field.readOnly) {
    const output = document.createElement('output');
    output.textContent = value === 2 ? '主動攻擊' : `${String(value)}（歷史設定）`;
    return output;
  }
  if (field.type === 'select') {
    const select = document.createElement('select');
    const m1Options = field.path === 'combat.profile'
      ? ['MELEE_DAMAGE', 'SKILL_CAST', 'HYBRID_DAMAGE']
      : field.path === 'combat.attack.mode' ? [2] : field.options ?? [];
    if (!m1Options.includes(value)) {
      const historical = document.createElement('option');
      historical.value = String(value);
      historical.textContent = `${String(value)}（歷史設定）`;
      historical.disabled = true;
      select.append(historical);
    }
    for (const optionValue of m1Options) {
      const option = document.createElement('option');
      option.value = String(optionValue);
      option.textContent = field.labels?.[field.options.indexOf(optionValue)] ?? PROFILE_DEFINITIONS[optionValue]?.label ?? String(optionValue);
      select.append(option);
    }
    select.value = String(value);
    return select;
  }
  const input = document.createElement('input');
  input.type = field.type === 'checkbox' ? 'checkbox' : field.type;
  if (field.type === 'checkbox') input.checked = value === true;
  else input.value = text(value);
  if (field.min !== undefined) input.min = String(field.min);
  if (field.max !== undefined) input.max = String(field.max);
  if (field.path === 'combat.attack.distance' || field.path === 'combat.attack.maxDistance') {
    input.min = '1';
    input.step = '1';
  }
  return input;
}

function capabilityHint(status) {
  const hint = document.createElement('small');
  hint.className = 'config-capability-status';
  hint.textContent = status === 'UNAVAILABLE' ? '尚未開放' : '尚未支援';
  return hint;
}

function rowField(root, state, field, onChange, capability) {
  const locked = field.fixed || field.readOnly || capability !== 'SUPPORTED';
  const label = document.createElement('label');
  label.className = `config-field${field.advanced ? ' config-advanced-field' : ''}${locked ? ' config-disabled' : ''}`;
  const caption = document.createElement('span');
  caption.textContent = field.label;
  const input = fieldInput(field, getPath(state, field.path));
  input.dataset.configPath = field.path;
  input.disabled = locked;
  if (field.fixed && field.path.endsWith('autoLoot')) {
    input.checked = true;
    input.disabled = true;
  }
  if (field.fixed && field.path.endsWith('autoStore')) {
    input.checked = false;
    input.disabled = true;
  }
  const update = () => {
    if (locked) return;
    let next;
    if (field.type === 'checkbox') next = input.checked;
    else if (field.type === 'number') next = Number(input.value);
    else if (field.type === 'select' && /^-?\d+$/.test(input.value)) next = Number(input.value);
    else next = input.value;
    setPath(state, field.path, next);
  };
  input.addEventListener('input', update);
  // Numeric edits already update the draft; preserve the pending Save click.
  input.addEventListener('change', () => { update(); if (field.type !== 'number') onChange(); });
  label.append(caption, input);
  if (field.fixed) {
    const fixed = document.createElement('small');
    fixed.className = 'config-capability-status';
    fixed.textContent = '固定政策';
    label.append(fixed);
  } else if (field.readOnly) {
    const hint = document.createElement('small');
    hint.className = 'config-capability-status';
    hint.textContent = '唯讀';
    label.append(hint);
  } else if (capability !== 'SUPPORTED') label.append(capabilityHint(capability));
  return label;
}

function arrayDefaults(kind) { return defaultConfigRow(kind); }

function arrayFieldNames(kind) {
  return (CONFIG_ROW_SCHEMAS[kind] ?? []).map((field) => [field.path, field.label, field.type, field]);
}

function makeArrayEditor(root, state, descriptor, render, capability) {
  const section = document.createElement('details');
  section.className = `config-array${capability !== 'SUPPORTED' ? ' config-disabled' : ''}`;
  section.open = !descriptor.advanced;
  const summary = document.createElement('summary');
  summary.textContent = descriptor.title;
  section.append(summary);
  if (capability !== 'SUPPORTED') section.append(capabilityHint(capability));
  const list = document.createElement('div');
  list.className = 'config-array-list';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'secondary config-add';
  add.textContent = '新增一列';
  add.disabled = capability !== 'SUPPORTED';
  add.addEventListener('click', () => {
    getPath(state, descriptor.path).push(arrayDefaults(descriptor.kind));
    render();
  });
  for (const [index, item] of getPath(state, descriptor.path).entries()) {
    const row = document.createElement('div');
    row.className = 'config-array-row';
    for (const [key, label, type, descriptorField] of arrayFieldNames(descriptor.kind)) {
      const field = document.createElement('label');
      field.className = 'config-array-field';
      const caption = document.createElement('span');
      caption.textContent = label;
      const input = type === 'select' ? document.createElement('select') : document.createElement('input');
      if (type !== 'select') input.type = type;
      if (type === 'select') {
        for (const optionValue of descriptorField.options ?? []) {
          const option = document.createElement('option');
          option.value = String(optionValue);
          option.textContent = descriptorField.labels?.[descriptorField.options.indexOf(optionValue)] ?? String(optionValue);
          input.append(option);
        }
        input.value = text(getPath(item, key));
      } else if (type === 'checkbox') input.checked = getPath(item, key) === true;
      else input.value = text(getPath(item, key));
      if (descriptorField.min !== undefined) input.min = String(descriptorField.min);
      if (descriptorField.max !== undefined) input.max = String(descriptorField.max);
      if (type === 'number') input.inputMode = 'numeric';
      input.disabled = capability !== 'SUPPORTED' || !configRowFieldSupported(descriptor.kind, key);
      const update = () => {
        const next = type === 'checkbox' ? input.checked : type === 'number' ? Number(input.value) : type === 'select' && typeof descriptorField.default === 'number' ? Number(input.value) : input.value;
        setPath(item, key, next);
      };
      input.addEventListener('input', update);
      input.addEventListener('change', () => { update(); if (type !== 'number') render(); });
      field.append(caption, input);
      row.append(field);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary config-remove';
    remove.textContent = '刪除';
    remove.disabled = capability !== 'SUPPORTED';
    remove.addEventListener('click', () => {
      getPath(state, descriptor.path).splice(index, 1);
      render();
    });
    row.append(remove);
    list.append(row);
  }
  section.append(list, add);
  return section;
}

function render(root, state, context) {
  root.replaceChildren();
  const counts = configCapabilityCounts(context.execution);
  // One tab per setting category; all panels stay in the DOM so values and
  // unsaved edits survive switching.
  const activeTab = CONFIG_SETTING_TABS.some((tab) => tab.id === root.dataset.settingTab)
    ? root.dataset.settingTab : CONFIG_SETTING_TABS[0].id;
  const tabBar = document.createElement('div');
  tabBar.className = 'ro-subtabs config-setting-tabs';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', '掛機設定分類');
  for (const tab of CONFIG_SETTING_TABS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.dataset.settingTab = tab.id;
    button.textContent = tab.label;
    button.classList.toggle('active', tab.id === activeTab);
    button.setAttribute('aria-selected', String(tab.id === activeTab));
    button.addEventListener('click', () => {
      root.dataset.settingTab = tab.id;
      for (const other of tabBar.children) {
        const selected = other === button;
        other.classList.toggle('active', selected);
        other.setAttribute('aria-selected', String(selected));
      }
      for (const panel of root.querySelectorAll('.config-panel'))
        panel.hidden = panel.dataset.settingTab !== tab.id;
    });
    tabBar.append(button);
  }
  root.append(tabBar);
  const tabs = document.createElement('div');
  tabs.className = 'config-tabs';
  const descriptors = Object.values(CONFIG_FORM_SCHEMA);
  for (const sectionName of CONFIG_SECTIONS) {
    const panel = document.createElement('section');
    panel.className = 'config-panel';
    panel.dataset.settingTab = settingTabForSection(sectionName);
    panel.dataset.configSection = sectionName;
    panel.hidden = panel.dataset.settingTab !== activeTab;
    const title = document.createElement('h4');
    title.textContent = sectionName;
    panel.append(title);
    const groups = new Map();
    for (const field of descriptors.flatMap((schema) => schema.fields).filter((entry) => configControlVisible(entry.path) && configSection(entry.path) === sectionName)) {
      const group = groups.get(field.group) ?? document.createElement('div');
      group.className = `config-group${field.group === '進階' ? ' config-advanced' : ''}`;
      if (!groups.has(field.group)) {
        const groupTitle = document.createElement('h5');
        groupTitle.textContent = field.group;
        group.append(groupTitle);
        groups.set(field.group, group);
        panel.append(group);
      }
      group.append(rowField(root, state, field, () => render(root, state, context), configCapability(context.execution, field.path)));
    }
    for (const descriptor of descriptors.flatMap((schema) => schema.arrays ?? []).filter((entry) => configSection(entry.path) === sectionName))
      panel.append(makeArrayEditor(root, state, descriptor, () => render(root, state, context), configCapability(context.execution, descriptor.path)));
    if (sectionName === 'HP / SP') {
      const note = document.createElement('p');
      note.className = 'config-capability-status';
      note.textContent = 'HP / SP 門檻與自動坐下：尚未支援角色設定。';
      panel.append(note);
    }
    if (sectionName === '戰鬥') {
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'secondary config-profile-apply';
      apply.textContent = '套用目前模式的基礎行為';
      apply.disabled = configCapability(context.execution, 'combat.profile') !== 'SUPPORTED';
      apply.addEventListener('click', () => {
        const profile = state.combat.profile;
        state.combat.attack.mode = PROFILE_DEFINITIONS[profile].attackMode;
        state.combat.attack.useWeapon = PROFILE_DEFINITIONS[profile].useWeapon;
        render(root, state, context);
      });
      panel.append(apply);
    }
    tabs.append(panel);
  }
  root.append(tabs);
  const migration = context.migration;
  if (migration) {
    const details = document.createElement('details');
    details.className = 'config-migration';
    const summary = document.createElement('summary');
    summary.textContent = `遷移對照：${migration.mappings?.length ?? 0} 項，${migration.unmapped?.length ?? 0} 項待人工確認`;
    details.append(summary);
    for (const entry of migration.mappings ?? []) {
      const line = document.createElement('p');
      line.textContent = `${entry.disposition} · ${entry.legacy} → ${entry.canonical}`;
      details.append(line);
    }
    for (const entry of migration.unmapped ?? []) {
      const line = document.createElement('p');
      line.className = 'config-warning';
      line.textContent = `UNKNOWN · ${entry}`;
      details.append(line);
    }
    root.append(details);
  }
  const actions = document.createElement('div');
  actions.className = 'controls config-editor-actions';
  // Load/save feedback sits beside the save button; the idle "loaded" state is silent.
  const status = document.createElement('span');
  status.className = 'config-editor-status';
  status.setAttribute('aria-live', 'polite');
  status.textContent = context.status === CONFIG_LOADED_STATUS ? '' : context.status;
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'primary';
  save.textContent = context.saving ? '保存中…' : '保存角色設定';
  save.disabled = context.saving || counts.SUPPORTED === 0;
  save.addEventListener('click', () => { if (counts.SUPPORTED > 0) context.save(state); });
  actions.append(status, save);
  root.append(actions);
}

const CONFIG_LOADED_STATUS = '設定已讀取';

async function mount(root) {
  if (!root || root.dataset.configEditorMounted === '1') return;
  root.dataset.configEditorMounted = '1';
  const context = { status: '讀取設定中…', saving: false, migration: null, execution: null, save: async () => {} };
  let state = defaultCanonicalConfig(0);
  render(root, state, context);
  try {
    const response = await fetch('/api/config', { credentials: 'same-origin' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? '設定讀取失敗');
    state = payload.config;
    context.migration = payload.migration;
    context.execution = payload.execution;
    context.status = payload.source === 'migrated' ? '已完成舊設定遷移，請檢查後保存' : CONFIG_LOADED_STATUS;
    context.save = async () => {
      const errors = validateCanonicalConfig(state);
      if (errors.length) { context.status = `設定錯誤：${errors[0].message}`; render(root, state, context); return; }
      context.saving = true;
      context.status = '設定驗證中…';
      render(root, state, context);
      try {
        const result = await fetch('/api/config', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config: state, expectedRevision: state.revision, commandId: crypto.randomUUID() }) });
        const body = await result.json();
        if (!result.ok) throw new Error(body.error ?? '設定保存失敗');
        state = body.config;
        context.migration = body.migration;
        context.execution = body.execution;
        context.status = body.execution?.applied
          ? '補給設定已由遊戲伺服器確認'
          : `設定已保存；執行器狀態：${body.execution?.reason ?? '待確認'}`;
      } catch (error) {
        context.status = error.message;
      } finally {
        context.saving = false;
        render(root, state, context);
      }
    };
    render(root, state, context);
  } catch (error) {
    context.status = error.message;
    render(root, state, context);
  }
}

window.GhostIslandConfigEditor = Object.freeze({ mount });
