import { Library, Playlist, Track } from '../lib/model';

export const artwork: Record<string, number> = {
  coast: require('../../assets/covers/coast.jpg'),
  forest: require('../../assets/covers/forest.jpg'),
  morning: require('../../assets/covers/morning.jpg'),
  mountain: require('../../assets/covers/mountain.jpg'),
  night: require('../../assets/covers/night.jpg'),
  meadow: require('../../assets/covers/meadow.jpg'),
};
export const audioAssets: Record<string, number> = {
  'demo-coast': require('../../assets/audio/coast.wav'),
  'demo-forest': require('../../assets/audio/forest.wav'),
  'demo-morning': require('../../assets/audio/morning.wav'),
  'demo-mountain': require('../../assets/audio/mountain.wav'),
  'demo-night': require('../../assets/audio/night.wav'),
  'demo-meadow': require('../../assets/audio/meadow.wav'),
};
export const demoTracks: Track[] = [
  { id: 'demo-coast', title: '海风来信', artist: '拾音', album: '慢下来 · 原创试听', duration: 48, cover: 'coast', source: 'demo' },
  { id: 'demo-morning', title: '日光落在窗边', artist: '拾音', album: '慢下来 · 原创试听', duration: 48, cover: 'morning', source: 'demo' },
  { id: 'demo-forest', title: '走进一片绿', artist: '拾音', album: '自然之间 · 原创试听', duration: 48, cover: 'forest', source: 'demo' },
  { id: 'demo-mountain', title: '远山与回声', artist: '拾音', album: '自然之间 · 原创试听', duration: 48, cover: 'mountain', source: 'demo' },
  { id: 'demo-night', title: '晚安，月亮', artist: '拾音', album: '夜的留白 · 原创试听', duration: 48, cover: 'night', source: 'demo' },
  { id: 'demo-meadow', title: '风经过的地方', artist: '拾音', album: '自然之间 · 原创试听', duration: 48, cover: 'meadow', source: 'demo' },
];
export const collections: (Playlist & { mood: string; subtitle: string })[] = [
  { id: 'collection-coast', name: '去有风的地方', description: '风、海岸线，还有不赶时间的你。', subtitle: '轻音乐 / 松弛片刻', cover: 'coast', mood: '轻松', trackIds: ['demo-coast', 'demo-meadow', 'demo-morning'] },
  { id: 'collection-forest', name: '把世界调成静音', description: '让思绪落下，让专注慢慢发生。', subtitle: '氛围音乐 / 专注时刻', cover: 'forest', mood: '专注', trackIds: ['demo-forest', 'demo-mountain', 'demo-meadow'] },
  { id: 'collection-morning', name: '偷一个懒洋洋的午后', description: '一束光，一杯咖啡，一段属于自己的时间。', subtitle: '舒缓旋律 / 日常灵感', cover: 'morning', mood: '轻松', trackIds: ['demo-morning', 'demo-coast', 'demo-forest'] },
  { id: 'collection-night', name: '夜晚也有温柔的声音', description: '给晚睡的人，和还没说出口的心事。', subtitle: '夜间氛围 / 独处漫游', cover: 'night', mood: '夜晚', trackIds: ['demo-night', 'demo-mountain', 'demo-coast'] },
];
const initialPlaylists: Playlist[] = [
  { id: 'my-road', name: '在路上', description: '带上耳机，出发。', cover: 'mountain', trackIds: ['demo-coast', 'demo-mountain', 'demo-meadow'] },
  { id: 'my-afternoon', name: '一个人的午后', description: '给日常留一点空白。', cover: 'morning', trackIds: ['demo-morning', 'demo-forest'] },
];
export const initialLibrary: Library = {
  version: 1, history: [], records: [
    ...demoTracks.map(t => ({ id: `track:${t.id}`, kind: 'track' as const, data: { ...t }, updatedAt: 1, deleted: false })),
    ...initialPlaylists.map(p => ({ id: `playlist:${p.id}`, kind: 'playlist' as const, data: { ...p }, updatedAt: 1, deleted: false })),
  ],
};
