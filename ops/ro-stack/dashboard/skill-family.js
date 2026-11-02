// G8L-211: consumer-local Native skill reducer and authority; classic browser script / server side-effect import.
(function (root) {
  const omit = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
  // A consumer-local bounded table; never used by the relay or as a viewer baseline.
  function createSkillReducer() {
    let rows = new Map(), stage = null, ready = false, repair = false;
    const view = () => ({skills: [...rows.values()].sort((a, b) => a.id - b.id), skillsReady: ready});
    const invalidate = () => { stage = null; ready = false; repair = true; return view(); };
    const idOK = id => Number.isInteger(id) && id >= 1 && id <= 65535;
    const reset = (clear = true) => { stage = null; ready = false; repair = false; if (clear) rows = new Map(); return view(); };
    return {view, reset, repair: () => { const pending = repair; repair = false; return pending; }, accept(value) {
      if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).length !== 4 ||
        typeof value.reset !== 'boolean' || typeof value.more !== 'boolean' || !Array.isArray(value.rows) || !Array.isArray(value.removed) ||
        value.rows.length > 1641 || value.removed.length > 1641 || JSON.stringify(value).length > 700) return invalidate();
      const ids = new Set();
      for (const row of value.rows) {
        if (!Array.isArray(row) || row.length !== 3 || !idOK(row[0]) || !Number.isInteger(row[1]) || row[1] < 0 || row[1] > 255 || typeof row[2] !== 'boolean' || ids.has(row[0])) return invalidate();
        ids.add(row[0]);
      }
      for (const id of value.removed) { if (!idOK(id) || ids.has(id)) return invalidate(); ids.add(id); }
      if (value.reset) { stage = new Map(); ready = false; }
      if (stage) {
        if (value.removed.length || value.rows.some(([id]) => stage.has(id)) || stage.size + value.rows.length > 1641) return invalidate();
        for (const [id, level, up] of value.rows) stage.set(id, {id, level, up});
        if (!value.more) { rows = stage; stage = null; ready = true; }
      } else if (ready) {
        const size = rows.size - value.removed.filter(id => rows.has(id)).length + value.rows.filter(([id]) => !rows.has(id)).length;
        if (size > 1641) return invalidate();
        for (const id of value.removed) rows.delete(id);
        for (const [id, level, up] of value.rows) rows.set(id, {id, level, up});
      } else return invalidate();
      return view();
    }};
  }
  function skillModel(view) {
    const derived = {...view}, basic = view.skillsReady && view.skills.find(row => row.id === 1);
    if (basic) { derived.basicSkillLevel = basic.level; derived.basicSkillUpgradable = basic.up; }
    return {derived, removed: basic ? [] : [['derived', 'basicSkillLevel'], ['derived', 'basicSkillUpgradable']]};
  }
  function projectSkills(projected, view) {
    const model = skillModel(view); Object.assign(projected.derived, model.derived);
    projected.removed = [...(projected.removed ?? []), ...model.removed]; return projected;
  }
  const skillKeys = ['skills', 'skillsReady', 'basicSkillLevel', 'basicSkillUpgradable', 'skillPoint'];
  function withoutSkillFacts(body) {
    if (!['character', 'derived'].some(part => skillKeys.some(key => Object.hasOwn(body[part] ?? {}, key)))) return body;
    const out = {...body};
    for (const part of ['character', 'derived']) if (body[part]) out[part] = omit(body[part], skillKeys);
    return out;
  }
  function skillAuthority(body, hot) {
    const stripped = withoutSkillFacts(body), removed = [...(body.removed ?? [])];
    const out = {...stripped, character: {...stripped.character}, derived: {...stripped.derived}};
    for (const part of ['character', 'derived']) for (const key of skillKeys) {
      if (Object.hasOwn(hot?.[part] ?? {}, key)) out[part][key] = hot[part][key];
      else removed.push([part, key]);
    }
    if (!hot?.derived) Object.assign(out.derived, {skills: [], skillsReady: false});
    out.removed = removed; return out;
  }
  // Full frames restart the outer ids and hot fields; skill authority additionally needs continuity.
  // Equal-seq full retains skill authority and stage; the core still applies its ordinary full body.
  // A fresh scope clears rows; a same-scope gap revokes authority until a real reset arrives.
  function skillFullScope(skills, {cid, epoch, last, gone}, data) {
    const sameIdentity = cid === data.cid && epoch === data.epoch, sameScope = sameIdentity && !gone;
    if (sameIdentity && data.seq <= last) return {duplicate: data.seq === last ? 'full' : 'dup'};
    const consecutive = sameScope && data.seq === last + 1;
    if (!consecutive) skills.reset(!sameScope);
    return {sameScope, resync: sameScope && !consecutive && data.f?.sk?.reset !== true};
  }
  function projectSkillFull(projected, skills, f, hot, sameScope) {
    projectSkills(projected, Object.hasOwn(f, 'sk') ? skills.accept(f.sk) : skills.view());
    if (f.skp == null) {
      if (sameScope && Object.hasOwn(hot?.derived ?? {}, 'skillPoint')) projected.character.skillPoint = projected.derived.skillPoint = hot.derived.skillPoint;
      else projected.removed.push(['character', 'skillPoint'], ['derived', 'skillPoint']);
    }
    return skills.repair();
  }
  function revokeSkillModel(skills, clear, cid) {
    const wasReady = skills.view().skillsReady, view = skills.reset(clear);
    if (!clear && !wasReady) return null;
    const partial = projectSkills({character: {charId: cid}, derived: {}, partial: true}, view);
    if (clear) partial.removed.push(['character', 'skillPoint'], ['derived', 'skillPoint']);
    return partial;
  }
  // Per-consumer skill lifecycle adapter. The transport keeps its ids and hot state;
  // this controller owns the reducer and requests effects only through injected callbacks.
  function createSkillController(scope, {remember, apply, repair}) {
    const skills = createSkillReducer();
    let fullScope = null;
    const revoke = (clear = false) => {
      const {cid, last} = scope();
      const partial = revokeSkillModel(skills, clear, cid);
      if (!partial) return;
      remember(partial);
      apply(partial, {type: 'resync', seq: last});
    };
    return {
      revoke,
      release() {
        if (scope().cid !== null) revoke(true);
        else skills.reset();
      },
      authoritative(body) {
        const {cid, hot} = scope();
        return skillAuthority(body, Number(body.character?.charId ?? cid) === Number(cid) ? hot : null);
      },
      beginFull(data) {
        fullScope = skillFullScope(skills, scope(), data);
        if (fullScope.resync) repair();
      },
      full(projected, f) {
        if (fullScope.duplicate) {
          projectSkillFull(projected, skills, {}, scope().hot, true);
          return;
        }
        if (projectSkillFull(projected, skills, f, scope().hot, fullScope.sameScope)) repair();
      },
      delta(projected, f) {
        if (Object.hasOwn(f, 'sk')) projectSkills(projected, skills.accept(f.sk));
        if (skills.repair()) repair();
      },
    };
  }
  root.StateDelta = {...root.StateDelta, createSkillReducer, skillModel,
    skillFamily: {createSkillReducer, projectSkills, skillKeys, withoutSkillFacts, skillAuthority, skillFullScope, projectSkillFull, revokeSkillModel, createSkillController}};
})(globalThis);
