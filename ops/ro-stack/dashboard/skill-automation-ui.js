// A definite refusal restores only this row from the latest pushed state; uncertainty keeps the input.
(function (root) {
  function refuse(error, state, row, toggle, mode, skillHandle, notice) {
    if (error.payload?.admission === 'refused') {
      const slotKey = mode === 'attack' ? 'attack' : mode === 'selfRecovery' ? 'self' : 'buff';
      const active = state?.derived?.skillAutomation?.[slotKey];
      const selected = active?.handle === skillHandle;
      toggle.checked = selected;
      row.querySelectorAll('[data-skill-auto-setting]').forEach((element) => {
        const key = element.dataset.skillAutoSetting, fallback = key === 'hpBelow' ? 70 : 20;
        element.value = String(selected ? active[key] || fallback : fallback);
      });
    }
    notice.textContent = error.message;
  }
  root.SkillAutomationUI = Object.freeze({ refuse });
})(globalThis);
