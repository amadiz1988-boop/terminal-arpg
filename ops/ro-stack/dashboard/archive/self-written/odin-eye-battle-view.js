// G8L-211 A1 R3 archive (user 12/02: the self-written eye is retired): the self-written scene drawing removed from odin-eye.js mount(),
// kept as it was at 48eb7dcc5 for reference. Not loaded by any page.
    // 主角視角：主角＝世界原點，放大 2 倍放在谷底平台重心；地面＝原版小地圖以主角為中心裁切（同 roBrowser MiniMap 縮放模式）。
    // One object each for what a frame hands on (Legacy's _matrix/_vector, EntityRender.js:147-151): ground's view, the player's cell, a layer's anchor.
    const groundView = { map: undefined, x: undefined, y: undefined, pxPerCell: 0, reach: 0 }, selfAt = { x: 0, y: 0 }, anchorAt = { x: 0, y: 0 };
    function positionInto(key, out) { // a source with positionInto writes the caller's object; one with only position still answers (old shape, a new object)
      try {
        if (typeof source.positionInto === 'function') return source.positionInto(key, out) === true;
        const p = source.position(key);
        if (p == null) return false;
        out.x = p.x; out.y = p.y; return true;
      } catch { return false; }
    }
    // 全開時地面視窗要蓋到 LOG 邊（Legacy 每幀畫整張 GND，Renderer/Map/Ground.js 無裁切）：主角在中心、腳下格再往下 FEET，每格橫 35px、縱 35×Y_SCALE px；+2 格補格心、GND 對齊與真機 12/01 多出的約 1.4 格。
    const fullReach = () => { const f = st.field, y = root.roOdinGround?.Y_SCALE ?? 0.766044443; return Math.max(f.W / 2 / 35, (f.H / 2 + FEET * ZM) / (35 * y)) + 2; };
    function drawGround(ctx, live, self, reach) { groundView.map = live?.map; groundView.x = self?.x; groundView.y = self?.y; groundView.pxPerCell = 35 / ZM; groundView.reach = reach; return ground.draw(ctx, groundView); }
    function battleView(ctx, t, th) {
      const live = safe(source.live), observed = safe(source.observed) !== false;
      const v = st.view, halfW = (v.maxX - v.minX) / ZM / 2 + 40, halfH = (v.maxY - v.minY) / ZM / 2 + 60;
      const ext = Math.max(halfW, halfH) + Math.hypot(v.x - (v.minX + v.maxX) / 2, v.y - (v.minY + v.maxY) / 2) / ZM;
      const map = live ? safe(source.map) : null, self = live ? selfAt : null;
      if (live && !positionInto('self', selfAt)) { selfAt.x = live.playerX; selfAt.y = live.playerY; }
      const bg = map?.background, img = bg?.mode === 'RO_ORIGINAL' ? bg.image : null;
      ctx.fillStyle = '#1d2a1e';
      ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
      ctx.save(); ctx.translate(0, FEET); // 主角腳下那一格＝地面中心；身體中心落在谷底平台重心
      const groundDrawn = st.opened && ground && drawGround(ctx, live, self, fullK(t) > 0 ? fullReach() : 0);
      if (groundDrawn) { /* 原廠地面已畫；失敗或在途仍沿用下方既有小地圖。 */ }
      else if (img && map?.width && map?.height && Number.isFinite(Number(self?.x))) {
        const iw = Number(img.naturalWidth || img.width), ih = Number(img.naturalHeight || img.height);
        const kx = CELL / (iw / map.width), ky = CELL / (ih / map.height);
        const px = (Number(self.x) / map.width) * iw, py = ((map.height - Number(self.y)) / map.height) * ih;
        const sx = cl(px - ext / kx, 0, iw), sy = cl(py - ext / ky, 0, ih), sw = Math.min(iw - sx, (ext * 2) / kx), sh = Math.min(ih - sy, (ext * 2) / ky);
        ctx.imageSmoothingEnabled = true;
        if (sw > 0 && sh > 0) ctx.drawImage(img, sx, sy, sw, sh, (sx - px) * kx, (sy - py) * ky, sw * kx, sh * ky);
      } else {
        const g = ctx.createLinearGradient(0, -80, 0, 80);
        g.addColorStop(0, '#2c3a2a'); g.addColorStop(1, '#1d2a1e');
        ctx.fillStyle = g; ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
        ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 0.35;
        for (let k = -Math.ceil(ext / 11); k <= Math.ceil(ext / 11); k++) {
          ctx.beginPath(); ctx.moveTo(k * 11 - ext, -ext); ctx.lineTo(k * 11 + ext, ext); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(k * 11 + ext, -ext); ctx.lineTo(k * 11 - ext, ext); ctx.stroke();
        }
      }
      ctx.restore();
      const rg = ctx.createRadialGradient(10, -6, 3, 10, -6, 80);
      rg.addColorStop(0, `rgba(${th.halo},${0.1 + 0.08 * th.breath})`); rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg; ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
      if (options.scene) { scene?.draw(ctx, t, hero, SCENE_STAGE); return; }
      if (!live || !self) return;
      const rel = (key, e) => { const p = safe(() => source.position(key)) ?? e; return { x: (Number(p?.x) - Number(self.x)) * CELL, y: FEET - (Number(p?.y) - Number(self.y)) * CELL }; };
      const inView = (p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= ext && Math.abs(p.y) <= ext;
      if (observed) {
        ctx.font = '5px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        for (const pl of Array.isArray(live.players) ? live.players : []) {
          const p = rel(`player:${pl.id}`, pl);
          if (!inView(p)) continue;
          marker(ctx, p.x, p.y, '#3d6fa8'); // 只標位置：不畫替代外觀（10/15 定案）
          const name = String(pl.name ?? '').trim();
          if (name) { ctx.fillStyle = 'rgba(223,240,255,.85)'; ctx.fillText(name, p.x - name.length * 2.5, p.y + 7); }
        }
        for (const mo of Array.isArray(live.monsters) ? live.monsters : []) {
          const p = rel(`monster:${mo.id}`, mo);
          if (inView(p)) blob(ctx, p.x, p.y, t, mo.engaged ? '#ff4f62' : '#f4a7d2');
        }
      }
      hero(ctx, t);
    }
    function marker(ctx, x, y, col) {
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(x, y + 2, 6, 2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = col; ctx.strokeStyle = 'rgba(223,240,255,.85)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y - 3, 3.5, 0, TAU); ctx.fill(); ctx.stroke();
    }
    function blob(ctx, x, y, t, c) {
      const b = Math.sin(t * 0.008 + x) * 2;
      ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(x, y + 2, 12, 4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, y - 9 + b, 14, 12, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#3a1a24'; ctx.fillRect(x - 5, y - 12 + b, 2, 3); ctx.fillRect(x + 3, y - 12 + b, 2, 3);
    }
    // 主角紙娃娃：沿用排行榜／選角圖層與錨點。G8L-211 P1：有視野實體（odin-entities OdinEntity）時方向列＝entity.direction、格＝它自己的 calcAnimation（EntityRender.js:796-800）；沒有實體：cue 控制攻擊進度，站姿第 0 格、朝南。
    // The weapon in front, then its swing trail, are the last layers, over hair and headgear, as Legacy draws them (EntityRender.js:457-463, after head and hats).
    const HERO_NAMES = ['headTop', 'headMid', 'headLow', 'weapon', 'hair', 'body', 'hair', 'headLow', 'headMid', 'headTop', 'weapon', 'weaponTrail']; // back to front; HERO_KEYS is each layer's sheet (parallel arrays: an index loop builds no pair, no iterator)
    const HERO_KEYS = ['backSrc', 'backSrc', 'backSrc', 'backSrc', 'backSrc', 'src', 'frontSrc', 'frontSrc', 'frontSrc', 'frontSrc', 'frontSrc', 'frontSrc'];
    const HEAD_LAYERS = new Set(['headTop', 'headMid', 'headLow', 'hair']); // calcAnimation 'head'（EntityRender.js:960-970 doridori）
    function hero(ctx, t, { action = 'stand', entity = null, start = t, speed = 0, duration = Infinity, x = 0, y = FEET } = {}) {
      if (st.heroAction !== action || t - st.heroAt > 2000) { st.heroAction = action; st.heroAt = t; st.hero = safe(() => source.hero(action)); }
      const h = st.hero, layers = h?.layers, body = layers?.body, bodyImg = image(body?.src);
      if (!h && st.heroLoading) return; // manifest 在途尚不能判定缺圖（同 roBrowser 等 sprite ready）。
      const hair = layers?.hair, hairSrc = hair?.frontSrc ?? hair?.src ?? hair?.backSrc, hairImg = image(hairSrc);
      const bodyRec = images.get(body?.src), hairRec = images.get(hairSrc);
      if (bodyRec && (bodyRec.ok || bodyRec.pending) && hairRec && (hairRec.ok || hairRec.pending) && (bodyRec.pending || hairRec.pending)) return;
      // 與排行榜同規則（ranking-appearance-unavailable）：身體或頭髮缺圖就不畫，不用替代外觀頂替（10/15 定案）。
      if (!bodyImg || !hairImg) { unavailable(ctx); return; }
      const fw = Number(h.manifest?.frameWidth) || 96, fh = Number(h.manifest?.frameHeight) || 160, ox = Number(h.manifest?.originX) || 48, oy = Number(h.manifest?.originY) || 108;
      const dir = entity ? entity.direction : 0, count = Math.max(1, Number(body?.frameCounts?.[0]) || 1);
      const age = Math.min(Math.max(0, t - start), Math.max(0, duration - 1));
      const frame = entity ? entityFrame(entity, body, dir, 'body', t) : action === 'attack' ? Math.min(count - 1, Math.floor(age / (speed || Math.max(25, Number(body.delay) || 100)))) : 0;
      ctx.save(); ctx.translate(x, y); ctx.scale(0.5, 0.5); // 放大 2 倍後＝原圖 1:1
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, 0, 20, 6, 0, 0, TAU); ctx.fill();
      ctx.imageSmoothingEnabled = false;
      for (let i = 0; i < HERO_NAMES.length; i++) {
        const name = HERO_NAMES[i], key = HERO_KEYS[i];
        const asset = layers[name], im = image(key === 'frontSrc' ? asset?.frontSrc ?? asset?.src : asset?.[key]), lw = Number(asset?.frameWidth) || fw, lox = Number(asset?.originX) || ox; // a sheet wider than the cell (a katar's ATTACK3) has its own
        if (!asset || !im) continue;
        const layerFrame = !entity ? Math.min(frame, Math.max(1, Number(asset.frameCounts?.[0]) || 1) - 1) : entityFrame(entity, asset, dir, HEAD_LAYERS.has(name) ? 'head' : name, t);
        // A layer whose anchor throws sits at 0,0 and the rest still draw (the try is per layer, not around the loop: ctx.save above must reach its restore). No closure: the old safe(() => ...) built one per layer.
        let ax = 0, ay = 0;
        if (name !== 'body') {
          try {
            if (typeof h.anchorInto === 'function') { h.anchorInto(anchorAt, asset, body, dir, layerFrame, frame); ax = anchorAt.x; ay = anchorAt.y; }
            else if (typeof h.anchor === 'function') { const a = h.anchor(asset, body, dir, layerFrame, frame); if (a != null) { ax = a.x; ay = a.y; } }
          } catch { ax = 0; ay = 0; }
        }
        ctx.drawImage(im, layerFrame * lw, dir * fh, lw, fh, -lox + ax, -oy + ay, lw, fh);
      }
      ctx.restore();
    }
    function entityFrame(entity, asset, dir, type, t) { try { return entity.odinFrame(Math.max(1, Number(asset.frameCounts?.[dir]) || 1), Number(asset.delay) || 0, type, t) ?? 0; } catch { return 0; } } // 該層該方向的格數與間隔；壞資料畫第 0 格
    function unavailable(ctx) {
      ctx.font = '6px "Noto Sans TC","Microsoft JhengHei",sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(-26, FEET - 14, 52, 10);
      ctx.fillStyle = 'rgba(223,240,255,.9)'; ctx.fillText('職業外觀製作中', 0, FEET - 7);
      ctx.textAlign = 'start';
    }
