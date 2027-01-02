// G8L-211 M11: skill tree, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
// G8L-211: with the endless potions these only make old ones (Create Deadly Poison, Spiritual Potion Creation 1 and 2): not shown.
const POTION_MAKING_SKILLS = new Set([407, 496, 497]);
function renderSkillTree(character, derived) {
  window.GhostIslandHuntSettings?.skills?.($('#configEditor'));
  if (!skillTreeData) return; // Native rows may arrive before this lazy UI's assets.
  // The live character packet is authoritative after a job change. The SQL-backed
  // character snapshot can trail it briefly and must not render the old tree.
  const classId = Number(derived?.jobId ?? character?.classId ?? 0);
  const catalogJob = skillTreeData?.jobs?.[String(classId)];
  if (!catalogJob && !derived?.skills?.length) return;
  const catalogRows = Object.values(skillTreeData?.jobs ?? {}).flatMap(job => job.skills);
  const listed = new Set((catalogJob?.skills ?? []).map(skill => Number(skill.id)));
  const job = {skills: [...(catalogJob?.skills ?? []), ...(derived?.skills ?? []).filter(row => !listed.has(row.id)).map(row =>
    catalogRows.find(skill => Number(skill.id) === row.id) ?? {id: row.id, handle: `NATIVE_${row.id}`, name: `技能 #${row.id}`, maxLevel: '—', requires: []})]
    .filter(skill => (Number(skill.id) !== CAST_FOCUS_ID || castFocusLearned(derived)) &&
      (!derived?.potion || !POTION_MAKING_SKILLS.has(Number(skill.id))))};
  const liveSkills = new Map(
      (derived?.skills ?? []).map((skill) => [Number(skill.id), skill]),
    ),
    availablePoints = Number(derived?.skillPoint ?? 0);
  const signature = JSON.stringify({
    classId,
    availablePoints,
    skills: job.skills.map((skill) => {
      const live = liveSkills.get(Number(skill.id)),
        level = Number(live?.level ?? 0),
        resourceState = skillResourceState(skill, level, derived),
        slotKey =
          skill.automationMode === 'selfRecovery'
            ? 'self'
            : skill.automationMode === 'selfBuff'
              ? 'buff'
              : 'attack',
        active = derived?.skillAutomation?.[slotKey];
      return [
        skill.handle,
        level,
        Number(skill.id) !== CAST_FOCUS_ID && canRequestSkillPoint(skill, live, level, availablePoints, derived),
        active?.handle === skill.handle
          ? [active.level, active.minimumSp, active.hpBelow]
          : null,
        resourceState.text,
        resourceState.ready,
      ];
    }),
  });
  if (signature === lastSkillTreeSignature) return;
  lastSkillTreeSignature = signature;
  const list = $('#skillList'), scrolled = list.firstElementChild?.scrollTop ?? 0;
  $('#skills').classList.toggle('is-complete', skillsComplete(job.skills, liveSkills));
  const tree = document.createElement('div');
  tree.className = 'skill-tree-sections';
  tree.dataset.layoutSource = skillTreeLayouts?.sourceSha256 ?? 'unavailable';
  const detail = document.createElement('section');
  detail.className = 'cs-detail lg-field';
  detail.setAttribute('aria-label', '技能說明');
  const skillByHandle = new Map(job.skills.map((skill) => [skill.handle, skill]));
  const nodesByHandle = new Map();
  const placed = new Set();
  // One tap opens the text under the grid, a second one (or one beside the skills) closes it. The skill is lit and so are the ones it still needs
  // (Legacy SkillList lights the needed ones too).
  function showSkill(skill) {
    const live = liveSkills.get(Number(skill.id)), level = Number(live?.level ?? 0);
    shownSkill = skill.handle;
    const unmet = unmetSkills(skill, liveSkills);
    for (const [handle, node] of nodesByHandle) {
      node.classList.toggle('is-selected', handle === skill.handle);
      node.classList.toggle('is-prerequisite', unmet.some(required => required.handle === handle));
    }
    fillSkillDetail(detail, skill, level, liveSkills, Number(skill.id) !== CAST_FOCUS_ID && canRequestSkillPoint(skill, live, level, availablePoints, derived));
    detail.hidden = false;
    detail.classList.toggle('is-whole', skillTextWhole);
    const text = detail.querySelector('p');
    if (!skillTextWhole && text.scrollHeight > text.clientHeight + 1) {
      const more = Object.assign(document.createElement('button'), { type: 'button', className: 'cs-more', textContent: '看全文' });
      more.addEventListener('click', () => { skillTextWhole = true; detail.classList.add('is-whole'); more.remove(); });
      text.after(more);
    }
    if ($('#skillNotice').textContent.startsWith('點一下')) $('#skillNotice').textContent = ''; // the hint has done its work
  }
  function createNode(skill) {
    const live = liveSkills.get(Number(skill.id));
    const level = Number(live?.level ?? 0);
    const canAdd = Number(skill.id) !== CAST_FOCUS_ID && canRequestSkillPoint(skill, live, level, availablePoints, derived);
    const focus = Number(skill.id) === CAST_FOCUS_ID;
    const resolved = focus ? {name: CAST_FOCUS_NAME, asset: {webPath: CAST_FOCUS_ICON}, assetStatus: 'local'} :
      window.roAssetResolver?.resolveSkillAsset({skillId: skill.id, internalName: skill.handle});
    const tile = document.createElement('div');
    tile.className = `skill-tree-node${level ? '' : ' is-unlearned'}`;
    tile.dataset.skillHandle = skill.handle;
    nodesByHandle.set(skill.handle, tile);
    const name = document.createElement('span');
    name.className = 'skill-tree-name';
    name.textContent = resolved?.name ?? skill.name;
    const iconButton = document.createElement('button');
    iconButton.type = 'button';
    iconButton.className = 'skill-tree-icon-button';
    iconButton.setAttribute('aria-label', `查看${name.textContent}技能說明`);
    if (resolved?.asset?.webPath) {
      const icon = document.createElement('img');
      icon.src = resolved.asset.webPath;
      icon.alt = '';
      icon.dataset.assetStatus = resolved.assetStatus;
      icon.onerror = () => {
        icon.replaceWith(document.createTextNode('缺圖'));
        iconButton.dataset.assetStatus = 'load-error';
      };
      iconButton.append(icon);
    } else {
      iconButton.textContent = '缺圖';
      iconButton.dataset.assetStatus = 'missing';
    }
    tile.addEventListener('click', event => { 
      if (event.target.closest('[data-skill-id]')) return;
      const again = shownSkill === skill.handle;
      closeSkillDetail();
      if (again) return;
      showSkill(skill);
      tile.scrollIntoView({ block: 'nearest' }); // the text took room from the grid
    });
    const current = document.createElement('strong');
    current.className = 'skill-tree-level';
    current.textContent = String(level);
    const rank = document.createElement('span');
    rank.className = 'skill-tree-rank';
    rank.append(current, `／${skill.maxLevel}`);
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'skill-tree-add';
    add.dataset.skillId = skill.id;
    add.disabled = !canAdd;
    add.textContent = '＋';
    add.setAttribute('aria-label', `提升${skill.name}`);
    add.title = canAdd ? `提升${skill.name}` : '目前無法提升';
    tile.append(iconButton, ...(skillFull(skill, level) ? [] : [rank]), name, ...(focus ? [] : [add]));
    return tile;
  }
  function appendSection(label, positions) {
    if (!positions.length) return;
    const section = document.createElement('section');
    section.className = 'skill-tree-section';
    const heading = document.createElement('h3');
    heading.textContent = label;
    const grid = document.createElement('div');
    grid.className = 'skill-tree-grid';
    // Five in a row, in the order of the client's own places (left to right, top to bottom); its empty places are left out.
    grid.append(...positions.sort(([a], [b]) => a - b).map(([, skill]) => createNode(skill)));
    section.append(heading, grid);
    tree.append(section);
  }
  for (const section of skillLayoutSections(classId)) {
    const positions = Object.entries(skillTreeLayouts?.jobs?.[section.key] ?? {})
      .filter(([, handle]) => skillByHandle.has(handle) && !placed.has(handle))
      .map(([position, handle]) => {
        placed.add(handle);
        return [position, skillByHandle.get(handle)];
      });
    appendSection(section.name, positions);
  }
  const extras = job.skills.filter((skill) => !placed.has(skill.handle));
  if (extras.length) {
    appendSection('其他', extras.map((skill, index) => [index, skill]));
  }
  detail.hidden = true;
  list.replaceChildren(tree, detail);
  tree.scrollTop = scrolled;
  if (skillByHandle.has(shownSkill)) showSkill(skillByHandle.get(shownSkill));
}

async function loadSkillTrees() {
  if (!skillTreeData || !skillTreeLayouts) {
    [skillTreeData, skillTreeLayouts] = await Promise.all([
      readClassicAsset('/ro/data/skill-trees.json'),
      readClassicAsset('/skill-tree-layouts.json'),
    ]);
    lastSkillTreeSignature = '';
  }
  renderSkillTree(lastState?.character, lastState?.derived);
}
