// G8L-300 每句由同一組七位主播各錄一次。錄音與字幕一律使用原文。
export const greetings = {
  first: [
    '第一件收藏，入冊！恭喜你，翻開了自己的冒險故事。',
    '恭喜你！從今天起，這本圖鑑有了第一件珍藏。',
    '圖鑑的第一格，亮了！恭喜你，收藏之旅開始囉！',
  ],
  milestone: [
    '好消息！你的裝備圖鑑又突破一個里程碑，恭喜你！',
    '一件一件慢慢收，今天又跨過了一道門檻。恭喜你！',
    '冒險快報！你的收藏又上了一個台階，這一刻值得慶祝！',
    '又解開一項收藏成就了！恭喜你，這一路辛苦了。',
  ],
  theme: [
    '最後一塊拼圖到位了！恭喜你，湊齊了這組收藏！',
    '這幾件擺在一起，真有氣勢！恭喜你，組合達成！',
    '湊齊了！這組裝備，今天正式登上你的收藏榜。',
    '恭喜你！這一組珍藏，終於能放在一起展示了！',
  ],
  series: [
    '一件都沒少！恭喜你，收齊了整個系列！',
    '這一頁的空格全亮了！恭喜你，這個系列全收齊了！',
    '讓我們為你鼓掌！從第一件到最後一件，這個系列齊了！',
    '收藏快報！你剛集齊了整個系列，恭喜你！',
  ],
  complete: [
    '請記住這一刻。最後一格亮起，你的裝備圖鑑，全收齊了！',
    '從第一件到最後一件，你真的做到了！恭喜你，完成整本裝備圖鑑！',
    '今天的頭條，留給你。整本圖鑑，一件不缺！恭喜你！',
  ],
};

const priority = ['complete', 'series', 'theme', 'milestone', 'first'];

// Draw once per confirmed batch. Even across rounds the next speaker and line must change.
function rotation(values) {
  let remaining = [], last;
  return () => {
    if (!remaining.length) remaining = [...values];
    const choices = remaining.filter(value => value !== last);
    last = choices[Math.floor(Math.random() * choices.length)];
    remaining.splice(remaining.indexOf(last), 1);
    return last;
  };
}

// One instance per account session. Only pass new receipts from the server, never a preview or login snapshot.
export function collectionNotice({news, hosts = [], index, motion = globalThis.glassMotion}) {
  const voices = new Set(hosts.map(h => h?.voice_id));
  const ready = news && index && voices.size === 7 && hosts.length === 7 &&
    [...voices].every(id => typeof id === 'string' && id.trim());
  const speaker = ready && rotation(voices);
  const lines = Object.fromEntries(priority.map(key => [key, rotation(greetings[key])]));
  return ({added, achievements = [], changes = []}, panel) => {
    if (!Number.isSafeInteger(added) || added < 1) return;
    const kind = priority.find(k => achievements.some(a => a.kind === k));
    const title = achievements.map(a => a.title).join('、') || '新收藏入冊';
    const parts = changes.filter(c => c.after > c.before).map(({name, before, after, unit = ''}) => {
      const gain = Number((after - before).toFixed(2)), suffix = unit === '%' ? ' 個百分點' : unit;
      return `${name}　+${before}${unit} → +${after}${unit}（新增 ${gain}${suffix}）`;
    });
    const doc = panel.ownerDocument;
    const heading = doc.createElement('strong');
    heading.textContent = title + '　新收藏 ' + added + ' 種';
    panel.replaceChildren(heading);
    panel.hidden = false;
    if (kind) {
      const badge = doc.createElement('span');
      badge.className = 'gm-badge';
      badge.textContent = kind === 'complete' ? '♛' : '✦';
      badge.setAttribute('aria-hidden', 'true');
      panel.prepend(badge);
      motion?.badges([badge]);
    }
    if (parts.length) {
      const label = doc.createElement('div');
      label.textContent = '全帳號總加成（本次收藏前 → 收藏後）';
      panel.append(label);
      for (const part of parts) {
        const row = doc.createElement('div');
        row.textContent = part;
        panel.append(row);
      }
    }
    if (!kind || doc.hidden) return;
    const text = lines[kind]();
    if (!speaker) {
      const caption = doc.createElement('div');
      caption.textContent = text;
      panel.append(caption);
      return;
    }
    return news.say({who: speaker(), text, index, where: title, tag: '圖鑑喜報', grade: 'yellow'});
  };
}
