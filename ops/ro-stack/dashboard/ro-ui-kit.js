(function installRoOriginalUiKit(global) {
  'use strict';

  const sourceState = Object.freeze({
    RoWindow: 'SOURCE_VERIFIED',
    RoTitleBar: 'PROVENANCE_PENDING',
    RoButton: 'PROVENANCE_PENDING',
    RoIconButton: 'SOURCE_VERIFIED',
    RoTab: 'IMPLEMENTED',
    RoScrollbar: 'SOURCE_VERIFIED',
    RoInput: 'PROVENANCE_PENDING',
    RoSelect: 'PROVENANCE_PENDING',
    RoCheckbox: 'IMPLEMENTED',
    RoTooltip: 'PROVENANCE_PENDING',
    RoItemSlot: 'PROVENANCE_PENDING',
    RoSkillSlot: 'PROVENANCE_PENDING',
    RoEquipmentSlot: 'IMPLEMENTED',
  });
  const semanticSounds = Object.freeze({
    'ui.button.confirm': '/ro/client/sfx/official/ui_confirm.wav',
    'ui.button.cancel': '/ro/client/sfx/official/ui_cancel.wav',
    'ui.tab.change': '/ro/client/sfx/official/ui_tab.wav',
    'ui.window.open': '/ro/client/sfx/official/ui_open.wav',
    'ui.window.close': '/ro/client/sfx/official/ui_close.wav',
    'ui.status.increase': null,
  });

  function classNameFor(name) {
    return `ro-${name.slice(2).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/^-/, '')}`;
  }
  function enhance(element, name) {
    if (!(element instanceof Element) || !(name in sourceState)) return element;
    element.dataset.roPrimitive = name;
    element.dataset.roSourceState = sourceState[name];
    element.classList.add('ro-ui-primitive', classNameFor(name));
    return element;
  }
  function createPrimitive(name, defaultTag) {
    return Object.freeze({
      name,
      sourceState: sourceState[name],
      create(options = {}) {
        const element = document.createElement(options.tag ?? defaultTag);
        if (options.className) element.className = options.className;
        if (options.text !== undefined) element.textContent = options.text;
        if (options.attributes)
          for (const [key, value] of Object.entries(options.attributes))
            element.setAttribute(key, String(value));
        return enhance(element, name);
      },
      enhance(element) {
        return enhance(element, name);
      },
    });
  }

  function fitStatusPanel(shell) {
    const content = shell.querySelector('.ro-status-scale-content');
    if (!content) return;
    const mobile = global.matchMedia('(max-width: 650px)').matches;
    const wideDesktop = global.matchMedia('(min-width: 1200px)').matches;
    const maximumScale = mobile ? 1.5 : wideDesktop ? 3 : 2;
    const scale = Math.min(maximumScale, shell.clientWidth / 280);
    content.style.transform = `scale(${scale})`;
    shell.style.height = `${Math.ceil(163 * scale)}px`;
    shell.dataset.mobileScale = scale.toFixed(4);
  }

  function installResponsiveStatusPanels() {
    const shells = [...document.querySelectorAll('.ro-status-scale-shell')];
    const update = () => shells.forEach(fitStatusPanel);
    update();
    if ('ResizeObserver' in global) {
      const observer = new ResizeObserver(update);
      shells.forEach((shell) => observer.observe(shell));
    } else {
      global.addEventListener('resize', update);
    }
  }

  function fitEquipmentPanel(shell) {
    const content = shell.querySelector('.ro-equipment-scale-content');
    if (!content) return;
    const mobile = global.matchMedia('(max-width: 650px)').matches;
    const wideDesktop = global.matchMedia('(min-width: 1200px)').matches;
    const maximumScale = mobile ? 1.5 : wideDesktop ? 3 : 2;
    const scale = Math.min(maximumScale, shell.clientWidth / 280);
    content.style.transform = `scale(${scale})`;
    shell.style.height = `${Math.ceil(157 * scale)}px`;
    shell.dataset.equipmentScale = scale.toFixed(4);
  }

  function installResponsiveEquipmentPanels() {
    const shells = [...document.querySelectorAll('.ro-equipment-scale-shell')];
    const update = () => shells.forEach(fitEquipmentPanel);
    update();
    if ('ResizeObserver' in global) {
      const observer = new ResizeObserver(update);
      shells.forEach((shell) => observer.observe(shell));
    } else {
      global.addEventListener('resize', update);
    }
  }

  const RoUiSound = Object.freeze({
    sourceState: 'SEMANTIC_GATE_ENFORCED',
    status(eventName) {
      if (!(eventName in semanticSounds)) return 'UNREGISTERED';
      return semanticSounds[eventName] ? 'SOURCE_VERIFIED' : 'UNRESOLVED';
    },
    play(eventName, volume = 0.4) {
      const source = semanticSounds[eventName];
      if (!source) return false;
      const audio = new Audio(source);
      audio.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      audio.setAttribute('playsinline', '');
      void audio.play().catch(() => {});
      return true;
    },
  });

  const kit = {
    sourceState,
    enhance,
    RoWindow: createPrimitive('RoWindow', 'section'),
    RoTitleBar: createPrimitive('RoTitleBar', 'header'),
    RoButton: createPrimitive('RoButton', 'button'),
    RoIconButton: createPrimitive('RoIconButton', 'button'),
    RoTab: createPrimitive('RoTab', 'button'),
    RoScrollbar: createPrimitive('RoScrollbar', 'div'),
    RoInput: createPrimitive('RoInput', 'input'),
    RoSelect: createPrimitive('RoSelect', 'select'),
    RoCheckbox: createPrimitive('RoCheckbox', 'input'),
    RoTooltip: createPrimitive('RoTooltip', 'div'),
    RoItemSlot: createPrimitive('RoItemSlot', 'button'),
    RoSkillSlot: createPrimitive('RoSkillSlot', 'button'),
    RoEquipmentSlot: createPrimitive('RoEquipmentSlot', 'button'),
    RoUiSound,
  };
  global.RoOriginalUiKit = Object.freeze(kit);
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-ro-primitive]').forEach((element) =>
      enhance(element, element.dataset.roPrimitive),
    );
    installResponsiveStatusPanels();
    installResponsiveEquipmentPanels();
  });
})(window);
