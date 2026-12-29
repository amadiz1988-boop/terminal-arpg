const seq = [350, 700, 1050, 1300].map((t, i) => ({ name: `sweep-${i + 1}`, stage: '最強', shift: t - 1000 }));
export const SHOTS = [{ name: 'far', stage: '遠' }, { name: 'near', stage: '近', run: 9 }, { name: 'peak', stage: '最強' }, { name: 'sky', stage: '抬頭看火流星', run: 1 }, { name: 'trail', stage: '餘跡', run: 1 }, ...seq];
