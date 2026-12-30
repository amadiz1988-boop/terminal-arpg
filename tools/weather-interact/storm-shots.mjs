// 雷暴的截圖：遠、近、最強（工作單要的三張）＋雷劫各階段
const at = (view, n = 12) => `&view=${view}&n=${n}`;
export const SHOTS = {
  'storm-1-far': { url: at('street', 6), act: () => { const { lab } = window; lab.go({ ms: lab.marks.far + 60 }); } },
  'storm-2-near': { url: at('near'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.hit - 1500 }); } },
  'storm-3-strike': { url: at('near'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.hit - 300 }); lab.run(lab.marks.hit + 330, 10); } },
  'storm-4-cloud': { url: at('sky'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.fourth + 1500 }); } },
  'storm-5-hush': { url: at('sky'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.hit - 700 }); } },
  'storm-6-pillar': { url: at('sky'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.hit - 300 }); lab.run(lab.marks.hit + 380, 10); } },
  'storm-7-fourth': { url: at('near'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.fourth + 50 }); } },
  'storm-8-after': { url: at('near'), act: () => { const { lab } = window; lab.go({ ms: lab.marks.hit + 100 }); lab.paint(true); lab.run(lab.marks.hit + 4200, 10); } },
};
