// 雷暴的截圖：遠、近、最強（工作單要的三張）＋焦痕
export const SHOTS = {
  'storm-1-far': { url: '&view=street&n=6', act: () => { const { lab } = window; lab.go({ ms: lab.marks.far + 60 }); } },
  'storm-2-near': { url: '&view=near&n=6', act: () => { const { lab } = window; lab.run(lab.marks.hit - 260); } },
  'storm-3-strike': { url: '&view=near&n=12', act: () => { const { lab } = window; const { people } = lab.state; people[0].x += 5; people[0].z -= 3; lab.run(lab.marks.hit + 70, 10); } },
  'storm-4-stand': { url: '&view=stand&n=12', act: () => { const { lab } = window; lab.run(lab.marks.hit + 60, 10); } },
  'storm-5-after': { url: '&view=near&n=6', act: () => { const { lab } = window; lab.run(lab.marks.hit + 1100, 10); } },
};
