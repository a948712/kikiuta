// 第一次打開就能學的歌，從簡單到難（5 是 N5）。都是官方頻道、可以嵌入、自動找得到同步歌詞的影片。
// 只有影片和歌名，不放歌詞：點了才跟平常一樣去找歌詞。
//
// lv 是「適合哪一級的人先聽」，不是難度分頁的「難度約 N?」：流行歌大多要懂到 N3 的詞才算得上懂九成，照那個算法沒有 N5 的歌。
// 這裡照歌詞裡 N5、N4、N3、N2 以下的詞各占幾成的平均，表外的詞越多扣越多，從高到低分成五級（2026-12-28 量了約 200 首）。
export interface Sample { id: string; title: string; artist: string; lv: number }
export const SAMPLES: Sample[] = [
  { id: '9lVPAWLWtWc', title: '花に亡霊', artist: 'ヨルシカ', lv: 5 },
  { id: 'HxK_gQjQy4o', title: '夢をかなえてドラえもん', artist: 'mao', lv: 5 },
  { id: 'o1sUaVJUeB0', title: 'First Love', artist: '宇多田ヒカル', lv: 5 },
  { id: 'rKsQ-3N-Bks', title: 'ひまわりの約束', artist: '秦基博', lv: 5 },
  { id: 'kzZ6KXDM1RI', title: 'ドライフラワー', artist: '優里', lv: 5 },
  { id: 'UM9XNpgrqVk', title: '怪獣の花唄', artist: 'Vaundy', lv: 4 },
  { id: '1FliVTcX8bQ', title: '新時代', artist: 'Ado', lv: 4 },
  { id: 'oZpYEEcvu5I', title: '晩餐歌', artist: 'tuki.', lv: 4 },
  { id: 'x8VYWazR5mE', title: '夜に駆ける', artist: 'YOASOBI', lv: 4 },
  { id: 'kxs9Su_mbpU', title: 'カタオモイ', artist: 'Aimer', lv: 4 },
  { id: 'JoJ6lnF07U4', title: '小さな恋のうた', artist: 'MONGOL800', lv: 3 },
  { id: '0xSiBpUdW4E', title: 'マリーゴールド', artist: 'あいみょん', lv: 3 },
  { id: 'SX_ViT4Ra7k', title: 'Lemon', artist: '米津玄師', lv: 3 },
  { id: '-MKfbxHy_NA', title: '青と夏', artist: 'Mrs. GREEN APPLE', lv: 3 },
  { id: 'UNRJyBHziX4', title: '3月9日', artist: 'レミオロメン', lv: 3 },
  { id: 'ony539T074w', title: '白日', artist: 'King Gnu', lv: 2 },
  { id: '1wxTksLZ1Mw', title: '粉雪', artist: 'レミオロメン', lv: 2 },
  { id: 'TcLLpZBWsck', title: 'きらり', artist: '藤井風', lv: 2 },
  { id: 'o6wtDPVkKqI', title: '残酷な天使のテーゼ', artist: '高橋洋子', lv: 2 },
  { id: 'ZRtdQ81jPUQ', title: 'アイドル', artist: 'YOASOBI', lv: 2 },
  { id: 'x1FV6IrjZCY', title: '紅蓮華', artist: 'LiSA', lv: 1 },
  { id: 'tLQLa6lM3Us', title: '残響散歌', artist: 'Aimer', lv: 1 },
  { id: '-kgOFJG881I', title: '宿命', artist: 'Official髭男dism', lv: 1 },
  { id: 'Qp3b-RXtz4w', title: 'うっせぇわ', artist: 'Ado', lv: 1 },
  { id: 'shs0rAiwsGQ', title: '千本桜', artist: 'WhiteFlame feat. 初音ミク', lv: 1 },
];
