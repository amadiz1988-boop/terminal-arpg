// 櫻吹雪、落葉的截圖：遠、近、最強（工作單要的三張）＋身上積花、踢葉堆
const at = (view, kind, more = '&n=8') => `&view=${view}&kind=${kind}${more}`;
const near = () => { const { lab } = window; lab.run(lab.state.ms + 41e3); lab.run(lab.state.ms + 9e3); }, big = () => { const { lab } = window; lab.run(lab.marks.gust + 2600); };
export const SHOTS = {
  'petals-1-far': { url: at('street', 'petals'), act: near }, 'petals-2-near': { url: at('near', 'petals'), act: near }, 'petals-3-gust': { url: at('near', 'petals', '&n=12'), act: big }, 'petals-4-gust-street': { url: at('street', 'petals', '&n=12'), act: big },
  'leaves-1-far': { url: at('street', 'leaves'), act: near }, 'leaves-2-kick': { url: at('near', 'leaves', '&n=12'), act: () => { const { lab } = window; lab.run(lab.state.ms + 20e3); lab.dash(); lab.run(lab.state.ms + 1150, 16); } }, 'leaves-3-wall': { url: at('street', 'leaves', '&n=12'), act: big }, 'leaves-4-wall-top': { url: at('near', 'leaves', '&n=12'), act: big },
};
